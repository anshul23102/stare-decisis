// Indexing pipeline for one page or issue:
//   fetch (ADF) -> extract decisions -> reconcile with the ledger -> check every statement against
//   active decisions elsewhere -> store findings.
// Idempotent: unchanged content (same hash) is skipped unless force is set, so retries and
// duplicate product events cost almost nothing.

import { fetchConfluencePage } from './sources.js';
import { fetchJiraIssue } from '../jira.js';
import { extractDecisions, checkableStatements } from '../engine/extract.js';
import { findConflicts, openPairs, opinionCounts, LedgerIndex, bar, READER_MIN_SIM } from '../engine/conflict.js';
// Bump when indexing logic changes so every source is re-indexed once (hash changes).
export const INDEX_VERSION = '21';
/**
 * What was judged, and how. Unchanged content is skipped, so the settings that decide what gets flagged are part of the fingerprint:
 * after they change, "Re-scan site" judges everything again.
 */
export const fingerprint = (hashInput, settings) => sha(`${INDEX_VERSION}|${settings.sensitivity}|${settings.crossScope}\n${hashInput}`);

import {
  sha, reconcileContainerDecisions, candidateDecisions, replaceContainerFindings, getSource, putSource,
  replaceContainerStatements, candidateStatements, upsertFindings, retractContainer, decisionsByIds, hasOpenFindings, openFindingCount,
} from '../db/repo.js';
import { refreshGateStatus } from './gate.js';
import { headsUp, isNews, readNotice } from './notice.js';
import { selectForCheck } from './select.js';
export { selectForCheck };
import { ensureVectors, semanticCandidates, similarStatements, invalidateDecisionVectors } from '../semantic/index.js';
import { secondOpinions, withoutMisreadings } from '../semantic/judge.js';
import { getSettings, THRESHOLDS, OPINION_LEVELS, scopedScore, isExcluded, readerMaySpeak } from '../settings.js';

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
    // Tentative wording (only ever checked on request) can be a lower-confidence hint, never a firm flag, whatever the sensitivity.
    const flagged = !f.hedged && !f.toReader && isFlagType && score >= bar(!!plainStatement, threshold, f.similarity || 0);
    // No rule spoke, for or against, and the trained second reader is sure: shown as its opinion, under its own name.
    const level = OPINION_LEVELS[settings.sensitivity] ?? OPINION_LEVELS.balanced;
    if (!flagged && opinionCounts(f, level) && scopedScore(1, newScope, f.existing?.scopeKey, settings) > 0) {
      return { ...f, relation: 'POSSIBLE', score: OPINION_SCORE, flagged: true, reason: 'The two sentences read as contradicting each other, although no fixed rule covers it.' };
    }
    return { ...f, score: Math.round(score * 100) / 100, flagged };
  });
}

/** Below the 0.55 line of "probably a real conflict": an opinion is always presented as "worth a quick look". */
const OPINION_SCORE = 0.5;
/** Ask the second reader about the pairs the rules left open. Without it, or when it fails, the rules carry on alone. */
const askSecondReader = (statements, index, semantic, settings, { background }) => (!readerMaySpeak(settings, { background }) || !semantic ? Promise.resolve(null)
  : secondOpinions(openPairs(statements, index, { semantic })).catch((e) => { console.warn('second reader skipped', String(e?.message || e).slice(0, 120)); return null; }));

/** Check statements against active decisions outside this container. */
export async function checkStatements(statements, { excludeContainerKey = '', scopeKey = null, background = false } = {}) {
  if (!statements.length) return [];
  const queryTerms = statements.flatMap((s) => LedgerIndex.docTerms(s));
  const candidates = await candidateDecisions(queryTerms, { excludeContainerKey });
  // Decisions that mean the same thing in different words share no keywords, so keyword retrieval misses them.
  // When the semantic model is available they join the candidates; if not, this is plain keyword retrieval.
  // When the second reader may speak, it is also shown decisions a little further away; the rules ignore those (see judgeAll).
  const settings = await getSettings();
  const wider = readerMaySpeak(settings, { background }) ? { k: 6, minSim: READER_MIN_SIM } : {};
  const semantic = await semanticCandidates(statements.map((s) => s.statement), wider).catch((e) => { console.warn('semantic search skipped', String(e?.message || e).slice(0, 120)); return null; });
  if (semantic) {
    const have = new Set(candidates.map((c) => c.id));
    const extra = [...new Set([...semantic.values()].flatMap((m) => [...m.keys()]))].filter((id) => !have.has(id));
    if (extra.length) candidates.push(...(await decisionsByIds(extra)).filter((d) => d.containerKey !== excludeContainerKey));
  }
  const index = new LedgerIndex();
  for (const c of candidates) index.add(c.id, c);
  // Threshold 0 here: every relation is returned, then the admin policy decides what is flagged.
  const opinions = await askSecondReader(statements, index, semantic, settings, { background });
  const raw = findConflicts(statements, index, { limit: 25, threshold: 0, semantic, opinions });
  const bySource = new Map(statements.map((s) => [s.statement, s.source]));
  return withoutMisreadings(applyPolicy(raw.map((f) => ({ ...f, newSource: bySource.get(f.newStatement) })), scopeKey, settings));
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
    // Statements elsewhere that say the same kind of thing in other words (needs the semantic model).
    const sims = new Map();
    const similar = await similarStatements(d.statement, { excludeContainerKey }).catch(() => []);
    const seenSt = new Set(candidates.map((c) => `${c.containerKey}|${c.statement}`));
    for (const { statement: st, sim } of similar) {
      if (!seenSt.has(`${st.containerKey}|${st.statement}`)) { candidates.push(st); seenSt.add(`${st.containerKey}|${st.statement}`); }
      sims.set(`${st.containerKey}|${st.statement}`, sim);
    }
    const findings = [];
    const near = new Map(candidates.map((st) => [st.statement, sims.get(`${st.containerKey}|${st.statement}`)]).filter(([, sim]) => sim).map(([s, sim]) => [s, new Map([[d.id, sim]])]));
    const opinions = await askSecondReader(candidates.filter((st) => near.has(st.statement)), index, near, settings, { background: true });
    for (const st of candidates) {
      const sim = sims.get(`${st.containerKey}|${st.statement}`);
      const semantic = sim ? new Map([[st.statement, new Map([[d.id, sim]])]]) : null;
      const raw = findConflicts([st], index, { limit: 1, threshold: 0, semantic, opinions }).map((f) => ({ ...f, newSource: st.source }));
      for (const f of await withoutMisreadings(applyPolicy(raw, st.scopeKey, settings))) {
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
 * @param {{product:'confluence'|'jira', id:string, force?:boolean, live?:boolean}} job  live: somebody has just written this
 * @returns {Promise<object>} summary for logs and the UI
 */
export async function indexContainer({ product, id, force = false, live = false }) {
  const src = product === 'confluence' ? await fetchConfluencePage(id) : await fetchJiraIssue(id);
  const key = product === 'jira' ? `jira:issue:${id}` : `confluence:page:${id}`;
  // Gone or no longer current (trashed, archived, draft): its decisions are no longer live.
  if (!src) {
    await retractContainer(key, 'deleted');
    await invalidateDecisionVectors();
    await refreshGateStatus([key]);
    return { retracted: 'not-found', containerKey: key };
  }
  if (src.status && src.status !== 'current') {
    await retractContainer(src.containerKey, src.status);
    await invalidateDecisionVectors();
    return { retracted: `status-${src.status}`, containerKey: src.containerKey };
  }

  const settings = await getSettings();
  if (isExcluded(src.scopeKey, settings)) {
    await retractContainer(src.containerKey, 'excluded');
    await invalidateDecisionVectors();
    return { skipped: 'excluded-scope', containerKey: src.containerKey };
  }
  // Our own comment on a ticket is not something the team said.
  if (product === 'jira' && src.comments?.length) {
    const mine = (await readNotice(src.issueKey))?.commentId;
    if (mine) src.comments = src.comments.filter((c) => c.id !== mine);
  }
  const tell = () => headsUp(src).catch((e) => console.warn('comment skipped', String(e?.message || e).slice(0, 120)));
  const { decisions, statements, hashInput } = analyse(src);
  const contentHash = fingerprint(hashInput, settings);
  const prev = await getSource(src.containerKey);
  if (!force && prev && prev.content_hash === contentHash) {
    if (isNews(src, { live, unchanged: true })) await tell();
    return { skipped: 'unchanged', containerKey: src.containerKey };
  }

  const knewAlready = live && product === 'jira' ? await openFindingCount(src.containerKey) : 0;
  const reconciled = await reconcileContainerDecisions(src, decisions);
  if (reconciled.inserted || reconciled.retracted || reconciled.hashed) {
    // Give new (or newly hashed) decisions their vectors if the model is available, and tell every warm function to reload.
    if (reconciled.inserted || reconciled.hashed) await ensureVectors(decisions.map((d) => d.statement)).catch(() => null);
    await invalidateDecisionVectors();
  }
  // Do not touch the findings table when there were no findings before and none now.
  const checkable = selectForCheck(statements);
  const findings = checkable.length
    ? (await checkStatements(checkable, { excludeContainerKey: src.containerKey, scopeKey: src.scopeKey, background: true })).filter((f) => f.flagged)
    : [];
  // Old findings must be re-judged even when this check found nothing. The page's own finding count does not include
  // findings that a NEW decision raised against it (reverse check), so look at what is actually stored.
  if (findings.length || (prev && Number(prev.finding_count) > 0) || (await hasOpenFindings(src.containerKey))) {
    await replaceContainerFindings(src, findings);
  }
  await replaceContainerStatements(src, checkable);

  // New decisions: flag existing content elsewhere that already contradicts them.
  const fresh = reconciled.decisions.filter((d) => d.id && reconciled.insertedIds?.includes(d.id));
  const touched = fresh.length ? await reverseCheck(fresh, { excludeContainerKey: src.containerKey }) : [];
  await refreshGateStatus([src.containerKey, ...touched]);
  // Only for a person who is working on this ticket right now, and only when the conflict is new.
  if (isNews(src, { live, knewAlready: knewAlready > 0 })) await tell();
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
