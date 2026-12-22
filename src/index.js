// Stare Decisis: every Forge entry point lives here and delegates to small modules.
//
//   Product events  ──► trigger handlers ──► async queue (one job per page/issue, concurrency 1 per item)
//                                               │
//                                               ▼
//                                     index consumer (900 s): fetch ADF → extract → reconcile → check → store
//
//   UI (byline popup, Jira sidebar, ledger page) ──► resolvers (as the user, permission-filtered)
//   Rovo agent / MCP tools ──► actions (GET reads; writes are two-step: propose → confirm, always audited)

import Resolver from '@forge/resolver';
import { Queue } from '@forge/events';
import { kvs } from '@forge/kvs';
import { randomUUID } from 'node:crypto';

import { ensureSchema, SchemaNotReady } from './db/schema.js';
import * as repo from './db/repo.js';
import { indexContainer, checkStatements, reverseCheck, INDEX_VERSION } from './ingest/pipeline.js';
import { refreshGateStatus } from './ingest/gate.js';
import { listConfluencePages } from './ingest/sources.js';
import { JIRA_ENABLED, listJiraIssues } from './jira.js';
import { checkableStatements, extractDecisions } from './engine/extract.js';
import { terms, spelled, KNOWN_OPTIONS } from './engine/text.js';
import { explainFinding, explainInWords, stanceOf } from './engine/explain.js';
import { contestedPairs, isSuspicion } from './engine/conflict.js';
import { buildEvidence } from './engine/evidence.js';
import { coverage } from './engine/coverage.js';
import { embedTexts } from './semantic/embedder.js';
import { judgePairs } from './semantic/judge.js';
import { cosine } from './semantic/vectors.js';
import { maskOptions } from './semantic/mask.js';
import { fitSiteModel, predict, describe } from './engine/learn.js';
import { filterVisible } from './access.js';
import { decisionContext } from './twg.js';
import { fixFor, previewFix, applyFix, undoFix } from './fixes.js';
import { planRollout, startRollout, applyRollout, finishRollout, undoRollout, rolloutFor, findUpdates, readNewDecision } from './rollout.js';
import { proposeDecision } from './engine/change.js';
import { seedPrepare, seedStep, sampleItems, removeSample } from './demo.js';
import { laneFor } from './lanes.js';
import { semanticSearch, invalidateDecisionVectors, ensureVectors, backfillDecisionVectors } from './semantic/index.js';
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

const BACKFILL_PER_SECOND = 2;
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
  await ensureSchema({ inline: true });
}

/** Scheduled hourly: retry any migration that failed (covers minor-version upgrades too). */
export async function hourly() {
  await migrationQueue.push({ body: { reason: 'scheduled' } });
  await ensureSchema({ inline: true }).then(() => repo.prune()).then((r) => console.log('pruned', JSON.stringify(r))).catch((e) => console.warn('prune failed', e?.message || e));
  // Decisions recorded while the model was unavailable (or before it existed) get their vectors now.
  await backfillDecisionVectors({ limit: 100 }).then((r) => r.embedded && console.log('embedded decisions', JSON.stringify(r))).catch((e) => console.warn('vector backfill skipped', String(e?.message || e).slice(0, 120)));
  // Self-heal: a page that failed (a bad moment, not a bad page) is tried again, a few per hour at the normal pace.
  const failed = await repo.failedSources(50).catch(() => []);
  for (const [n, key] of failed.entries()) {
    const [product, , id] = String(key).split(':');
    if (product && id) {
      await indexQueue.push({ body: { product, id, force: true }, delayInSeconds: 5 + Math.floor(n / BACKFILL_PER_SECOND), concurrency: laneFor(product, id) });
    }
  }
  if (failed.length) console.log('requeued failed sources', failed.length);
  // Start the backfill once if it never started (missed lifecycle event), and again once per
  // INDEX_VERSION so improved indexing (e.g. corrected links) reaches existing content.
  const flag = `backfill:started:v${INDEX_VERSION}`;
  if (!(await kvs.get(flag).catch(() => null))) {
    await kvs.set(flag, { at: new Date().toISOString(), by: 'hourly' });
    await backfillQueue.push(backfillJobs(30, 60));
  }
}

// ============================================================ product events → queue
// Editing a page fires an event every few seconds (autosave). Without coalescing, each one would queue a job
// that fetches the page again. We remember when a job was last queued for an item and drop events that arrive
// within COALESCE_MS of it. The comparison uses our own timestamp rather than KVS expiry, which is not
// guaranteed to be instant. The window (5 s) is shorter than the job delay (6 s), so an edit after the window
// always queues a fresh job, and a job reads the page when it runs, after the quiet period: nothing is lost.
const COALESCE_MS = 5000;
const JOB_DELAY_SECONDS = 6;

async function enqueueIndex(product, id) {
  if (!id) return;
  const marker = `q:${product}:${id}`;
  try {
    const last = await kvs.get(marker);
    if (last && Date.now() - Number(last) < COALESCE_MS) return;
    await kvs.set(marker, Date.now(), { ttl: { unit: 'MINUTES', value: 5 } }); // TTL is only housekeeping
  } catch (e) {
    console.warn('coalescing unavailable, queueing directly', e?.message || e);
  }
  await indexQueue.push({
    body: { product, id: String(id), live: true },
    delayInSeconds: JOB_DELAY_SECONDS,
    concurrency: laneFor(product, id),
  });
}

export async function onConfluenceEvent(event) {
  const content = event?.content;
  if (!content || (content.type && content.type !== 'page')) return;
  await enqueueIndex('confluence', content.id);
}

/** Confluence comment created, edited or deleted: decisions are often made in comment threads, so re-index the page. */
export async function onConfluenceCommentEvent(event) {
  const container = event?.content?.container;
  if (!container || (container.type && container.type !== 'page')) return;
  await enqueueIndex('confluence', container.id);
}

export async function onJiraEvent(event) {
  const key = event?.issue?.key || event?.issue?.id;
  await enqueueIndex('jira', key);
}

// ------------------------------------------------------------ content lifecycle
// Trashed, archived, deleted, restored or unarchived content: queue a forced re-index. The indexer already treats
// a page that is gone or no longer current as "retract its decisions and resolve its conflicts", and a restored page
// as ordinary content, so there is one code path for all of it and nothing to lose if the database is mid-update.
export async function onContentLifecycle(event) {
  const isJira = String(event?.eventType || '').startsWith('avi:jira:');
  const id = isJira ? (event?.issue?.key || event?.issue?.id) : event?.content?.id;
  if (!id) return;
  const product = isJira ? 'jira' : 'confluence';
  await indexQueue.push({ body: { product, id: String(id), force: true }, delayInSeconds: 3, concurrency: laneFor(product, id) });
}

// ============================================================ consumers
const TRANSIENT = /limits? for the current installation|rate.?limit|too many requests|timed? ?out|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|temporar|try again/i;

// Retrying is done by putting the same job back on the queue with a delay and an attempt counter, instead of returning a
// retry request to the platform. It behaves the same under automatic and manual packaging, and it is bounded: after
// MAX_ATTEMPTS the failure is recorded so it shows on the Health tab (and the hourly job tries again later).
const MAX_ATTEMPTS = 6;
async function requeueIndex(body, minDelay = 30) {
  const attempt = (body.attempt || 0) + 1;
  if (attempt > MAX_ATTEMPTS) return false;
  const delayInSeconds = Math.min(900, minDelay * attempt + Math.floor(Math.random() * 60));
  await indexQueue.push({ body: { ...body, attempt }, delayInSeconds, concurrency: laneFor(body.product, body.id) });
  return true;
}

/** Consumer: index one page or issue. Transient failures put the job back on the queue with a delay. */
export async function indexConsumer(event) {
  const { product, id, force, live } = event.body || {};
  try {
    await ensureSchema({ inline: true });
    const summary = await indexContainer({ product, id, force, live });
    console.log('indexed', JSON.stringify(summary));
  } catch (error) {
    const msg = String(error?.message || error);
    // Tables not created yet (fresh install racing the migration consumer): retry shortly.
    if (/doesn't exist|no such table|Table .* not found/i.test(msg)) {
      await migrationQueue.push({ body: { reason: 'index-race' } });
      if (await requeueIndex(event.body || {})) return;
    }
    // Rate limits (Forge SQL per-install limits, product APIs) and transient network errors are retried with jitter,
    // never recorded as a failed page: the work is fine, the moment was just busy.
    if (error?.status === 429 || error?.status >= 500 || TRANSIENT.test(msg)) {
      console.warn('transient, will retry', product, id, msg.slice(0, 120));
      if (await requeueIndex(event.body || {})) return;
    }
    console.error('index failed', product, id, msg);
    await repo.recordSourceError(product === 'jira' ? `jira:issue:${id}` : `confluence:page:${id}`, msg).catch(() => {});
  }
}

/** Consumer: walk existing pages/issues page by page and enqueue index jobs. */
export async function backfillConsumer(event) {
  const { product, cursor, seen = 0, attempt = 0 } = event.body || {};
  if (seen >= BACKFILL_CAP) return;
  let page;
  try {
    page = product === 'confluence' ? await listConfluencePages(cursor) : await listJiraIssues(cursor);
  } catch (error) {
    const msg = String(error?.message || error);
    // The other product is simply not installed on this site: nothing to scan, and nothing to retry.
    if (error?.status === 403 && /not installed/i.test(msg)) { console.warn('backfill skipped, product not installed:', product); return; }
    // A hiccup while listing must not silently end the whole scan: ask again a little later, a few times.
    if ((error?.status === 429 || error?.status >= 500 || TRANSIENT.test(msg)) && attempt < 8) {
      console.warn('backfill listing failed, will retry', product, msg.slice(0, 100));
      await backfillQueue.push({ body: { ...event.body, attempt: attempt + 1 }, delayInSeconds: 60 + attempt * 30 });
      return;
    }
    throw error;
  }
  const ids = product === 'confluence' ? page.ids : page.keys;
  if (ids.length) {
    await indexQueue.push(ids.map((id, i) => ({
      body: { product, id },
      delayInSeconds: Math.min(900, 2 + Math.floor(i / BACKFILL_PER_SECOND)), // paced to fit the SQL budget
      concurrency: laneFor(product, id),
    })));
  }
  // The next page of ids is requested only after this page has had time to drain.
  if (page.next) await backfillQueue.push({ body: { product, cursor: page.next, seen: seen + ids.length }, delayInSeconds: Math.ceil(ids.length / BACKFILL_PER_SECOND) + 5 });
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
    if (open) return { title: `Stare Decisis: ${open} conflict${open > 1 ? 's' : ''}`, tooltip: 'This page contradicts earlier decisions' };
    if (active) return { title: `Stare Decisis: ${active} decision${active > 1 ? 's' : ''}`, tooltip: 'Decisions recorded on this page' };
    return { title: 'Stare Decisis', tooltip: 'No decisions or conflicts on this page' };
  } catch {
    return { title: 'Stare Decisis' };
  }
}

/** Jira: the label next to "Stare Decisis" in the work item's sidebar. Jira asks for it when the panel is first opened and each time it is closed. */
export async function issueContextProperties(payload) {
  const label = (text, type) => ({ status: { type: 'lozenge', value: { label: text, type } } });
  try {
    const issue = payload?.extension?.issue?.key;
    if (!issue) return {};
    await ensureSchema();
    const key = `jira:issue:${issue}`;
    const [findings, decisions] = await Promise.all([repo.findingsForContainer(key), repo.decisionsForContainer(key)]);
    const open = findings.filter((f) => f.state === 'OPEN').length;
    const active = decisions.filter((d) => d.status === 'ACTIVE').length;
    if (open) return label(`${open} conflict${open > 1 ? 's' : ''}`, 'removed');
    if (active) return label(`${active} decision${active > 1 ? 's' : ''}`, 'success');
    return label('No conflicts', 'default');
  } catch {
    return {};
  }
}

// ============================================================ helpers shared by UI and Rovo
function containerFromContext(context) {
  const ext = context?.extension || {};
  if (ext.content?.id) return { product: 'confluence', id: String(ext.content.id), key: `confluence:page:${ext.content.id}` };
  if (ext.issue?.key) return { product: 'jira', id: ext.issue.key, key: `jira:issue:${ext.issue.key}` };
  return null;
}

const VALUE_MAX = 28;
/** The two values in dispute, when the whole disagreement is one short difference; otherwise null. */
function valuesOf(fix) {
  if (!fix?.values) return null;
  const { from, to } = fix.values;
  const ok = (v) => v && v.trim().length > 1 && v.trim().length <= VALUE_MAX;
  return ok(from) && ok(to) ? { earlier: to.trim(), newer: from.trim() } : null;
}

function shapeFinding(f) {
  const settleable = !Number(f.came_first) && ['OPEN', 'ACKNOWLEDGED'].includes(f.state) && f.decision_status === 'ACTIVE';
  const fix = settleable ? fixFor(f.statement, f.decision_statement) : null;
  return {
    id: f.id,
    relation: f.relation,
    score: Number(f.score),
    reason: f.reason,
    state: f.state,
    statement: f.statement,
    explain: explainFinding({ relation: f.relation, score: Number(f.score), reason: f.reason, decision: { decidedAt: f.decision_decided_at } }),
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
    cameFirst: !!Number(f.came_first),
    // the newer side can become the decision, unless this row is the older side of the pair
    changeable: settleable,
    fixable: settleable && !Number(f.formal_side) && !!fix,
    // "14 days" against "30 days": shown on the buttons, so nobody has to read both sentences to know what they are choosing
    values: valuesOf(fix),
    containerKey: f.container_key,
    containerTitle: f.container_title || null,
    containerUrl: f.container_url || null,
    decisionContainerKey: f.decision_container_key || null,
  };
}

// ---- what this site has taught the system (see engine/learn.js)
const MODEL_KEY = 'site-model';
const MODEL_TTL_MS = 10 * 60 * 1000;
const MIN_LABELS = 30;

/** The learned model, rebuilt from reviewed warnings at most every 10 minutes (and right after someone judges one). */
async function siteModel() {
  const cached = await kvs.get(MODEL_KEY).catch(() => null);
  if (cached && Date.now() - cached.at < MODEL_TTL_MS) return cached.model;
  const model = fitSiteModel(await repo.labelledFindings(), { alpha: 0.1, delta: 0.1, minLabels: MIN_LABELS });
  await kvs.set(MODEL_KEY, { at: Date.now(), model }).catch(() => {});
  return model;
}

/** Adds "how often warnings like this turned out real here" once there are enough reviews to say. */
async function withLearning(findings) {
  if (!findings.length) return findings;
  const model = await siteModel().catch(() => null);
  if (!model || model.labels < MIN_LABELS) return findings;
  return findings.map((f) => ({
    ...f,
    learned: { p: Math.round(predict(model, { ...f, decision: { ...f.decision, containerKey: f.decisionContainerKey } }) * 100), basedOn: model.labels },
  }));
}

/** Findings for a container, keeping only those whose earlier decision the user can see (one query, no per-row lookups). */
async function visibleFindings(accountId, containerKey) {
  const rows = (await repo.findingsForContainer(containerKey)).map(shapeFinding);
  return withLearning(await filterVisible(accountId, rows, (x) => x.decisionContainerKey));
}

async function checkFreeText(accountId, text) {
  const statements = checkableStatements(text, { plain: true, includeHedged: true });
  const asDecisions = extractDecisions(text, { plain: true });
  const results = await checkStatements(statements);
  const shaped = results.map((f) => ({
    relation: f.relation, score: f.score, reason: isSuspicion(f) ? 'The second reader suspects that these contradict each other, but is not sure.' : f.reason, flagged: f.flagged, suspicion: isSuspicion(f) || undefined, statement: f.newStatement,
    suggestedRewrite: f.flagged ? fixFor(f.newStatement, f.existingStatement)?.after || null : null,
    decision: { id: f.decisionId, statement: f.existingStatement, title: f.existing.containerTitle, url: f.existing.containerUrl,
      containerKey: f.existing.containerKey, ownerAccountId: f.existing.ownerAccountId, decidedAt: f.existing.decidedAt },
  }));
  const visible = await filterVisible(accountId, shaped, (x) => x.decision.containerKey);
  return { isDecision: asDecisions.length > 0, parsed: asDecisions.map((d) => ({ chosen: d.chosen, rejected: d.rejected, polarity: d.polarity })), findings: visible, sentences: statements.length };
}

// ============================================================ UI resolvers
const resolver = new Resolver();
// Resolvers have a 25 s limit, so they never run migrations (see ensureSchema). While the database is being updated in
// the background they answer { migrating: true } and the UI retries. Resolvers that do not touch SQL opt out.
const define = (name, fn, { db = true } = {}) => resolver.define(name, async (req) => {
  try {
    if (db) await ensureSchema();
    return await fn(req);
  } catch (e) {
    if (e instanceof SchemaNotReady) return { migrating: true };
    throw e;
  }
});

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
  const named = (list) => (list || []).filter((k) => KNOWN_OPTIONS.has(k)).map((k) => spelled(k, d.statement)); // product names only, as written
  return { decision: { ...d, chosen: named(d.chosen), rejected: named(d.rejected) }, findings, history, graph, rollout: await rolloutFor(d, context.accountId) };
});

define('listLedger', async ({ payload, context }) => {
  const rows = await repo.listDecisions({
    status: payload?.status || 'ACTIVE', query: payload?.query || '', product: payload?.product || null,
    limit: 50, offset: Number(payload?.offset) || 0,
  });
  const [visible, totals, disputed] = await Promise.all([filterVisible(context.accountId, rows), repo.stats(), repo.disputedDecisions(rows.map((d) => d.id))]);
  return { decisions: visible.map((d) => ({ ...d, disputed: disputed.has(d.id) })), more: rows.more, stats: totals };
});

define('checkText', async ({ payload, context }) => {
  const [result, totals] = await Promise.all([checkFreeText(context.accountId, String(payload?.text || '').slice(0, 5000)), repo.stats().catch(() => null)]);
  return { ...result, decisionsInForce: totals?.decisions?.ACTIVE ?? null };
});

/** Loads both models as soon as the ledger or a check box is on screen, so the first check or preview after a quiet period does not make people wait. */
define('warmUp', async () => {
  await Promise.all([embedTexts(['ready'], { budgetMs: 8000 }), judgePairs([{ decision: 'Doors are locked.', statement: 'Doors are never locked.' }])]).catch(() => null);
  return { ok: true };
}, { db: false });

/**
 * Judge a conflict:
 *   ACKNOWLEDGED  "Both, keep them": a real conflict that people accept (stays visible, stops blocking Jira)
 *   DISMISSED     "Not a conflict": a false alarm. Hidden from every view and never re-raised for the same text;
 *                 counted in the Health tab so the false-alarm rate is visible.
 */
async function judgeFinding(id, state, context, note) {
  const f = await repo.getFinding(id);
  if (!f) return { error: 'Not found' };
  const [ok] = await filterVisible(context.accountId, [f], (x) => x.container_key);
  if (!ok) return { error: 'No access' };
  // Only an answer a person gave can be taken back; a conflict that was settled by an edit stays settled.
  if (state === 'OPEN' && !['ACKNOWLEDGED', 'DISMISSED'].includes(f.state)) return { error: 'This conflict has changed since. Re-check the page to see where it stands.' };
  // The same disagreement seen from the other page is judged together with this one.
  const mirrors = await repo.mirrorFindingIds(f.id, state === 'OPEN' ? f.state : 'OPEN'); // taking an answer back undoes it on both pages
  for (const id of [f.id, ...mirrors]) {
    await repo.setFindingState(id, state, { actorAccountId: context.accountId, note: id === f.id ? (note || '') : 'mirror of a judged conflict' });
  }
  const mirrorRows = await Promise.all(mirrors.map((m) => repo.getFinding(m)));
  await refreshGateStatus([f.container_key, ...mirrorRows.filter(Boolean).map((m) => m.container_key)]);
  await kvs.delete(MODEL_KEY).catch(() => {}); // a new review changes what the site has taught the model
  return { ok: true };
}
define('acknowledgeFinding', async ({ payload, context }) => judgeFinding(payload.id, 'ACKNOWLEDGED', context, payload.note));
define('dismissFinding', async ({ payload, context }) => judgeFinding(payload.id, 'DISMISSED', context, payload.note));
/** Undo of either answer: the conflict is open again, and no longer counts as a review. */
define('reopenFinding', async ({ payload, context }) => judgeFinding(payload.id, 'OPEN', context, 'answer taken back'));

/** "Suggest a fix": the person sees the exact change first, applies it as themselves, and can undo it. */
define('previewFix', async ({ payload, context }) => previewFix(payload?.id, context));
define('applyFix', async ({ payload, context }) => applyFix(payload?.id, String(payload?.after || ''), context));
define('undoFix', async ({ payload, context }) => undoFix(payload?.id, context));

/** "Change a decision everywhere": plan, change the decision, one call per page, finish; undo works the same way (see rollout.js). */
define('proposeChange', async ({ payload, context }) => {
  const f = await repo.getFinding(String(payload?.findingId || ''));
  const d = f && await repo.getDecision(f.decision_id);
  if (!d) return { error: 'That conflict no longer exists.' };
  const seen = await filterVisible(context.accountId, [{ containerKey: f.container_key }, { containerKey: d.containerKey }]);
  if (seen.length < 2) return { error: 'You do not have access to both sides of this conflict.' };
  return { decisionId: d.id, current: d.statement, newer: f.statement, ...proposeDecision(d.statement, f.statement) };
});
define('planRollout', async ({ payload, context }) => planRollout(payload?.decisionId, payload?.text, context));
define('startRollout', async ({ payload, context }) => startRollout(payload?.id, context));
define('applyRollout', async ({ payload, context }) => applyRollout(payload?.id, payload?.rows, context));
define('finishRollout', async ({ payload, context }) => finishRollout(payload?.id, context));
define('undoRollout', async ({ payload, context }) => undoRollout(payload?.id, context));

/** Site-wide inbox of open conflicts, best first; both the page or issue and the decision must be visible to the user. */
define('exportLedger', async ({ payload, context }) => {
  const rows = await repo.listDecisions({ status: payload?.status || 'ACTIVE', limit: 200 });
  const visible = await filterVisible(context.accountId, rows);
  const day = (d) => String(d || '').slice(0, 10);
  const lines = ['# Decision Ledger', '', `Exported ${new Date().toISOString().slice(0, 10)}. ${visible.length} decision(s).`, '',
    '| Decision | Source | Status | Decided |', '|---|---|---|---|'];
  for (const d of visible) {
    const cell = (t) => String(t || '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
    lines.push(`| ${cell(d.statement)} | ${d.containerUrl ? `[${cell(d.containerTitle)}](${d.containerUrl})` : cell(d.containerTitle)} | ${d.status} | ${day(d.decidedAt)} |`);
  }
  return { markdown: lines.join('\n'), count: visible.length, more: rows.more };
});

/** "Why was this flagged?": the evidence behind one finding. Read-only, permission-checked as the asking user. */
define('whyFlagged', async ({ payload, context }) => {
  const f = await repo.getFinding(String(payload?.id || ''));
  if (!f) return { error: 'That finding no longer exists.' };
  const d = await repo.getDecision(f.decision_id);
  if (!d) return { error: 'The decision it was checked against no longer exists.' };
  const seen = await filterVisible(context.accountId, [{ containerKey: f.container_key }, { containerKey: d.containerKey }]);
  if (seen.length < 2) return { error: 'You do not have access to both sides of this conflict.' };
  let sim = null;
  try {
    const v = await embedTexts([maskOptions(f.statement), maskOptions(d.statement)], { budgetMs: 8000 });
    if (v && v[0] && v[1]) sim = Math.round(cosine(v[0], v[1]) * 100) / 100;
  } catch (e) { console.warn('why: similarity skipped', String(e?.message || e).slice(0, 100)); }
  const opinion = f.relation === 'POSSIBLE' ? (await judgePairs([{ decision: d.statement, statement: f.statement }]).catch(() => null))?.[0] ?? null : null;
  return buildEvidence({ statement: f.statement, relation: f.relation, score: Number(f.score) }, d, { sim, opinion });
});

define('listConflicts', async ({ payload, context }) => {
  const { rows, more } = await repo.listOpenFindings({ limit: 25, offset: Number(payload?.offset) || 0 });
  const withContainers = rows.map((r) => ({ ...shapeFinding(r), decisionContainerKey: r.decision_container_key }));
  const visible = await filterVisible(context.accountId, await filterVisible(context.accountId, withContainers, (x) => x.containerKey),
    (x) => x.decisionContainerKey);
  return { conflicts: await withLearning(visible), more, hiddenByPermissions: withContainers.length - visible.length };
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
  await invalidateDecisionVectors();
  await refreshGateStatus(affected);
  return { ok: true, decision: updated };
});

define('reactivateDecision', async ({ payload, context }) => {
  const d = await repo.getDecision(payload.decisionId);
  if (!d) return { error: 'Not found' };
  const [ok] = await filterVisible(context.accountId, [d]);
  if (!ok) return { error: 'No access' };
  const updated = await repo.setDecisionStatus(d.id, 'ACTIVE', { actorAccountId: context.accountId, note: 'reactivated' });
  await invalidateDecisionVectors();
  // A reactivated decision is checked against existing content again.
  const touched = await reverseCheck([updated], { excludeContainerKey: updated.containerKey });
  await refreshGateStatus(touched);
  return { ok: true, decision: updated, newConflicts: touched.length };
});

export const STALE_DAYS = 365;

define('getHealth', async ({ context }) => {
  const [health, model, stale] = await Promise.all([repo.health(), siteModel().catch(() => null), repo.staleDecisions(STALE_DAYS, 10)]);
  return {
    ...health,
    errors: await filterVisible(context.accountId, health.errors), // a failed page may be one this person cannot open
    stale: { days: STALE_DAYS, items: await filterVisible(context.accountId, stale) },
    learning: model ? {
      labels: model.labels, real: model.real, valid: model.valid, needed: MIN_LABELS, summary: describe(model),
      threshold: model.valid ? Math.round(model.threshold * 100) : null, falseRateUpper: model.valid ? Math.round(model.falseRateUpper * 100) : null,
      recall: model.valid ? Math.round(model.recall * 100) : null, alpha: Math.round(model.alpha * 100), confidence: Math.round((1 - model.delta) * 100),
    } : null,
  };
});

define('getSettings', async () => ({ ...(await getSettings()), jira: JIRA_ENABLED }), { db: false });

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
}, { db: false });

const RESCAN_PAUSE_MS = 15 * 60 * 1000;
define('rescanAll', async ({ context }) => {
  // Anyone may ask for a re-scan, but a site only needs one at a time.
  const last = await kvs.get('rescan:last').catch(() => null);
  if (last && Date.now() - Number(last) < RESCAN_PAUSE_MS) return { started: true, already: true };
  await kvs.set('rescan:last', Date.now(), { ttl: { unit: 'HOURS', value: 1 } });
  // Re-index every page and issue (rate-limited by the backfill consumer). Used after engine updates.
  await backfillQueue.push(backfillJobs(2, 5));
  await kvs.set(`backfill:started:v${INDEX_VERSION}`, { at: new Date().toISOString(), by: context.accountId });
  await repo.audit({ actorAccountId: context.accountId, action: 'RESCAN_STARTED', detail: { version: INDEX_VERSION } });
  return { started: true };
});

// Sample content runs as three resolver calls (prepare, one call per step, finish). Each call is short, and the
// UI shows progress. Content is created as the clicking user, which a background queue could not do.
define('seedPrepare', async ({ payload }) => seedPrepare({ spaceKey: payload?.spaceKey, projectKey: payload?.projectKey }));
define('seedStep', async ({ payload }) => seedStep(Number(payload?.index) || 0, payload?.ctx || {}));
define('seedItems', async () => ({ count: (await sampleItems()).length }), { db: false });
define('seedRemove', async ({ context }) => {
  const result = await removeSample();
  await repo.audit({ actorAccountId: context.accountId, action: 'DEMO_REMOVED', detail: { removed: result.removed, alreadyGone: result.alreadyGone, failed: result.failed.length } });
  return result;
});
define('seedFinish', async ({ payload, context }) => {
  await repo.audit({ actorAccountId: context.accountId, action: 'DEMO_SEEDED', detail: payload?.summary || {} });
  return { ok: true };
});

export const handler = resolver.getDefinitions();

// ============================================================ Rovo actions (also exposed as MCP tools)
// Actions receive (payload, context). Inputs the LLM extracted are never trusted for authorization:
// identity comes from context.accountId and every read is permission-filtered as that user.

const brief = (d) => ({
  id: d.id, statement: d.statement, status: d.status, source: d.containerTitle, url: d.containerUrl,
  decidedAt: d.decidedAt, chosen: d.chosen, rejected: d.rejected,
});

async function actionSearchDecisionsImpl(payload, context) {
  const rows = await repo.listDecisions({ status: payload?.status || 'ACTIVE', query: String(payload?.query || '').slice(0, 200), limit: 25 });
  let visible = await filterVisible(context.accountId, rows);
  // Search by meaning as well: "where do we keep invoices?" finds the billing database decision.
  if (payload?.query && visible.length < 5) {
    const hits = await semanticSearch(String(payload.query).slice(0, 300)).catch(() => null);
    if (hits?.length) {
      const have = new Set(visible.map((d) => d.id));
      const more = (await repo.decisionsByIds(hits.map((h) => h.id).filter((id) => !have.has(id)))).sort((a, b) => hits.findIndex((h) => h.id === a.id) - hits.findIndex((h) => h.id === b.id));
      visible = [...visible, ...(await filterVisible(context.accountId, more))];
    }
  }
  if (!visible.length && payload?.query) {
    // Fall back to semantic-ish retrieval through the term index when LIKE finds nothing.
    const cands = await repo.candidateDecisions(terms(payload.query), { limit: 25 });
    visible = await filterVisible(context.accountId, cands);
  }
  // Which of the question's topic words does no result mention? That is a fact the answer can lead with.
  const cov = payload?.query ? coverage(payload.query, visible) : null;
  return {
    count: visible.length,
    decisions: visible.map((d, i) => ({ ...brief(d), mentionsQueryWords: cov ? cov.matched[i] : undefined })),
    ...(cov && cov.uncovered.length ? {
      topicWordsInNoResult: cov.uncovered,
      note: `No returned decision mentions: ${cov.uncovered.join(', ')}. If that is the main subject of the question, say that no recorded decision covers it and treat the results as loosely related only.`,
    } : {}),
  };
}

async function actionCheckStatementImpl(payload, context) {
  const statement = String(payload?.statement || '').slice(0, 5000);
  if (!statement.trim()) return { error: 'Provide the statement or plan to check.' };
  const r = await checkFreeText(context.accountId, statement);
  return {
    verdict: r.findings.some((f) => f.flagged && f.relation !== 'POSSIBLE') ? 'CONFLICTS_WITH_EXISTING_DECISIONS' : r.findings.some((f) => f.flagged) ? 'MAY_CONFLICT_READ_BOTH_SIDES' : 'NO_CONFLICT_FOUND',
    note: 'Fixed rules decide first. POSSIBLE findings and suspicions are the opinion of a small bundled model: read both sides before relying on them. For conflicts that need world knowledge, compare the statement with search-decisions results yourself.',
    findings: r.findings.slice(0, 10).map((f) => ({ ...f, explanation: explainInWords({ ...f, decision: { decidedAt: f.existing?.decidedAt } }) })),
  };
}

async function actionListOpenConflictsImpl(payload, context) {
  const { rows } = await repo.listOpenFindings({ limit: Math.min(Number(payload?.limit) || 10, 25) });
  const shaped = rows.map((r) => ({ ...shapeFinding(r), decisionContainerKey: r.decision_container_key }));
  const visible = await filterVisible(context.accountId, await filterVisible(context.accountId, shaped, (x) => x.containerKey),
    (x) => x.decisionContainerKey);
  return {
    count: visible.length,
    conflicts: visible.map((c) => ({
      id: c.id, relation: c.relation, confidence: c.score, reason: c.reason,
      assessment: c.explain.confidence.label, why: c.explain.points, nextSteps: c.explain.nextSteps,
      whatItSays: c.statement, where: c.containerKey, suggestedRewrite: fixFor(c.statement, c.decision.statement)?.after || null,
      earlierDecision: { id: c.decision.id, statement: c.decision.statement, source: c.decision.title, url: c.decision.url },
    })),
    note: 'These are open conflicts between current content and active decisions. Two decisions that disagree come first, then the strongest.',
  };
}

/** Counts given to an agent only include pages and work items this person can open. */
const openFindingsYouSee = async (id, context) => filterVisible(context.accountId, await repo.findingsForDecision(id), (f) => f.container_key);

async function actionGetDecisionImpl(payload, context) {
  const d = await repo.getDecision(String(payload?.decisionId || ''));
  if (!d) return { error: 'Decision not found' };
  const [visible] = await filterVisible(context.accountId, [d]);
  if (!visible) return { error: 'You do not have access to the source of this decision' };
  const [history, findings] = await Promise.all([repo.auditFor(d.id, 10), openFindingsYouSee(d.id, context)]);
  return { decision: brief(d), openConflicts: findings.length, history: history.map((h) => ({ action: h.action, at: h.created_at, by: h.actor_account_id })) };
}

/** "Where do we stand on X?": the decision in force, its history, and whether it is stale or contested. */
async function actionDecisionBriefImpl(payload, context) {
  const topic = String(payload?.topic || '').trim().slice(0, 200);
  if (!topic) return { error: 'Provide the topic, for example "database for billing".' };
  const byLike = await repo.listDecisions({ status: 'ALL', query: topic, limit: 40 });
  const byTerms = await repo.candidateDecisions(terms(topic), { limit: 40 });
  const bySense = await semanticSearch(topic).then((hits) => (hits?.length ? repo.decisionsByIds(hits.map((h) => h.id)) : [])).catch(() => []);
  const merged = [...new Map([...byLike, ...byTerms, ...bySense].map((d) => [d.id, d])).values()];
  const visible = await filterVisible(context.accountId, merged);
  if (!visible.length) return { topic, found: 0, summary: 'No decision on this topic that you can see.', note: 'Say plainly that no recorded decision covers this topic, mention you only see pages and issues the user may open, and offer to record one.' };
  const cov = coverage(topic, visible);
  const conflicts = contestedPairs(visible.filter((d) => d.status === 'ACTIVE'));
  const stance = stanceOf(visible, { conflicts });
  const open = stance.current ? (await openFindingsYouSee(stance.current.id, context)).length : 0;
  const timeline = [...visible].sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt))).slice(0, 12)
    .map((d) => ({ ...brief(d), status: d.status }));
  return {
    topic, found: visible.length, summary: stance.summary,
    inForce: stance.current ? brief(stance.current) : null,
    contested: stance.competing, possiblyOutOfDate: stance.stale, openConflictsOnCurrent: open,
    timeline,
    ...(cov.uncovered.length ? {
      topicWordsInNoResult: cov.uncovered,
      note: `No decision mentions: ${cov.uncovered.join(', ')}. If that is the main subject of the question, say no recorded decision covers it and present the rest only as loosely related.`,
    } : {}),
    advice: stance.competing ? 'Decisions that disagree are in force. Compare them and supersede the outdated one.'
      : stance.stale ? 'The decision is old. Confirm with its owner that it still holds.'
        : open ? 'The decision is current but some content disagrees with it. Run list-open-conflicts.' : 'Nothing needs attention.',
  };
}

/** "What would break if we hold to this decision?": places that still rely on what it ruled out. */
async function actionImpactImpl(payload, context) {
  const d = await repo.getDecision(String(payload?.decisionId || ''));
  if (!d) return { error: 'Decision not found' };
  const [visible] = await filterVisible(context.accountId, [d]);
  if (!visible) return { error: 'You do not have access to the source of this decision' };
  const ruledOut = (d.rejected || []).map((o) => String(o).split(' ')[0]).filter(Boolean);
  const flagged = (await openFindingsYouSee(d.id, context)).length;
  if (!ruledOut.length) return { decision: brief(d), flaggedAlready: flagged, atRisk: [], note: 'This decision does not rule anything out, so nothing is at risk of using a banned option.' };
  const cands = await repo.candidateStatements(ruledOut, { excludeContainerKey: d.containerKey, limit: 80 });
  const hits = cands.filter((st) => { const toks = new Set(terms(st.statement)); return ruledOut.some((o) => toks.has(o)); });
  const seen = await filterVisible(context.accountId, hits);
  const places = [...new Map(seen.map((s) => [s.containerKey, s])).values()].slice(0, 15)
    .map((s) => ({ where: s.containerTitle, url: s.containerUrl, statement: s.statement }));
  return {
    decision: brief(d), ruledOut, flaggedAlready: flagged, atRisk: places,
    note: places.length ? `${places.length} place(s) still mention ${ruledOut.join(', ')}. Review them or confirm they are about something else.` : 'No stored content still relies on what this decision ruled out.',
  };
}

/** "What would have to change if we changed this decision to ...?": a read-only preview. The change itself is made in the app, by a person. */
async function actionPreviewChangeImpl(payload, context) {
  const d = await repo.getDecision(String(payload?.decisionId || ''));
  if (!d) return { error: 'Decision not found' };
  const [visible] = await filterVisible(context.accountId, [d]);
  if (!visible) return { error: 'You do not have access to the source of this decision' };
  if (d.status !== 'ACTIVE') return { error: `Decision is already ${d.status}` };
  const next = readNewDecision(d, payload?.newDecision);
  if (next.error) return next;
  const { items, hidden } = await findUpdates(d, next.decision, context.accountId);
  const pick = (status) => items.filter((x) => x.status === status);
  const row = (x) => ({ where: x.title, url: x.url, now: x.before, ...(x.after ? { after: x.after } : { why: x.why }) });
  return {
    changesNothing: true, decision: brief(d), newDecision: next.decision.statement,
    canBeUpdated: pick('ready').slice(0, 20).map(row), needsAPerson: pick('person').slice(0, 10).map(row), leftAloneAsHistory: pick('history').length,
    counts: { update: pick('ready').length, person: pick('person').length }, hiddenFromYou: hidden,
    instruction: 'This is a preview. To make the change, open the Decision Ledger, open this decision and choose "Change this decision". Every edit is shown there first and can be undone.',
  };
}

/** Step 1 of a write: describe the change and issue a one-time confirmation code. Changes nothing. */
async function actionProposeSupersedeImpl(payload, context) {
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
async function actionConfirmSupersedeImpl(payload, context) {
  const code = String(payload?.confirmationCode || '').trim().toUpperCase();
  const pending = code ? await kvs.get(`confirm:${code}`) : null;
  if (!pending) return { error: 'Unknown or expired confirmation code. Propose the change again.' };
  if (pending.accountId !== context.accountId) return { error: 'This confirmation code belongs to a different user.' };
  await kvs.delete(`confirm:${code}`);
  const affected = await repo.containersWithFindingsFor(pending.decisionId);
  const updated = await repo.setDecisionStatus(pending.decisionId, 'SUPERSEDED', {
    actorAccountId: context.accountId, actorKind: 'rovo', note: pending.reason,
  });
  await invalidateDecisionVectors();
  await refreshGateStatus(affected);
  return { applied: true, decision: brief(updated) };
}

async function actionRecordDecisionImpl(payload, context) {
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
  if (saved) { await ensureVectors([saved.statement]).catch(() => null); await invalidateDecisionVectors(); }
  const touched = saved ? await reverseCheck([saved], { excludeContainerKey: saved.containerKey }) : [];
  await refreshGateStatus(touched);
  return { recorded: true, decision: saved ? brief(saved) : null, conflictsWith: conflicts.slice(0, 5), existingContentNowFlagged: touched.length };
}

// Every action is exported through the same guard: it waits for the schema, and while the database is being
// updated it answers with a clear message the agent can relay instead of failing the tool call.
const guard = (impl) => async (payload, context) => {
  try {
    await ensureSchema();
    return await impl(payload, context);
  } catch (e) {
    if (e instanceof SchemaNotReady) return { error: 'Stare Decisis is finishing a database update. Ask again in about a minute.' };
    throw e;
  }
};
export const actionSearchDecisions = guard(actionSearchDecisionsImpl);
export const actionCheckStatement = guard(actionCheckStatementImpl);
export const actionListOpenConflicts = guard(actionListOpenConflictsImpl);
export const actionGetDecision = guard(actionGetDecisionImpl);
export const actionDecisionBrief = guard(actionDecisionBriefImpl);
export const actionImpact = guard(actionImpactImpl);
export const actionPreviewChange = guard(actionPreviewChangeImpl);
export const actionProposeSupersede = guard(actionProposeSupersedeImpl);
export const actionConfirmSupersede = guard(actionConfirmSupersedeImpl);
export const actionRecordDecision = guard(actionRecordDecisionImpl);
