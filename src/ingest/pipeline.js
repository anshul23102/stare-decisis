// Indexing pipeline for one page or issue:
//   fetch (ADF) -> extract decisions -> reconcile with the ledger -> check every statement against
//   active decisions elsewhere -> store findings.
// Idempotent: unchanged content (same hash) is skipped unless force is set, so retries and
// duplicate product events cost almost nothing.

import { fetchConfluencePage } from './sources.js';
import { fetchJiraIssue } from '../jira.js';
import { extractDecisions, checkableStatements } from '../engine/extract.js';
import { findConflicts, LedgerIndex } from '../engine/conflict.js';
// Bump when indexing logic changes so every source is re-indexed once (hash changes).
export const INDEX_VERSION = '11';

import {
  sha, reconcileContainerDecisions, candidateDecisions, replaceContainerFindings, getSource, putSource,
  replaceContainerStatements, candidateStatements, upsertFindings, retractContainer, isCheckable, hasOpenFindings,
} from '../db/repo.js';
import { refreshGateStatus } from './gate.js';
import { getSettings, THRESHOLDS, scopedScore, isExcluded } from '../settings.js';

/** Turn fetched content into (decisions, statements) with per-comment attribution for Jira. */
// Hard caps per page or issue: a handful of enormous documents must not dominate storage or indexing time.
export const MAX_DECISIONS_PER_CONTAINER = 200;
export const MAX_STATEMENTS_PER_CONTAINER = 400;

const byStrength = (a, b) => (b.confidence ?? 0) - (a.confidence ?? 0);

/**
 * Turn fetched content into decisions and checkable statements. Comments are analysed separately so a
 * decision made in comment #14 is attributed to that comment's author and date.
 */
export function analyse(src) {
  const decisions = [];
  const statements = [];
  const parts = [];
  const title = src.title || '';
  const add = (doc, attribution) => {
    if (!doc) return;
    parts.push(typeof doc === 'string' ? doc : JSON.stringify(doc));
    for (const d of extractDecisions(doc, { title })) decisions.push({ ...d, ...attribution });
    for (const s of checkableStatements(doc, { title })) statements.push({ ...s, ...attribution });
  };
  if (src.product === 'confluence') {
    add(src.body, {});
  } else {
    add({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: src.summary }] }] }, {});
    add(src.description, {});
  }
  for (const c of src.comments || []) add(c.body, { ownerAccountId: c.authorAccountId, decidedAt: c.created, commentId: c.id });
  return {
    decisions: decisions.sort(byStrength).slice(0, MAX_DECISIONS_PER_CONTAINER),
    statements: statements.sort(byStrength).slice(0, MAX_STATEMENTS_PER_CONTAINER),
    hashInput: parts.join('\n'),
  };
}

/** Re-score findings with the admin's sensitivity and cross-scope policy. */
export function applyPolicy(findings, newScope, settings) {
  const threshold = THRESHOLDS[settings.sensitivity] ?? 0.45;
  return findings.map((f) => {
    const score = scopedScore(f.score, newScope, f.existing?.scopeKey, settings);
    const isFlagType = f.relation === 'REVERSAL' || f.relation === 'CONFLICT';
    const plainStatement = f.existing && f.newSource === 'statement';
    return { ...f, score: Math.round(score * 100) / 100, flagged: isFlagType && score >= (plainStatement ? Math.max(threshold, 0.62) : threshold) };
  });
}

/** Check statements against active decisions outside this container. */
export async function checkStatements(statements, { excludeContainerKey = '', scopeKey = null } = {}) {
  if (!statements.length) return [];
  const queryTerms = statements.flatMap((s) => LedgerIndex.docTerms(s));
  const candidates = await candidateDecisions(queryTerms, { excludeContainerKey });
  const index = new LedgerIndex();
  for (const c of candidates) index.add(c.id, c);
  // Threshold 0 here: every relation is returned, then the admin policy decides what is flagged.
  const raw = findConflicts(statements, index, { limit: 25, threshold: 0 });
  const bySource = new Map(statements.map((s) => [s.statement, s.source]));
  return applyPolicy(raw.map((f) => ({ ...f, newSource: bySource.get(f.newStatement) })), scopeKey, await getSettings());
}

/**
 * Two-way checking: a decision that is NEW in this run is checked against statements already stored for
 * other pages and issues, so existing content that contradicts it gets flagged too.
 * @returns {Promise<string[]>} container keys that received findings
 */
export async function reverseCheck(newDecisions, { excludeContainerKey = '' } = {}) {
  const touched = new Set();
  const settings = await getSettings();
  for (const d of newDecisions) {
    const index = new LedgerIndex();
    index.add(d.id, { ...d, status: 'ACTIVE' });
    const candidates = await candidateStatements(LedgerIndex.docTerms(d), { excludeContainerKey, limit: 150 });
    const findings = [];
    for (const st of candidates) {
      const raw = findConflicts([st], index, { limit: 1, threshold: 0 }).map((f) => ({ ...f, newSource: st.source }));
      for (const f of applyPolicy(raw, st.scopeKey, settings)) {
        if (!f.flagged) continue;
        findings.push({ ...f, product: st.product, containerKey: st.containerKey, containerTitle: st.containerTitle, containerUrl: st.containerUrl });
        touched.add(st.containerKey);
      }
    }
    if (findings.length) await upsertFindings(findings);
  }
  return [...touched];
}

/**
 * @param {{product:'confluence'|'jira', id:string, force?:boolean}} job
 * @returns {Promise<object>} summary for logs and the UI
 */
export async function indexContainer({ product, id, force = false }) {
  const src = product === 'confluence' ? await fetchConfluencePage(id) : await fetchJiraIssue(id);
  const key = product === 'jira' ? `jira:issue:${id}` : `confluence:page:${id}`;
  // Gone or no longer current (trashed, archived, draft): its decisions are no longer live.
  if (!src) {
    await retractContainer(key, 'deleted');
    await refreshGateStatus([key]);
    return { retracted: 'not-found', containerKey: key };
  }
  if (src.status && src.status !== 'current') {
    await retractContainer(src.containerKey, src.status);
    return { retracted: `status-${src.status}`, containerKey: src.containerKey };
  }

  const settings = await getSettings();
  if (isExcluded(src.scopeKey, settings)) {
    await retractContainer(src.containerKey, 'excluded');
    return { skipped: 'excluded-scope', containerKey: src.containerKey };
  }
  const { decisions, statements, hashInput } = analyse(src);
  const contentHash = sha(`${INDEX_VERSION}\n${hashInput}`);
  const prev = await getSource(src.containerKey);
  if (!force && prev && prev.content_hash === contentHash) {
    return { skipped: 'unchanged', containerKey: src.containerKey };
  }

  const reconciled = await reconcileContainerDecisions(src, decisions);
  // Query budget: most pages have nothing that can contradict a decision, so do not search for candidates then,
  // and do not touch the findings table when there were no findings before and none now.
  const checkable = statements.filter(isCheckable);
  const findings = checkable.length
    ? (await checkStatements(checkable, { excludeContainerKey: src.containerKey, scopeKey: src.scopeKey })).filter((f) => f.flagged)
    : [];
  // Old findings must be re-judged even when this check found nothing. The page's own finding count does not include
  // findings that a NEW decision raised against it (reverse check), so look at what is actually stored.
  if (findings.length || (prev && Number(prev.finding_count) > 0) || (await hasOpenFindings(src.containerKey))) {
    await replaceContainerFindings(src, findings);
  }
  await replaceContainerStatements(src, statements);

  // New decisions: flag existing content elsewhere that already contradicts them.
  const fresh = reconciled.decisions.filter((d) => d.id && reconciled.insertedIds?.includes(d.id));
  const touched = fresh.length ? await reverseCheck(fresh, { excludeContainerKey: src.containerKey }) : [];
  await refreshGateStatus([src.containerKey, ...touched]);
  await putSource(src.containerKey, {
    contentHash, versionNumber: src.versionNumber, decisionCount: reconciled.decisions.length, findingCount: findings.length,
  });

  return {
    containerKey: src.containerKey,
    title: src.title,
    decisions: reconciled.decisions.length,
    inserted: reconciled.inserted,
    retracted: reconciled.retracted,
    findings: findings.length,
    reverseFlagged: touched.length,
  };
}
