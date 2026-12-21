// Contradiction detection between a new statement and the decision ledger.
//
// Pipeline (all deterministic, explainable):
//   1. Candidate retrieval: BM25 over ledger decisions' subject terms + options.
//   2. Pairwise judgment: classify the relation between the new decision and
//      each candidate as CONFLICT / REVERSAL / DUPLICATE / RELATED / NONE.
//   3. Score = retrieval relevance x relation strength x confidences; flag only
//      above a threshold, always returning the quoted evidence for both sides.

import { terms, jaccard, FAMILIES, KNOWN_OPTIONS } from './text.js';
import { compatibleOptions } from './concepts.js';

// Mutually exclusive option families: choosing two different members of the
// same family for the same subject is a conflict even without explicit "not".
const FAMILY_OF = new Map();
FAMILIES.forEach((fam, i) => fam.forEach((m) => FAMILY_OF.set(m, i)));

function headToken(option) {
  return String(option || '').split(' ')[0];
}
function familyOf(option) {
  return FAMILY_OF.get(headToken(option));
}
function sameOption(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const A = a.split(' '), B = b.split(' ');
  if (A[0] === B[0]) return true; // same head term ("postgres", "postgres cluster")
  if (compatibleOptions(A[0], B[0])) return true; // one is a kind of the other ("mongo" is a "nosql")
  const [S, L] = A.length <= B.length ? [A, B] : [B, A];
  return S.every((x) => L.includes(x)); // shorter option fully contained ("free-tier" in "free-tier enterprise")
}
function anySame(xs, ys) {
  for (const x of xs) for (const y of ys) if (sameOption(x, y)) return [x, y];
  return null;
}

/** Terms describing what a decision is about, excluding its option words. */
// Words that say how a decision was made, not what it is about.
const PROCESS_WORDS = new Set(['approv', 'approve', 'sign', 'off', 'offer', 'capp', 'built', 'written', 'decid', 'agre',
  'committee', 'council', 'leadership', 'cfo', 'ceo', 'cto', 'start', 'end', 'up', 'within', 'permanent', 'additional',
  'through', 'q1', 'q2', 'q3', 'q4', 'h1', 'h2', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december', 'year', 'quarter', 'month', 'week', 'day', 'days', 'revers', 'final',
  'call', 'confirm', 'mandat', 'select', 'chose', 'pick', 'org', 'everyone', 'employee', 'policy', 'goes', 'go', 'back',
  'after', 'now', 'raised', 'rais', 'lower', 'chang', 'moved', 'mov', 'switch', 'review', 'infra', 'sync', 'standup', 'meet',
  'start', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'next', 'company', 'wide', 'company-wide']);
export function subjectOf(d) {
  // Only named options (Postgres, Okta) are removed from the subject; generic option text stays.
  const optWords = new Set([...(d.chosen || []), ...(d.rejected || [])].flatMap((o) => o.split(' ')).filter((w) => KNOWN_OPTIONS.has(w)));
  // Truncation stemming (first 5 chars) so retained/retention, frozen/freeze match.
  return [...new Set((d.subjectTerms || terms(d.statement)).filter((t) => !optWords.has(t) && !PROCESS_WORDS.has(t) && !/^\d/.test(t)).map((t) => t.slice(0, 5)))];
}

// ---------- BM25 index over the ledger ----------
export class LedgerIndex {
  constructor({ k1 = 1.2, b = 0.75 } = {}) {
    this.k1 = k1; this.b = b;
    this.docs = new Map(); // id -> {decision, tf: Map, len}
    this.df = new Map();
    this.totalLen = 0;
  }
  static docTerms(d) {
    return [...(d.subjectTerms || terms(d.statement)), ...(d.chosen || []).flatMap((o) => o.split(' ')),
      ...(d.rejected || []).flatMap((o) => o.split(' '))];
  }
  add(id, decision) {
    if (this.docs.has(id)) this.remove(id);
    const ts = LedgerIndex.docTerms(decision);
    const tf = new Map();
    for (const t of ts) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
    this.docs.set(id, { decision, tf, len: ts.length });
    this.totalLen += ts.length;
  }
  remove(id) {
    const doc = this.docs.get(id);
    if (!doc) return;
    for (const t of doc.tf.keys()) {
      const n = (this.df.get(t) || 1) - 1;
      if (n <= 0) this.df.delete(t); else this.df.set(t, n);
    }
    this.totalLen -= doc.len;
    this.docs.delete(id);
  }
  get size() { return this.docs.size; }
  search(queryTerms, limit = 20) {
    const N = this.docs.size;
    if (!N) return [];
    const avg = this.totalLen / N || 1;
    const q = [...new Set(queryTerms)];
    const scored = [];
    for (const [id, doc] of this.docs) {
      let s = 0;
      for (const t of q) {
        const f = doc.tf.get(t);
        if (!f) continue;
        const df = this.df.get(t) || 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += idf * (f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * doc.len) / avg));
      }
      if (s > 0) scored.push({ id, score: s, decision: doc.decision });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }
}

// ---------- pairwise relation ----------
/**
 * Classify how a new decision relates to an existing ledger decision.
 * @returns {{relation:string, strength:number, reason:string, overlap:number}}
 */
export function relate(nu, old) {
  const overlap = jaccard(subjectOf(nu), subjectOf(old));
  const oChosen = old.chosen || [], oRej = old.rejected || [];
  const nChosen = nu.chosen || [], nRej = nu.rejected || [];

  // Reversals in a clearly different scope (Starter vs Enterprise plan) are weaker.
  const rs = overlap >= 0.12 ? 1 : 0.7;
  // New picks what the old decision explicitly ruled out.
  let hit = anySame(nChosen, oRej);
  if (hit) return { relation: 'REVERSAL', strength: rs, overlap,
    reason: `Chooses "${hit[0]}", which an earlier decision ruled out.` };

  // New rules out what the old decision chose.
  hit = anySame(nRej, oChosen);
  if (hit) return { relation: 'REVERSAL', strength: rs, overlap,
    reason: `Rules out "${hit[0]}", which an earlier decision chose.` };

  // Opposite polarity on the same option ("we will use X" vs "we will not use X").
  if (nu.polarity !== old.polarity) {
    hit = anySame([...nChosen, ...nRej], [...oChosen, ...oRej]);
    if (hit) return { relation: 'REVERSAL', strength: 0.95 * rs, overlap,
      reason: `Opposite stance on "${hit[0]}".` };
  }

  // Same family, different choice, same subject ("Postgres for billing" vs "Mongo for billing").
  for (const a of nChosen) {
    for (const b of oChosen) {
      const fa = familyOf(a), fb = familyOf(b);
      if (fa !== undefined && fa === fb && !sameOption(a, b)) {
        // Different subjects (billing vs analytics) can legitimately differ.
        const strength = overlap >= 0.2 ? 0.9 : overlap >= 0.1 ? 0.6 : 0.3;
        return { relation: 'CONFLICT', strength, overlap,
          reason: `Picks "${a}" where an earlier decision picked "${b}" for a similar scope.` };
      }
    }
  }

  // Same subject, same unit, different number ("trials capped at 14 days" vs "extended to 30 days").
  if (overlap >= 0.2) {
    for (const q of nu.quantities || []) {
      const o = (old.quantities || []).find((x) => x.unit === q.unit && x.value !== q.value);
      if (o) return { relation: 'CONFLICT', strength: 0.8, overlap,
        reason: `Sets ${q.value} ${q.unit} where an earlier decision set ${o.value} ${o.unit}.` };
    }
  }

  // Same choice, same stance: a re-decision / duplicate (useful to link, not flag).
  hit = anySame(nChosen, oChosen) || anySame(nRej, oRej);
  if (hit && nu.polarity === old.polarity) {
    return { relation: 'DUPLICATE', strength: 0.5, overlap, reason: `Restates the decision on "${hit[0]}".` };
  }

  if (overlap >= 0.25) return { relation: 'RELATED', strength: 0.3, overlap, reason: 'Covers the same topic.' };
  return { relation: 'NONE', strength: 0, overlap, reason: '' };
}

const FLAG_RELATIONS = new Set(['REVERSAL', 'CONFLICT']);

/**
 * Find ledger decisions that the given new decisions conflict with.
 * @param {object[]} newDecisions output of extractDecisions
 * @param {LedgerIndex} index
 * @param {{threshold?:number, excludeIds?:Set, limit?:number}} opts
 * @returns {object[]} findings sorted by score desc
 */
export function findConflicts(newDecisions, index, { threshold = 0.45, excludeIds = new Set(), limit = 10 } = {}) {
  const findings = [];
  for (const nu of newDecisions) {
    const q = LedgerIndex.docTerms(nu);
    const cands = index.search(q, 25);
    const top = cands[0]?.score || 1;
    for (const c of cands) {
      if (excludeIds.has(c.id)) continue;
      const old = c.decision;
      if (old.status && old.status !== 'ACTIVE') continue;
      const rel = relate(nu, old);
      const relevance = Math.min(1, c.score / top) * 0.5 + Math.min(1, rel.overlap * 2) * 0.5;
      const score = rel.strength * (0.55 + 0.45 * relevance) * Math.sqrt((nu.confidence ?? 0.7) * (old.confidence ?? 0.7));
      if (rel.relation === 'NONE') continue;
      findings.push({
        decisionId: c.id,
        relation: rel.relation,
        // Plain statements (not phrased as decisions) need stronger evidence to raise a flag.
        flagged: FLAG_RELATIONS.has(rel.relation) && score >= (nu.source === 'statement' ? Math.max(threshold, 0.62) : threshold),
        score: Math.round(score * 100) / 100,
        reason: rel.reason,
        newStatement: nu.statement,
        existingStatement: old.statement,
        existing: old,
      });
    }
  }
  // Keep the best finding per ledger decision.
  const best = new Map();
  for (const f of findings) {
    const prev = best.get(f.decisionId);
    if (!prev || f.score > prev.score) best.set(f.decisionId, f);
  }
  return [...best.values()].sort((a, b) => (b.flagged - a.flagged) || (b.score - a.score)).slice(0, limit);
}
