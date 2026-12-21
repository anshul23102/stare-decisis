// Precedent: every Forge entry point lives here and delegates to small modules.
//
//   Product events  ──► trigger handlers ──► async queue (one job per page/issue, concurrency 1 per item)
//                                               │
//                                               ▼
//                                     index consumer (900 s): fetch ADF → extract → reconcile → check → store
//
//   UI (byline popup, issue panel, ledger page) ──► resolvers (as the user, permission-filtered)
//   Rovo agent / MCP tools ──► actions (GET reads; writes are two-step: propose → confirm, always audited)

import Resolver from '@forge/resolver';
import { Queue, InvocationError, InvocationErrorCode } from '@forge/events';
import { kvs } from '@forge/kvs';
import { randomUUID } from 'node:crypto';

import { runMigrations, ensureSchema } from './db/schema.js';
import * as repo from './db/repo.js';
import { indexContainer, checkStatements, reverseCheck, INDEX_VERSION } from './ingest/pipeline.js';
import { refreshGateStatus } from './ingest/gate.js';
import { listConfluencePages, listJiraIssues } from './ingest/sources.js';
import { checkableStatements, extractDecisions } from './engine/extract.js';
import { filterVisible } from './access.js';
import { decisionContext } from './twg.js';
import { seedDemoContent } from './demo.js';
import { JIRA_ENABLED } from './config.js';
import { getSettings, saveSettings } from './settings.js';
import api, { route } from '@forge/api';

/** Backfill jobs for every enabled product. */
const backfillJobs = (confluenceDelay, jiraDelay) => [
  { body: { product: 'confluence', cursor: null, seen: 0 }, delayInSeconds: confluenceDelay },
  ...(JIRA_ENABLED ? [{ body: { product: 'jira', cursor: null, seen: 0 }, delayInSeconds: jiraDelay }] : []),
];

const indexQueue = new Queue({ key: 'precedent-index' });
const migrationQueue = new Queue({ key: 'precedent-migrations' });
const backfillQueue = new Queue({ key: 'precedent-backfill' });

const BACKFILL_CAP = 1500; // per product, keeps first-install cost bounded on very large sites

// ============================================================ lifecycle + schema
/** avi:forge:installed:app / upgraded:app → apply schema, then backfill existing content. */
export async function onLifecycle() {
  await migrationQueue.push({ body: { reason: 'lifecycle' } });
  await kvs.set(`backfill:started:v${INDEX_VERSION}`, { at: new Date().toISOString(), by: 'lifecycle' });
  await backfillQueue.push(backfillJobs(60, 90));
}

/** Consumer: run pending DDL (idempotent). */
export async function migrationConsumer() {
  await ensureSchema();
}

/** Scheduled hourly: retry any migration that failed (covers minor-version upgrades too). */
export async function hourly() {
  await migrationQueue.push({ body: { reason: 'scheduled' } });
  // Start the backfill once if it never started (missed lifecycle event), and again once per
  // INDEX_VERSION so improved indexing (e.g. corrected links) reaches existing content.
  const flag = `backfill:started:v${INDEX_VERSION}`;
  if (!(await kvs.get(flag).catch(() => null))) {
    await kvs.set(flag, { at: new Date().toISOString(), by: 'hourly' });
    await backfillQueue.push(backfillJobs(30, 60));
  }
}

// ============================================================ product events → queue
async function enqueueIndex(product, id, delayInSeconds = 5) {
  if (!id) return;
  await indexQueue.push({
    body: { product, id: String(id) },
    delayInSeconds, // small delay coalesces bursts of autosave edits
    concurrency: { key: `${product}-${id}`, limit: 1 },
  });
}

export async function onConfluenceEvent(event) {
  const content = event?.content;
  if (!content || (content.type && content.type !== 'page')) return;
  await enqueueIndex('confluence', content.id);
}

export async function onJiraEvent(event) {
  const key = event?.issue?.key || event?.issue?.id;
  await enqueueIndex('jira', key);
}

// ------------------------------------------------------------ content lifecycle
// Trashed, archived or deleted content no longer represents a live decision: retract its decisions and
// resolve its conflicts. Restored or unarchived content is re-indexed from scratch.
const RETRACT_EVENTS = {
  'avi:confluence:trashed:page': 'trashed', 'avi:confluence:deleted:page': 'deleted',
  'avi:confluence:archived:page': 'archived', 'avi:jira:deleted:issue': 'deleted',
};
export async function onContentLifecycle(event) {
  await ensureSchema();
  const type = event?.eventType;
  const isJira = String(type || '').startsWith('avi:jira:');
  const id = isJira ? (event?.issue?.key || event?.issue?.id) : event?.content?.id;
  if (!id) return;
  const key = isJira ? `jira:issue:${id}` : `confluence:page:${id}`;
  if (RETRACT_EVENTS[type]) {
    const n = await repo.retractContainer(key, RETRACT_EVENTS[type]);
    await refreshGateStatus([key]);
    console.log('retracted', key, RETRACT_EVENTS[type], n);
    return;
  }
  // restored / unarchived
  await indexQueue.push({ body: { product: isJira ? 'jira' : 'confluence', id: String(id), force: true },
    concurrency: { key: `${isJira ? 'jira' : 'confluence'}-${id}`, limit: 1 } });
}

// ============================================================ consumers
/** Consumer: index one page or issue. Transient failures are retried by the async events API. */
export async function indexConsumer(event) {
  const { product, id, force } = event.body || {};
  try {
    await ensureSchema();
    const summary = await indexContainer({ product, id, force });
    console.log('indexed', JSON.stringify(summary));
  } catch (error) {
    const msg = String(error?.message || error);
    // Tables not created yet (fresh install racing the migration consumer): retry shortly.
    if (/doesn't exist|no such table|Table .* not found/i.test(msg)) {
      await migrationQueue.push({ body: { reason: 'index-race' } });
      return new InvocationError({ retryAfter: 30, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST });
    }
    if (error?.status === 429 || error?.status >= 500) {
      return new InvocationError({ retryAfter: 60, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST });
    }
    console.error('index failed', product, id, msg);
    await repo.recordSourceError(product === 'jira' ? `jira:issue:${id}` : `confluence:page:${id}`, msg).catch(() => {});
  }
}

/** Consumer: walk existing pages/issues page by page and enqueue index jobs. */
export async function backfillConsumer(event) {
  const { product, cursor, seen = 0 } = event.body || {};
  if (seen >= BACKFILL_CAP) return;
  const page = product === 'confluence' ? await listConfluencePages(cursor) : await listJiraIssues(cursor);
  const ids = product === 'confluence' ? page.ids : page.keys;
  if (ids.length) {
    await indexQueue.push(ids.map((id, i) => ({
      body: { product, id },
      delayInSeconds: Math.min(900, 2 + Math.floor(i / 5)), // spread load: ~5 items per second
      concurrency: { key: `${product}-${id}`, limit: 1 },
    })));
  }
  if (page.next) await backfillQueue.push({ body: { product, cursor: page.next, seen: seen + ids.length }, delayInSeconds: 20 });
}

// ============================================================ byline (Confluence)
/** Title shown under the page title: conflicts first, then decision count. */
export async function bylineProperties(payload) {
  try {
    const pageId = payload?.extension?.content?.id;
    if (!pageId) return {};
    await ensureSchema();
    const key = `confluence:page:${pageId}`;
    const [findings, decisions] = await Promise.all([repo.findingsForContainer(key), repo.decisionsForContainer(key)]);
    const open = findings.filter((f) => f.state === 'OPEN').length;
    const active = decisions.filter((d) => d.status === 'ACTIVE').length;
    if (open) return { title: `Precedent: ${open} conflict${open > 1 ? 's' : ''}`, tooltip: 'This page contradicts earlier decisions' };
    if (active) return { title: `Precedent: ${active} decision${active > 1 ? 's' : ''}`, tooltip: 'Decisions recorded on this page' };
    return { title: 'Precedent', tooltip: 'No decisions or conflicts on this page' };
  } catch {
    return { title: 'Precedent' };
  }
}

// ============================================================ helpers shared by UI and Rovo
function containerFromContext(context) {
  const ext = context?.extension || {};
  if (ext.content?.id) return { product: 'confluence', id: String(ext.content.id), key: `confluence:page:${ext.content.id}` };
  if (ext.issue?.key) return { product: 'jira', id: ext.issue.key, key: `jira:issue:${ext.issue.key}` };
  return null;
}

function shapeFinding(f) {
  return {
    id: f.id,
    relation: f.relation,
    score: Number(f.score),
    reason: f.reason,
    state: f.state,
    statement: f.statement,
    decision: {
      id: f.decision_id,
      statement: f.decision_statement,
      title: f.decision_title,
      url: f.decision_url,
      ownerAccountId: f.decision_owner,
      decidedAt: f.decision_decided_at,
      status: f.decision_status,
      containerKey: null,
    },
    containerKey: f.container_key,
  };
}

/** Findings for a container, keeping only those whose earlier decision the user can see. */
async function visibleFindings(accountId, containerKey) {
  const rows = await repo.findingsForContainer(containerKey);
  const withKeys = await Promise.all(rows.map(async (r) => {
    const d = await repo.getDecision(r.decision_id);
    return { ...shapeFinding(r), decisionContainerKey: d?.containerKey, decisionProduct: d?.product };
  }));
  return filterVisible(accountId, withKeys, (x) => x.decisionContainerKey);
}

async function checkFreeText(accountId, text) {
  const statements = checkableStatements(text, { plain: true });
  const asDecisions = extractDecisions(text, { plain: true });
  const results = await checkStatements(statements);
  const shaped = results.map((f) => ({
    relation: f.relation, score: f.score, reason: f.reason, flagged: f.flagged, statement: f.newStatement,
    decision: { id: f.decisionId, statement: f.existingStatement, title: f.existing.containerTitle, url: f.existing.containerUrl,
      containerKey: f.existing.containerKey, ownerAccountId: f.existing.ownerAccountId, decidedAt: f.existing.decidedAt },
  }));
  const visible = await filterVisible(accountId, shaped, (x) => x.decision.containerKey);
  return { isDecision: asDecisions.length > 0, parsed: asDecisions.map((d) => ({ chosen: d.chosen, rejected: d.rejected, polarity: d.polarity })), findings: visible };
}

// ============================================================ UI resolvers
const resolver = new Resolver();
const define = (name, fn) => resolver.define(name, async (req) => { await ensureSchema(); return fn(req); });

define('getContainerView', async ({ context }) => {
  const c = containerFromContext(context);
  if (!c) return { error: 'No page or issue in context' };
  let source = await repo.getSource(c.key);
  if (!source) {
    // First view of an item that was never indexed: index it now so the panel is useful immediately.
    try { await indexContainer({ product: c.product, id: c.id }); } catch (e) { console.warn('inline index failed', e?.message); }
    source = await repo.getSource(c.key);
  }
  const [decisions, findings] = await Promise.all([repo.decisionsForContainer(c.key), visibleFindings(context.accountId, c.key)]);
  return {
    container: c,
    indexedAt: source?.indexed_at || null,
    decisions: decisions.filter((d) => d.status === 'ACTIVE'),
    findings,
  };
});

define('reindex', async ({ context }) => {
  const c = containerFromContext(context);
  if (!c) return { error: 'No page or issue in context' };
  return indexContainer({ product: c.product, id: c.id, force: true });
});

define('getDecision', async ({ payload, context }) => {
  const d = await repo.getDecision(payload.id);
  if (!d) return { error: 'Not found' };
  const [visible] = await filterVisible(context.accountId, [d]);
  if (!visible) return { error: 'You do not have access to the source of this decision' };
  const [findings, history, graph] = await Promise.all([
    repo.findingsForDecision(d.id).then((rows) => filterVisible(context.accountId, rows, (r) => r.container_key)),
    repo.auditFor(d.id),
    decisionContext({ cloudId: context.cloudId, decision: d }),
  ]);
  return { decision: d, findings, history, graph };
});

define('listLedger', async ({ payload, context }) => {
  const rows = await repo.listDecisions({
    status: payload?.status || 'ACTIVE', query: payload?.query || '', product: payload?.product || null, limit: 100,
  });
  const [visible, totals] = await Promise.all([filterVisible(context.accountId, rows), repo.stats()]);
  return { decisions: visible, stats: totals };
});

define('checkText', async ({ payload, context }) => checkFreeText(context.accountId, String(payload?.text || '').slice(0, 5000)));

define('acknowledgeFinding', async ({ payload, context }) => {
  const f = await repo.getFinding(payload.id);
  if (!f) return { error: 'Not found' };
  const [ok] = await filterVisible(context.accountId, [f], (x) => x.container_key);
  if (!ok) return { error: 'No access' };
  await repo.setFindingState(f.id, 'ACKNOWLEDGED', { actorAccountId: context.accountId, note: payload.note || '' });
  await refreshGateStatus([f.container_key]);
  return { ok: true };
});

define('supersedeDecision', async ({ payload, context }) => {
  const d = await repo.getDecision(payload.decisionId);
  if (!d) return { error: 'Not found' };
  const [ok] = await filterVisible(context.accountId, [d]);
  if (!ok) return { error: 'No access' };
  const affected = await repo.containersWithFindingsFor(d.id);
  const updated = await repo.setDecisionStatus(d.id, 'SUPERSEDED', {
    actorAccountId: context.accountId, actorKind: 'user', note: payload.note || '', supersededBy: payload.byContainerKey || null,
  });
  await refreshGateStatus(affected);
  return { ok: true, decision: updated };
});

define('reactivateDecision', async ({ payload, context }) => {
  const d = await repo.getDecision(payload.decisionId);
  if (!d) return { error: 'Not found' };
  const [ok] = await filterVisible(context.accountId, [d]);
  if (!ok) return { error: 'No access' };
  const updated = await repo.setDecisionStatus(d.id, 'ACTIVE', { actorAccountId: context.accountId, note: 'reactivated' });
  // A reactivated decision is checked against existing content again.
  const touched = await reverseCheck([updated], { excludeContainerKey: updated.containerKey });
  await refreshGateStatus(touched);
  return { ok: true, decision: updated, newConflicts: touched.length };
});

define('getHealth', async () => repo.health());

define('getSettings', async () => getSettings());

define('saveSettings', async ({ payload, context }) => {
  // Only the Confluence global settings module (admin-only in Confluence) may change settings.
  if (context?.moduleKey !== 'precedent-settings') return { error: 'Settings can only be changed from Confluence administration.' };
  const saved = await saveSettings(payload, context.accountId);
  await repo.audit({ actorAccountId: context.accountId, action: 'SETTINGS_CHANGED', detail: saved });
  return saved;
});

define('listScopes', async () => {
  // Spaces the admin can see, for the exclusion picker (first 250).
  const out = [];
  let next = null;
  for (let i = 0; i < 5; i++) {
    const res = next
      ? await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?limit=50&cursor=${next}`)
      : await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?limit=50`);
    if (!res.ok) break;
    const data = await res.json();
    out.push(...(data.results || []).map((s) => ({ value: `space:${s.id}`, label: `${s.name} (${s.key})` })));
    next = data._links?.next ? new URLSearchParams(data._links.next.split('?')[1]).get('cursor') : null;
    if (!next) break;
  }
  return out;
});

define('rescanAll', async ({ context }) => {
  // Re-index every page and issue (rate-limited by the backfill consumer). Used after engine updates.
  await backfillQueue.push(backfillJobs(2, 5));
  await kvs.set(`backfill:started:v${INDEX_VERSION}`, { at: new Date().toISOString(), by: context.accountId });
  await repo.audit({ actorAccountId: context.accountId, action: 'RESCAN_STARTED', detail: { version: INDEX_VERSION } });
  return { started: true };
});

define('seedDemo', async ({ payload, context }) => {
  const result = await seedDemoContent({ spaceKey: payload?.spaceKey, projectKey: payload?.projectKey });
  await repo.audit({ actorAccountId: context.accountId, action: 'DEMO_SEEDED', detail: result });
  return result;
});

export const handler = resolver.getDefinitions();

// ============================================================ Rovo actions (also exposed as MCP tools)
// Actions receive (payload, context). Inputs the LLM extracted are never trusted for authorization:
// identity comes from context.accountId and every read is permission-filtered as that user.

const brief = (d) => ({
  id: d.id, statement: d.statement, status: d.status, source: d.containerTitle, url: d.containerUrl,
  decidedAt: d.decidedAt, chosen: d.chosen, rejected: d.rejected,
});

export async function actionSearchDecisions(payload, context) {
  await ensureSchema();
  const rows = await repo.listDecisions({ status: payload?.status || 'ACTIVE', query: String(payload?.query || '').slice(0, 200), limit: 25 });
  let visible = await filterVisible(context.accountId, rows);
  if (!visible.length && payload?.query) {
    // Fall back to semantic-ish retrieval through the term index when LIKE finds nothing.
    const { terms } = await import('./engine/text.js');
    const cands = await repo.candidateDecisions(terms(payload.query), { limit: 25 });
    visible = await filterVisible(context.accountId, cands);
  }
  return { count: visible.length, decisions: visible.map(brief) };
}

export async function actionCheckStatement(payload, context) {
  await ensureSchema();
  const statement = String(payload?.statement || '').slice(0, 5000);
  if (!statement.trim()) return { error: 'Provide the statement or plan to check.' };
  const r = await checkFreeText(context.accountId, statement);
  return {
    verdict: r.findings.some((f) => f.flagged) ? 'CONFLICTS_WITH_EXISTING_DECISIONS' : 'NO_CONFLICT_FOUND',
    note: 'Rule-based check (precision-first). For conflicts that need world knowledge, compare the statement with searchDecisions results yourself.',
    findings: r.findings.slice(0, 10),
  };
}

export async function actionGetDecision(payload, context) {
  await ensureSchema();
  const d = await repo.getDecision(String(payload?.decisionId || ''));
  if (!d) return { error: 'Decision not found' };
  const [visible] = await filterVisible(context.accountId, [d]);
  if (!visible) return { error: 'You do not have access to the source of this decision' };
  const [history, findings] = await Promise.all([repo.auditFor(d.id, 10), repo.findingsForDecision(d.id)]);
  return { decision: brief(d), openConflicts: findings.length, history: history.map((h) => ({ action: h.action, at: h.created_at, by: h.actor_account_id })) };
}

/** Step 1 of a write: describe the change and issue a one-time confirmation code. Changes nothing. */
export async function actionProposeSupersede(payload, context) {
  await ensureSchema();
  const d = await repo.getDecision(String(payload?.decisionId || ''));
  if (!d) return { error: 'Decision not found' };
  const [visible] = await filterVisible(context.accountId, [d]);
  if (!visible) return { error: 'No access' };
  if (d.status !== 'ACTIVE') return { error: `Decision is already ${d.status}` };
  const code = randomUUID().slice(0, 8).toUpperCase();
  await kvs.set(`confirm:${code}`, { accountId: context.accountId, decisionId: d.id, reason: String(payload?.reason || '').slice(0, 500) },
    { ttl: { value: 15, unit: 'MINUTES' } });
  const affected = await repo.findingsForDecision(d.id);
  return {
    dryRun: true,
    change: { decision: brief(d), from: 'ACTIVE', to: 'SUPERSEDED', reason: payload?.reason || '' },
    effects: `${affected.length} open conflict(s) against this decision will be resolved. The decision stays in the ledger history.`,
    confirmationCode: code,
    instruction: 'Show this preview to the user. Only if they explicitly approve, call confirm-supersede with this code within 15 minutes.',
  };
}

/** Step 2 of a write: apply a previously proposed change, only for the same user who proposed it. */
export async function actionConfirmSupersede(payload, context) {
  await ensureSchema();
  const code = String(payload?.confirmationCode || '').trim().toUpperCase();
  const pending = code ? await kvs.get(`confirm:${code}`) : null;
  if (!pending) return { error: 'Unknown or expired confirmation code. Propose the change again.' };
  if (pending.accountId !== context.accountId) return { error: 'This confirmation code belongs to a different user.' };
  await kvs.delete(`confirm:${code}`);
  const affected = await repo.containersWithFindingsFor(pending.decisionId);
  const updated = await repo.setDecisionStatus(pending.decisionId, 'SUPERSEDED', {
    actorAccountId: context.accountId, actorKind: 'rovo', note: pending.reason,
  });
  await refreshGateStatus(affected);
  return { applied: true, decision: brief(updated) };
}

export async function actionRecordDecision(payload, context) {
  await ensureSchema();
  const statement = String(payload?.statement || '').trim().slice(0, 1000);
  if (statement.length < 8) return { error: 'Provide the decision as a full sentence.' };
  const parsed = extractDecisions(statement, { plain: true, native: true })[0];
  if (!parsed) return { error: 'Could not read a decision from that sentence.' };
  const conflicts = (await checkFreeText(context.accountId, statement)).findings.filter((f) => f.flagged);
  const saved = await repo.recordManualDecision(parsed, {
    actorAccountId: context.accountId, actorKind: 'rovo', containerKey: `manual:${context.accountId}`,
    title: payload?.context ? `Recorded via Rovo: ${String(payload.context).slice(0, 120)}` : 'Recorded via Rovo', url: '',
  });
  // Existing pages and issues that already contradict the new decision get flagged too.
  const touched = saved ? await reverseCheck([saved], { excludeContainerKey: saved.containerKey }) : [];
  await refreshGateStatus(touched);
  return { recorded: true, decision: saved ? brief(saved) : null, conflictsWith: conflicts.slice(0, 5), existingContentNowFlagged: touched.length };
}
