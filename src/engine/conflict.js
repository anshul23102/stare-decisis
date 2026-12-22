// Contradiction detection between a new statement and the decision ledger.
//
// Pipeline (all deterministic, explainable):
//   1. Candidate retrieval: BM25 over ledger decisions' subject terms + options.
//   2. Pairwise judgment: classify the relation between the new decision and
//      each candidate as CONFLICT / REVERSAL / DUPLICATE / RELATED / NONE.
//   3. Score = retrieval relevance x relation strength x confidences; flag only
//      above a threshold, always returning the quoted evidence for both sides.

import { terms, stem, jaccard, FAMILIES, KNOWN_OPTIONS, quantitiesDiffer, spelled } from './text.js';
import { stanceOf, valueClash, complementaryRanges, geographiesIn, weekdaysIn, oppositeKinds } from './stance.js';
import { compatibleOptions } from './concepts.js';
import { inForce } from './facets.js';
import { coverage, breaksProhibition, goesAroundRoute, usesRuledOut, releasesOnBlockedDay, amountsClash, boundOf, sameSubject, otherGroup, otherMeasure, otherObject, otherTeam, otherThing, otherActor, respectsLimit, WEIGHED, changesRole, dropsCondition, revokesPermission, dropsObligation, deniesRule, otherApprover, outsideDays, tooOften, liftsLimit, belowTheLine } from './commitments.js';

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
  'september', 'october', 'november', 'december', 'year', 'quarter', 'month', 'week', 'day', 'days', 'hour', 'minute', 'second', 'revers', 'final',
  'call', 'confirm', 'mandat', 'select', 'chose', 'pick', 'org', 'everyone', 'employee', 'policy', 'goes', 'go', 'back',
  'after', 'now', 'raised', 'rais', 'lower', 'chang', 'moved', 'mov', 'switch', 'review', 'infra', 'sync', 'standup', 'meet',
  'start', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'next', 'company', 'wide', 'company-wide']);
export const GENERIC_STEMS = new Set(['retai', 'reten', 'kept', 'keep', 'limit', 'maxim', 'minim', 'cappe']);
export function subjectOf(d) {
  // Only named options (Postgres, Okta) are removed from the subject; generic option text stays.
  const optWords = new Set([...(d.chosen || []), ...(d.rejected || [])].flatMap((o) => o.split(' ')).filter((w) => KNOWN_OPTIONS.has(w)));
  // Truncation stemming (first 5 chars) so retained/retention, frozen/freeze match.
  return [...new Set((d.subjectTerms || terms(d.statement)).filter((t) => !optWords.has(t) && !PROCESS_WORDS.has(t) && !/^\d/.test(t) && !/^[a-z]+-(?:day|week|month|year|hour|minute)s?$/.test(t)).map((t) => t.slice(0, 5)))];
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
      ...(d.rejected || []).flatMap((o) => o.split(' ')), ...(d.facets?.requires || [])];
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

// ---------- meaning-based evidence (optional)
// When the app has sentence embeddings it passes the similarity of each candidate pair as `sim` (0..1), computed on
// the statements with product names masked out (see semantic/mask.js), so it measures topic, not brand. Statements
// about the same thing but worded differently share no words, so word overlap says 0. Measured on real model output,
// conflicting restatements score a median 0.48 and look-alike distractors at most 0.42, so 0.44 is the line.
export const SEMANTIC_MIN_SIM = 0.44;
/** The second reader reads both sentences, so it may be shown pairs that are further apart than the rules may rely on. */
export const READER_MIN_SIM = 0.4;
export const SEMANTIC_STRONG_SIM = 0.65; // needed when a number clash rests on meaning alone
export function semanticOverlap(sim) {
  return sim >= SEMANTIC_MIN_SIM ? Math.min(0.6, 0.2 + (sim - SEMANTIC_MIN_SIM) * 1.2) : 0;
}
const semanticRelevance = (sim) => (sim >= SEMANTIC_MIN_SIM ? Math.min(1, 0.4 + (sim - SEMANTIC_MIN_SIM) * 1.2) : 0);

// Two sentences about a quarterly report share a rhythm, not a choice.
const CADENCE = new Set(['weekly', 'fortnightly', 'monthly', 'daily', 'quarterly']);

const DAY = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
/** The clashing values as a person would write them: "Tuesday and Thursday", "eu-central-1". */
const named = (kind, xs) => xs.map((x) => (kind === 'days' ? DAY[x] || x : x)).join(', ').replace(/, ([^,]+)$/, ' and $1');

/** An amount as a person would write it: "14 days", "20%", "3 weeks". */
const say = (q) => (q.unit === '%' ? `${q.value}%` : q.unit === 'gb' ? `${q.value} GB` : q.unit === 'money' ? `an amount of ${q.value}` : `${q.value} ${q.unit}${Number(q.value) === 1 || q.unit.endsWith('s') ? '' : 's'}`);

// ---------- pairwise relation ----------
/**
 * Classify how a new decision relates to an existing ledger decision.
 * @returns {{relation:string, strength:number, reason:string, overlap:number}}
 */
function relateCore(nu, old, sim = 0) {
  const lexical = jaccard(subjectOf(nu), subjectOf(old));
  const overlap = Math.max(lexical, semanticOverlap(sim));
  const oChosen = old.chosen || [], oRej = old.rejected || [];
  const nChosen = nu.chosen || [], nRej = nu.rejected || [];

  // Reversals in a clearly different scope (Starter vs Enterprise plan) are weaker.
  let rs = overlap >= 0.12 ? 1 : 0.7;
  // An option made of ordinary words ("pep change") is not a technology. It can only reverse a decision when the two statements
  // are plainly about the same subject; named options (MongoDB, Okta) are not affected.
  const isNamed = (o) => String(o).split(' ').some((w) => KNOWN_OPTIONS.has(w));
  const weakOption = (hit) => hit && !isNamed(hit[0]) && overlap < 0.2;
  // New picks what the old decision explicitly ruled out.
  let hit = anySame(nChosen, oRej);
  if (hit) return { relation: 'REVERSAL', strength: weakOption(hit) ? 0.3 : rs, overlap, ...(isNamed(hit[0]) && overlap >= 0.12 ? { floor: 0.6 } : {}),
    reason: `Chooses "${hit[0]}", which an earlier decision ruled out.` };

  // Everyday wording that breaks a rule (see commitments.js).
  if (nu.statement && old.statement) {
    const ruledOut = usesRuledOut(old.statement, nu.statement);
    if (ruledOut && (overlap >= 0.05 || sim >= SEMANTIC_MIN_SIM || !/\bfor\b/i.test(old.statement))) return { relation: 'REVERSAL', strength: 0.95, floor: 0.6, overlap, reason: ruledOut.reason };
    const broken = breaksProhibition(old.statement, nu.statement) || goesAroundRoute(old.statement, nu.statement, sim)
      || changesRole(old.statement, nu.statement) || dropsCondition(old.statement, nu.statement) || revokesPermission(old.statement, nu.statement)
      || dropsObligation(old.statement, nu.statement) || deniesRule(old.statement, nu.statement) || otherApprover(old.statement, nu.statement)
      || liftsLimit(old.statement, nu.statement)
      || (sameSubject(old.statement, nu.statement) && (lexical >= 0.2 || sim >= 0.5) && (outsideDays(old.statement, nu.statement) || tooOften(old.statement, nu.statement)));
    if (broken) return { relation: 'CONFLICT', strength: 0.95, floor: 0.7, bypassOnlyFor: true, overlap, wording: broken.wording, reason: broken.reason };
    const blocked = new Set([...weekdaysIn(old.statement)].filter((d) => weekdaysIn(nu.statement).has(d)));
    if (releasesOnBlockedDay(old.statement, nu.statement, blocked)) return { relation: 'CONFLICT', strength: 0.95, floor: 0.7, overlap, reason: 'Releases on a day when an earlier decision allows no releases.' };
  }

  // New rules out what the old decision chose.
  hit = anySame(nRej, oChosen);
  if (hit) return { relation: 'REVERSAL', strength: weakOption(hit) ? 0.3 : rs, overlap,
    reason: `Rules out "${hit[0]}", which an earlier decision chose.` };

  // Opposite polarity on the same option ("we will use X" vs "we will not use X").
  if (nu.polarity !== old.polarity) {
    hit = anySame([...nChosen, ...nRej], [...oChosen, ...oRej]);
    // "No deploys on Fridays" and "Deploys are not allowed on Fridays" say the same thing in two grammatical shapes.
    const sameStance = hit && !isNamed(hit[0]) && nu.statement && old.statement && stanceOf(nu.statement) && stanceOf(nu.statement) === stanceOf(old.statement);
    if (hit && !sameStance) return { relation: 'REVERSAL', strength: 0.95 * rs, overlap,
      reason: `Opposite stance on "${hit[0]}".` };
  }

  // Same family, different choice, same subject ("Postgres for billing" vs "Mongo for billing").
  for (const a of nChosen) {
    for (const b of oChosen) {
      const fa = familyOf(a), fb = familyOf(b);
      if (fa !== undefined && fa === fb && !sameOption(a, b) && !WEIGHED.test(nu.statement || '')) {
        // Different subjects (billing vs analytics) can legitimately differ.
        const strength = overlap >= 0.2 ? 0.9 : overlap >= 0.1 ? 0.6 : 0.3;
        return { relation: 'CONFLICT', strength, overlap,
          reason: `Picks "${a}" where an earlier decision picked "${b}" for a similar scope.` };
      }
    }
  }

  // Same subject, same unit, different number ("trials capped at 14 days" vs "extended to 30 days").
  // A number clash is a strong claim, so shared words (or very strong similarity) must back it: card-dispute limits of
  // 120 days and enterprise trials of 14 days are both "time limits in days" to an embedding, and are not the same thing.
  // The shared words must include a real topic word, not only a generic verb ("kept", "retained"): logs and backups are
  // both "kept for N days" and are still different things.
  const topicOf = (d) => subjectOf(d).filter((t) => !GENERIC_STEMS.has(t));
  const nuTopic = topicOf(nu), oldTopic = topicOf(old);
  const sharesTopic = !nuTopic.length || !oldTopic.length || nuTopic.some((t) => oldTopic.includes(t));
  const sharedWords = nuTopic.filter((t) => oldTopic.includes(t)).length;
  // One shared word and only a faint likeness in meaning ("Enterprise trials", "the trial of the new printer") is a coincidence.
  const coincidence = sharedWords === 1 && lexical < 0.34 && sim > 0 && sim < 0.55;
  const aboutSame = !nu.statement || !old.statement || sameSubject(old.statement, nu.statement, sim);
  if (sharesTopic && !coincidence && aboutSame && (lexical >= 0.2 || sim >= SEMANTIC_STRONG_SIM || (sharedWords >= 2 && sim >= 0.5) || (sharedWords >= 1 && sim >= 0.58))) {
    const under = belowTheLine(old.statement, old.quantities, nu.statement, nu.quantities);
    if (under) return { relation: 'RELATED', settled: true, strength: 0.2, overlap, reason: `${say(under[1])} is below the ${say(under[0])} line in the earlier decision, so it does not apply.` };
    let depends = null;
    for (const q of nu.quantities || []) {
      const o = (old.quantities || []).find((x) => quantitiesDiffer(q, x) === true);
      // "Capped at 14 days" is respected by 7 and broken by 30; "above 20% needs approval" says nothing about 10%.
      if (o?.days !== undefined && otherMeasure(old.statement, nu.statement)) continue; // left to the second reader
      const verdict = o ? amountsClash(old.statement || '', o, nu.statement || '', q, { first: o === old.quantities[0] }) : null;
      if (verdict === 'FITS') return { relation: 'RELATED', settled: true, strength: 0.2, overlap, reason: `${say(q)} respects the earlier decision (${say(o)}).` };
      if (verdict === 'DEPENDS') { depends = { relation: 'RELATED', settled: true, strength: 0.3, overlap, reason: `${say(q)} is past the ${say(o)} line in an earlier decision, so its condition applies.` }; continue; }
      // "May work abroad up to 20 days" is a firm limit even though the permission itself is soft.
      if (o) return { relation: 'CONFLICT', strength: 0.8, overlap, wording: true, firm: !!boundOf(old.statement || ''),
        reason: `Sets ${say(q)} where an earlier decision set ${say(o)}.` };
    }
    if (depends) return depends;
  }

  // Stance layer: a permission flip or a clash of weekdays, regions or licences, on a clearly shared subject.
  if (nu.statement && old.statement) {
    const sharedTopic = nuTopic.filter((t) => oldTopic.includes(t));
    // The option itself ("office") is removed from the subject, so a shared option counts as shared ground; so does a shared
    // restriction noun ("freeze" in "frozen ..." and "lifting the freeze").
    if (anySame(nChosen, oChosen)) sharedTopic.push('(same option)', '(same option)');
    // Weekday names are scheduling words in the subject, but in a rule about Fridays the shared day is the point.
    { const dn = weekdaysIn(nu.statement), dold = weekdaysIn(old.statement); if ([...dn].some((d) => dold.has(d))) sharedTopic.push('(same day)'); }
    if (/\b(?:freez|froz|moratorium|ban\b|lockdown)/.test(nu.statement.toLowerCase()) && /\b(?:freez|froz|moratorium|ban\b|lockdown)/.test(old.statement.toLowerCase())) sharedTopic.push('(same restriction)');
    // The meaning model alone cannot make two statements share a subject here ("remote work on Fridays" and "planning on Mondays" are
    // both "about days"): at least one real shared word, plus similarity if there is only one.
    const clearlyShared = sharedTopic.length >= 2 || (sharedTopic.length >= 1 && (lexical >= 0.3 || sim >= SEMANTIC_MIN_SIM + 0.06));
    // Different jurisdictions ("UK customers" and "EU customers") are different scopes, like plans and audiences.
    const geoA = geographiesIn(old.statement), geoB = geographiesIn(nu.statement);
    const otherJurisdiction = geoA.size && geoB.size && [...geoA].every((g) => !geoB.has(g));
    if (clearlyShared && !otherJurisdiction) {
      // Values only clash between two positive claims: "deploy on Tuesdays" does not contradict "do not deploy on Fridays".
      const alike = nu.polarity === old.polarity || (stanceOf(nu.statement) && stanceOf(nu.statement) === stanceOf(old.statement));
      const clash = alike && aboutSame && !otherActor(old.statement, nu.statement, sim) ? valueClash(nu.statement, old.statement) : null;
      if (clash) {
        return { relation: 'CONFLICT', strength: 0.95, floor: 0.7, bypassOnlyFor: true, overlap, reason: `Says ${named(clash.kind, clash.a)} where an earlier decision says ${named(clash.kind, clash.b)}.` };
      }
      const before = stanceOf(old.statement), now = stanceOf(nu.statement);
      // A permission on some days does not contradict a restriction on other days ("allowed on Tuesdays" versus "no deploys on Fridays").
      const dOld = weekdaysIn(old.statement), dNew = weekdaysIn(nu.statement);
      const otherDays = dOld.size && dNew.size && [...dOld].every((d) => !dNew.has(d));
      // Ordinary prose is full of "can" and "only", so outside a decision it must share a good part of the earlier decision's words.
      const sameThing = nu.source !== 'statement' || coverage(old.statement, nu.statement) >= (nu.unprompted ? 0.51 : 0.3);
      if (before && now && before !== now && sameThing && !otherDays && !otherObject(old.statement, nu.statement) && !complementaryRanges(old.statement, nu.statement)) {
        // An exclusive rule ("only for internal staff", "stored only in eu-central-1") is broken by anyone else being let in, so the
        // scope guards in relate() must not clear it.
        const exclusive = before === 'RESTRICT' && /\bonly\s+(?:for|to|by|available|enabled|allowed|open)\b/i.test(old.statement);
        return { relation: 'CONFLICT', strength: 0.95, floor: 0.7, bypassOnlyFor: exclusive, bypassAudience: exclusive, overlap, wording: true,
          reason: before === 'RESTRICT' ? 'Loosens a rule that an earlier decision set (it permits what that decision restricted).' : 'Restricts something that an earlier decision allowed.' };
      }
    }
  }

  // Same choice, same stance: a re-decision / duplicate (useful to link, not flag).
  hit = anySame(nChosen, oChosen) || anySame(nRej, oRej);
  if (hit && nu.polarity === old.polarity) {
    return { relation: 'DUPLICATE', settled: hit.some((o) => KNOWN_OPTIONS.has(o) && !CADENCE.has(o)), strength: 0.5, overlap, reason: `Restates the decision on "${hit[0]}".` };
  }

  if (overlap >= 0.25) return { relation: 'RELATED', strength: 0.3, overlap, reason: 'Covers the same topic.' };
  return { relation: 'NONE', strength: 0, overlap, reason: '' };
}


// ---------- qualifiers: exceptions, scope limits, how binding a decision is, and what it depends on
const MODALITY_WEIGHT = { MUST: 1, WILL: 1, SHOULD: 0.8, MAY: 0.6 };
const heads = (xs) => (xs || []).map((o) => String(o).split(' ')[0]);

/**
 * Classify how a new decision relates to an existing ledger decision, taking the qualifiers into account.
 * @returns {{relation:string, strength:number, reason:string, overlap:number}}
 */
export const TIER_TERMS = new Set(['free', 'basic', 'starter', 'premium', 'pro', 'enterprise', 'business', 'trial', 'paid', 'gold', 'silver', 'platinum']);
// Scope words come in separate kinds, and each kind is compared on its own: "payments SDK" and "payments API" share a subsystem but are
// different kinds of artifact; "billing service" and "analytics warehouse" are different subsystems.
export const PEOPLE_TERMS = new Set(['employee', 'contractor', 'partner', 'vendor', 'customer', 'intern', 'admin', 'student',
  'marketing', 'finance', 'sales', 'legal', 'engineering', 'analytics', 'internal', 'external']);
export const ENVIRONMENT_TERMS = new Set(['staging', 'production']);
export const ARTIFACT_TERMS = new Set(['mobile', 'web', 'desktop', 'api', 'sdk', 'library', 'documentation', 'docs', 'plugin', 'cli', 'website']);
export const SUBSYSTEM_TERMS = new Set(['billing', 'payments', 'reporting', 'warehouse', 'search', 'notifications', 'authentication', 'logging',
  'monitoring', 'checkout', 'inventory', 'catalog', 'messaging']);
export const AUDIENCE_TERMS = new Set([...PEOPLE_TERMS, ...ENVIRONMENT_TERMS, ...ARTIFACT_TERMS, ...SUBSYSTEM_TERMS]);

export function relate(nu, old, { sim = 0 } = {}) {
  const nuTerms = new Set([...(nu.subjectTerms || []), ...terms(nu.statement)]);
  const oldTerms = new Set([...(old.subjectTerms || []), ...terms(old.statement)]);
  const hit = (list, set) => (list || []).filter((t) => set.has(t));

  if (otherTeam(old.statement, nu.statement)) return { relation: 'RELATED', settled: true, strength: 0.2, overlap: 0, reason: 'The earlier decision was made for another team.' };

  // Dependencies: ruling out something an earlier decision depends on (or depending on something it ruled out).
  const base = relateCore(nu, old, sim);
  const rule = anySame(heads(nu.rejected), heads(old.facets?.requires));
  if (rule && nu.polarity !== undefined) {
    const strength = base.overlap >= 0.1 ? 0.85 : 0.6;
    return { relation: 'CONFLICT', strength, overlap: base.overlap, reason: `Rules out "${rule[0]}", which an earlier decision depends on ("${(old.statement || '').slice(0, 80)}").` };
  }
  const bad = anySame(heads(nu.facets?.requires), heads(old.rejected));
  if (bad) {
    return { relation: 'REVERSAL', strength: base.overlap >= 0.1 ? 0.85 : 0.6, overlap: base.overlap, reason: `Depends on "${bad[0]}", which an earlier decision ruled out.` };
  }
  if (base.relation !== 'CONFLICT' && base.relation !== 'REVERSAL') {
    // Settled by a rule, so the second reader is not asked: another thing, or well inside the limit.
    if (!base.settled && nu.statement && old.statement) {
      const fits = respectsLimit(old.statement, nu.statement);
      if (fits || otherGroup(old.statement, nu.statement) || (sim < 0.85 && (otherThing(old.statement, nu.statement) || otherActor(old.statement, nu.statement, sim)))) return { ...base, relation: base.relation === 'NONE' ? 'NONE' : 'RELATED', settled: true, strength: 0.2, reason: fits || 'These are about different things.' };
    }
    return base;
  }

  // An explicit exception says the decision does not cover this case.
  const carved = hit(old.facets?.exceptions, nuTerms);
  if (carved.length) return { relation: 'RELATED', settled: true, strength: 0.2, overlap: base.overlap, reason: `The earlier decision explicitly excludes this case (${carved.join(', ')}).` };
  const carvedBack = hit(nu.facets?.exceptions, oldTerms);
  if (carvedBack.length) return { relation: 'RELATED', settled: true, strength: 0.2, overlap: base.overlap, reason: `This excludes the case the earlier decision covers (${carvedBack.join(', ')}).` };

  const bypassAudience = !!base.bypassAudience, bypassOnlyFor = !!base.bypassOnlyFor || bypassAudience;
  // Different customer tiers or audiences ("Premium customers" versus "Free customers", employees versus partners) make
  // two rules about the same topic, not a clash. Only applies when both sides name one, so it stays cautious.
  for (const [kind, group] of bypassAudience ? [] : [['tier', TIER_TERMS], ['audience', PEOPLE_TERMS], ['environment', ENVIRONMENT_TERMS], ['artifact', ARTIFACT_TERMS], ['subsystem', SUBSYSTEM_TERMS]]) {
    // A group named only as an exception ("except for contractors") is who the rule leaves out, not who it is for.
    const left = new Set([...(old.facets?.exceptions || []), ...(nu.facets?.exceptions || [])]);
    // The text pipeline stems words ("marketing" becomes "market"), so compare stems, not the words in the list.
    // "free tier" is merged into one token ("free-tier") by the text pipeline, so look inside hyphenated tokens too.
    const has = (set, t) => set.has(stem(t)) || [...set].some((x) => x.includes('-') && x.split('-').includes(t));
    let a = [...group].filter((t) => has(oldTerms, t) && !left.has(stem(t)) && !left.has(t));
    let b = [...group].filter((t) => has(nuTerms, t) && !left.has(stem(t)) && !left.has(t));
    // "Enterprise trials" and "Starter trials" share the word "trial" but are about different plans.
    if (kind === 'tier' && a.some((t) => t !== 'trial') && b.some((t) => t !== 'trial')) { a = a.filter((t) => t !== 'trial'); b = b.filter((t) => t !== 'trial'); }
    if (a.length && b.length && !a.some((t) => has(nuTerms, t))) {
      return { relation: 'RELATED', settled: true, strength: 0.2, overlap: base.overlap, reason: `These cover different ${{ tier: 'plans', audience: 'audiences', environment: 'environments', artifact: 'kinds of thing', subsystem: 'subsystems' }[kind]} (${a.join(', ')} versus ${b.join(', ')}).` };
    }
  }

  // "The summer party" and "the winter party" are two parties, unless a named product or a plain "not" is what clashes.
  const kinds = !bypassOnlyFor && /^Sets /.test(base.reason) ? oppositeKinds(old.statement, nu.statement) : null;
  if (kinds) return { relation: 'RELATED', settled: true, strength: 0.2, overlap: base.overlap, reason: `These are about different things (${kinds[0]} versus ${kinds[1]}).` };

  // Numbered labels name different things: "P1 tickets" and "P2 tickets", "Line 3" and "Line 4", "Tier 1" and "Tier 2".
  if (!bypassAudience) {
    const labels = (text) => { const m = new Map(); for (const x of String(text).toLowerCase().matchAll(/\b(p|sev|severity|priority|tier|line|plant|level|phase|zone|site|store|unit|ward|floor|squad|stage)[ -]?(\d+)\b/g)) m.set(x[1], x[2]); return m; };
    const la = labels(old.statement), lb = labels(nu.statement);
    for (const [kind, num] of la) if (lb.has(kind) && lb.get(kind) !== num) {
      return { relation: 'RELATED', settled: true, strength: 0.2, overlap: base.overlap, reason: `These are about different ${kind.toUpperCase()}s (${kind} ${num} versus ${kind} ${lb.get(kind)}).` };
    }
  }

  // A decision limited to one scope does not bind another.
  let factor = 1;
  const limited = old.facets?.onlyFor;
  if (!bypassOnlyFor && limited?.length && !hit(limited, nuTerms).length) {
    return { relation: 'RELATED', settled: true, strength: 0.2, overlap: base.overlap, reason: `The earlier decision applies only to ${limited.join(' ')}, which this does not cover.` };
  }
  const limitedNew = nu.facets?.onlyFor;
  if (!bypassOnlyFor && limitedNew?.length && !hit(limitedNew, oldTerms).length) {
    return { relation: 'RELATED', settled: true, strength: 0.2, overlap: base.overlap, reason: `This applies only to ${limitedNew.join(' ')}, which the earlier decision does not cover.` };
  }

  if (base.floor) return { ...base, strength: Math.round(base.strength * 100) / 100 };
  // A preference is weaker to contradict than a requirement.
  factor *= base.firm ? 1 : MODALITY_WEIGHT[old.facets?.modality || 'WILL'] ?? 1;
  factor *= Math.sqrt(MODALITY_WEIGHT[nu.facets?.modality || 'WILL'] ?? 1);
  return { ...base, strength: Math.round(base.strength * factor * 100) / 100 };
}

const FLAG_RELATIONS = new Set(['REVERSAL', 'CONFLICT']);

/**
 * One thing that happened on a known date: "We gave Globex a 14-day trial in March". It tells what was done once, not what holds now.
 * Deliberately narrow. The verb must be a single act (gave, sold, signed), never a change that lasts: "We moved billing to MongoDB in
 * March" and "Trials were set to 14 days in March" still say how things are today.
 */
const ONE_ACT = /\b(?:gave|got|received|granted|offered|sold|paid|sent|bought|ran|hosted|won|signed)\b/i;
const PAST_DATE = /\b(?:in|on|during)\s+(?:(?:early|late|mid)[ -])?(?:january|february|march|april|may|june|july|august|september|october|november|december|(?:19|20)\d\d|q[1-4])\b|\blast\s+(?:week|month|quarter|year|spring|summer|autumn|fall|winter|january|february|march|april|may|june|july|august|september|october|november|december)\b|\byesterday\b|\b(?:days?|weeks?|months?|years?)\s+ago\b/i;
const STILL_HOLDS = /\b(?:will|shall|must|should|can|may(?!\s+(?:19|20)\d\d)|is|are|has|have|now|always|every|each|all|going\s+forward|from\s+now)\b/i;
export const isPastEvent = (text) => {
  const t = String(text || '');
  const date = PAST_DATE.exec(t);
  // "in May" must not read as the verb "may"
  return !!date && ONE_ACT.test(t) && !STILL_HOLDS.test(t.slice(0, date.index) + t.slice(date.index + date[0].length));
};

/**
 * The score a finding must reach to be flagged. Plain sentences (not phrased as decisions) need 0.62 so ordinary prose
 * does not raise warnings. When the sentence is also clearly about the same topic by meaning (masked similarity above
 * the measured line), that bar drops by up to 0.2 (about 0.08 to 0.14 at the similarities seen in practice), and never
 * below the admin's own threshold.
 */
export function bar(isPlainStatement, threshold, sim = 0) {
  if (!isPlainStatement) return threshold;
  return Math.max(threshold, 0.62 - 0.2 * semanticRelevance(sim));
}

/**
 * Find ledger decisions that the given new decisions conflict with.
 * @param {object[]} newDecisions output of extractDecisions
 * @param {LedgerIndex} index
 * @param {{threshold?:number, excludeIds?:Set, limit?:number}} opts
 * @returns {object[]} findings sorted by score desc
 */
export function findConflicts(newDecisions, index, { threshold = 0.45, excludeIds = new Set(), limit = 10, semantic = null, opinions = null, pastToo = false } = {}) {
  const findings = judgeAll(newDecisions, index, { threshold, excludeIds, semantic, opinions, pastToo });
  // Keep the best finding per ledger decision.
  const best = new Map();
  for (const f of findings) {
    const prev = best.get(f.decisionId);
    if (!prev || rank(f) > rank(prev)) best.set(f.decisionId, f);
  }
  return [...best.values()].sort((a, b) => (b.flagged - a.flagged) || (b.score - a.score)).slice(0, limit);
}

/** A pair the second reader is sure about outranks a weak or settled one, and never a firm finding of the rules. */
const rank = (f) => Math.max(f.score, f.opinion >= OPINION_MIN && !f.settled ? 0.5 : 0);

// ---------- the second reader (optional, see semantic/judge.js)
/** How sure the trained judge must be before its opinion is shown. Chosen on the development sets, see eval/RESULTS.md. */
export const OPINION_MIN = 0.94;
/** A suspicion: too weak to warn anyone, worth showing to a person who asked. */
export const SUSPICION_MIN = 0.6;
export const isSuspicion = (f) => !f.flagged && opinionCounts(f, SUSPICION_MIN);
/** How many decisions it reads per sentence, and per page: enough for the closest ones, bounded so a long page stays quick. */
export const OPEN_PER_STATEMENT = 4;
const OPEN_MAX = 200;

/** May the second reader's opinion on this finding be shown? Only where no rule fired and no rule cleared it. */
export const opinionCounts = (f, min = OPINION_MIN) => !f.settled && !f.hedged
  && ((f.opinion ?? 0) >= min || (!!f.toReader && FLAG_RELATIONS.has(f.relation) && (f.opinion ?? 0) >= 0.5)); // a rule fired and the model leans the same way

/** "Log in to your account", "Confirm the details and select Accept": a step in a guide, not a statement that could contradict a decision. */
const STEP = /^\s*(?:now\s+|then\s+|next,?\s+)?(?:log|sign)\s+(?:in|into|up|out)\b|^\s*(?:please\s+)?(?:click|tap|select|choose|enter|confirm|provide|open|press|type|scroll|download|copy|paste|visit|navigate|go\s+to|fill\s+(?:in|out))\b|^\s*(?:at|in|on)\s+the\s+[\w\s]{1,30}\b(?:step|screen|page|tab)\b|:\s*$/i;
export const isStep = (text) => STEP.test(String(text || ''));

/**
 * Pairs worth a second look: on the same topic by meaning, not flagged by a rule and not cleared by one.
 * @returns {{decision:string, statement:string, decisionId:string, sim:number}[]}
 */
export function openPairs(newDecisions, index, { threshold = 0.45, semantic = null, minSim = READER_MIN_SIM, perStatement = OPEN_PER_STATEMENT } = {}) {
  const out = [];
  for (const nu of newDecisions) {
    if (nu.hedged || isStep(nu.statement)) continue;
    out.push(...judgeAll([nu], index, { threshold, semantic, all: true }).filter((f) => !f.flagged && !f.settled && (f.similarity || 0) >= minSim)
      .sort((a, b) => b.similarity - a.similarity).slice(0, perStatement)
      .map((f) => ({ decision: f.existingStatement, statement: f.newStatement, decisionId: f.decisionId, sim: f.similarity })));
  }
  return out.sort((a, b) => b.sim - a.sim).slice(0, OPEN_MAX);
}

function judgeAll(newDecisions, index, { threshold = 0.45, excludeIds = new Set(), semantic = null, opinions = null, all = false, pastToo = false } = {}) {
  const findings = [];
  for (const nu of newDecisions) {
    const past = !pastToo && isPastEvent(nu.statement);
    const q = LedgerIndex.docTerms(nu);
    const cands = index.search(q, 25);
    const top = cands[0]?.score || 1;
    // Candidates found by meaning only (no shared words) join the keyword candidates.
    const sims = semantic?.get(nu.statement) || null; // Map decisionId -> similarity
    if (sims) {
      const have = new Set(cands.map((c) => c.id));
      for (const id of sims.keys()) if (!have.has(id) && index.docs.has(id)) cands.push({ id, score: 0, decision: index.docs.get(id).decision });
    }
    for (const c of cands) {
      if (excludeIds.has(c.id)) continue;
      const old = c.decision;
      if (old.status && old.status !== 'ACTIVE') continue;
      if (!inForce(old.facets)) continue; // expired: it no longer binds anyone
      const near = sims?.get(c.id) || 0;
      const sim = near >= SEMANTIC_MIN_SIM ? near : 0; // the rules only ever see what is clearly the same topic
      let rel = relate(nu, old, { sim });
      if (past && FLAG_RELATIONS.has(rel.relation)) rel = { relation: 'RELATED', settled: true, strength: 0.2, overlap: rel.overlap, reason: 'Reports something that already happened, so it is not a new rule.' };
      const relevance = Math.max(Math.min(1, c.score / top) * 0.5 + Math.min(1, rel.overlap * 2) * 0.5, semanticRelevance(sim));
      const score = rel.strength * (0.55 + 0.45 * Math.max(relevance, rel.floor || 0)) * Math.sqrt((nu.confidence ?? 0.7) * (old.confidence ?? 0.7));
      const opinion = opinions?.get(nu.statement)?.get(c.id);
      if (rel.relation === 'NONE' && opinion === undefined && !all) continue;
      findings.push({
        decisionId: c.id,
        relation: rel.relation,
        // Plain statements (not phrased as decisions) need stronger evidence to raise a flag.
        hedged: nu.hedged ? true : undefined,
        // A sentence that speaks to the reader ("You have 30 days …") may be a rule or a how-to, so no rule raises a firm warning on it.
        toReader: nu.toReader || undefined,
        flagged: !nu.hedged && !nu.toReader && FLAG_RELATIONS.has(rel.relation) && score >= bar(nu.source === 'statement', threshold, sim),
        score: Math.round(score * 100) / 100,
        reason: rel.reason.replace(/"([^"\s]+)"/g, (_, key) => { const name = spelled(key, nu.statement, old.statement); return /^[a-z]+ (?:database|store|warehouse|queue)$/.test(name) ? `a ${name}` : name; }),
        newStatement: nu.statement,
        existingStatement: old.statement,
        existing: old,
        similarity: near || undefined,
        settled: rel.settled ? true : undefined,
        // Rests on matching wording (an amount, a permission), not on a named tool or day: the second reader may veto it.
        wording: rel.wording || undefined,
        opinion,
      });
    }
  }
  return findings;
}


/**
 * Which of these decisions actually disagree with each other? Two decisions on the same topic are not a conflict by
 * themselves ("MongoDB for invoices" and "invoices are kept for 7 years" can both stand); a pair counts only when the
 * judge finds a reversal or a clash between them.
 * @param {object[]} decisions active decisions (with chosen / rejected / quantities / facets)
 * @returns {{a:string, b:string, reason:string, strength:number}[]}
 */
export function contestedPairs(decisions, { limit = 12, minStrength = 0.6 } = {}) {
  const items = decisions.slice(0, limit);
  const out = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const r = relate(items[i], items[j]);
      if ((r.relation === 'CONFLICT' || r.relation === 'REVERSAL') && r.strength >= minStrength) {
        out.push({ a: items[i].id, b: items[j].id, reason: r.reason, strength: r.strength });
      }
    }
  }
  return out;
}
