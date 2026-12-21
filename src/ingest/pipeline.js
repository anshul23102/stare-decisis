// Indexing pipeline for one page or issue:
//   fetch (ADF) -> extract decisions -> reconcile with the ledger -> check every statement against
//   active decisions elsewhere -> store findings.
// Idempotent: unchanged content (same hash) is skipped unless force is set, so retries and
// duplicate product events cost almost nothing.

import { fetchConfluencePage, fetchJiraIssue } from './sources.js';
import { extractDecisions, checkableStatements } from '../engine/extract.js';
import { findConflicts, LedgerIndex } from '../engine/conflict.js';
// Bump when indexing logic changes so every source is re-indexed once (hash changes).
export const INDEX_VERSION = '5';

import {
  sha, reconcileContainerDecisions, candidateDecisions, replaceContainerFindings, getSource, putSource,
} from '../db/repo.js';

/** Turn fetched content into (decisions, statements) with per-comment attribution for Jira. */
export function analyse(src) {
  if (src.product === 'confluence') {
    return { decisions: extractDecisions(src.body), statements: checkableStatements(src.body), hashInput: src.body };
  }
  const decisions = [];
  const statements = [];
  const parts = [];
  const add = (doc, attribution) => {
    if (!doc) return;
    parts.push(JSON.stringify(doc));
    for (const d of extractDecisions(doc)) decisions.push({ ...d, ...attribution });
    for (const s of checkableStatements(doc)) statements.push({ ...s, ...attribution });
  };
  add({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: src.summary }] }] }, {});
  add(src.description, {});
  for (const c of src.comments) add(c.body, { ownerAccountId: c.authorAccountId, decidedAt: c.created, commentId: c.id });
  return { decisions, statements, hashInput: parts.join('\n') };
}

/** Check statements against active decisions outside this container. */
export async function checkStatements(statements, { excludeContainerKey = '' } = {}) {
  if (!statements.length) return [];
  const queryTerms = statements.flatMap((s) => LedgerIndex.docTerms(s));
  const candidates = await candidateDecisions(queryTerms, { excludeContainerKey });
  const index = new LedgerIndex();
  for (const c of candidates) index.add(c.id, c);
  return findConflicts(statements, index, { limit: 25 });
}

/**
 * @param {{product:'confluence'|'jira', id:string, force?:boolean}} job
 * @returns {Promise<object>} summary for logs and the UI
 */
export async function indexContainer({ product, id, force = false }) {
  const src = product === 'confluence' ? await fetchConfluencePage(id) : await fetchJiraIssue(id);
  if (!src) return { skipped: 'not-found', product, id };
  if (src.status && src.status !== 'current') return { skipped: `status-${src.status}`, product, id };

  const { decisions, statements, hashInput } = analyse(src);
  const contentHash = sha(`${INDEX_VERSION}\n${hashInput}`);
  const prev = await getSource(src.containerKey);
  if (!force && prev && prev.content_hash === contentHash) {
    return { skipped: 'unchanged', containerKey: src.containerKey };
  }

  const reconciled = await reconcileContainerDecisions(src, decisions);
  const findings = (await checkStatements(statements, { excludeContainerKey: src.containerKey })).filter((f) => f.flagged);
  await replaceContainerFindings(src, findings);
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
  };
}
