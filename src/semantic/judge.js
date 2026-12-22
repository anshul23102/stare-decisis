// The second reader: a small model trained for this app to answer one question about a decision and a sentence.
// Does the sentence contradict the decision, agree with it, or talk about something else?
//
// It is bge-small-en fine-tuned as a cross-encoder on MultiNLI and then on business rules (see training/), so it reads both sentences
// together, which the embedding model cannot do. It runs inside the app like the embedding model: nothing is sent anywhere.
//
// Its place is deliberately limited. The rules are asked first. The model only sees pairs that are on the same topic and that the
// rules could not settle, and what it finds is labelled as its opinion: it never edits a page and never blocks a transition.

import { modelLoader } from './embedder.js';

const getJudge = modelLoader('judge_quantized.onnx', 'only the rules will judge');
const MAX_PAIR_TOKENS = 96; // what it was trained with
const cache = new Map(); // answers for pairs already read by this warm function
const CACHE_MAX = 5000;

/**
 * @param {{decision:string, statement:string}[]} pairs
 * @returns {Promise<(number|null)[]|null>} probability that each statement contradicts its decision; null when the model is unavailable,
 *   and null entries for pairs that did not fit in the time budget
 */
export async function judgePairs(pairs, { budgetMs = 5000 } = {}) {
  if (!pairs.length) return [];
  const model = await getJudge();
  if (!model) return null;
  const started = Date.now(), out = [];
  for (const { decision, statement } of pairs) {
    const key = `${decision}\n${statement}`;
    if (cache.has(key)) { out.push(cache.get(key)); continue; }
    if (Date.now() - started > budgetMs) { out.push(null); continue; }
    try {
      const { ids, mask, types } = model.tok.encodePair(decision, statement, MAX_PAIR_TOKENS);
      const t = (v) => new model.ort.Tensor('int64', BigInt64Array.from(v, BigInt), [1, ids.length]);
      const r = await model.session.run({ input_ids: t(ids), attention_mask: t(mask), token_type_ids: t(types) });
      const p = Math.round(r.probs.data[2] * 1000) / 1000;
      if (cache.size >= CACHE_MAX) cache.clear();
      cache.set(key, p);
      out.push(p);
    } catch (e) { console.warn('second reader failed', String(e?.message || e).slice(0, 120)); out.push(null); }
  }
  return out;
}

/** Ask about the pairs the rules left open. @returns {Promise<Map<string, Map<string, number>>|null>} statement -> (decisionId -> probability) */
export async function secondOpinions(open, opts) {
  const ps = await judgePairs(open, opts);
  if (!ps) return null;
  const out = new Map();
  open.forEach((o, i) => { if (ps[i] === null) return; if (!out.has(o.statement)) out.set(o.statement, new Map()); out.get(o.statement).set(o.decisionId, ps[i]); });
  return out;
}

/** The counterfactual question: which sentences agreed with the old decision and contradict the new one? */
export const FOLLOWS_NEW_MIN = 0.9, FOLLOWS_OLD_MAX = 0.3;
// Best candidates first, and only the closest: in eval/change-unseen.json every sentence it finds is the nearest one, and a person is waiting.
const FOLLOWS_MAX = 12;
/** @returns {Promise<number[]>} indexes into `statements` (best candidates first, a bounded number is read) */
export async function followsOldOnly(statements, oldText, newText, { budgetMs = 5000, newMin = FOLLOWS_NEW_MIN, oldMax = FOLLOWS_OLD_MAX } = {}) {
  const some = statements.slice(0, FOLLOWS_MAX), half = budgetMs / 2;
  const now = await judgePairs(some.map((statement) => ({ decision: newText, statement })), { budgetMs: half });
  if (!now) return [];
  const hit = some.map((_, i) => i).filter((i) => (now[i] ?? 0) >= newMin);
  const before = await judgePairs(hit.map((i) => ({ decision: oldText, statement: some[i] })), { budgetMs: half });
  return hit.filter((_, k) => before && before[k] !== null && before[k] <= oldMax);
}

/** Below this the model is certain that two sentences do not contradict each other. Real conflicts of this kind scored 0.037 and up. */
export const CERTAINLY_FINE = 0.03;
/**
 * The rules see that "The library lends films for one week" and "The library lends laptops for three days" differ in the number, not that
 * they are about different things. So a warning that rests on matching wording needs the second reader not to rule it out. Named tools,
 * days and regions are left to the rules, which know that one choice excludes the other. Without the model nothing changes.
 */
export async function withoutMisreadings(findings, judge = judgePairs) {
  const ask = findings.filter((f) => f.flagged && f.wording);
  if (!ask.length) return findings;
  const ps = await Promise.resolve(judge(ask.map((f) => ({ decision: f.existingStatement, statement: f.newStatement })))).catch(() => null);
  if (!ps) return findings;
  const fine = new Set(ask.filter((_, i) => ps[i] !== null && ps[i] < CERTAINLY_FINE));
  return findings.map((f) => (fine.has(f) ? { ...f, flagged: false, relation: 'RELATED', settled: true, reason: 'Similar wording, but about something else.' } : f));
}
