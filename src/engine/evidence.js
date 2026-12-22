// "Why was this flagged?" Re-reads both sentences with the same engine and lists, in plain language, what each layer saw.
//
// Pure and deterministic: nothing is stored for this, so it always matches the current rules. It never claims more than the
// engine computed, and it shows the checks that could have cleared the finding, not only the ones that fired.

import { extractFromSentence } from './extract.js';
import { relate, subjectOf, GENERIC_STEMS, TIER_TERMS, AUDIENCE_TERMS } from './conflict.js';
import { inForce } from './facets.js';
import { terms, stem, jaccard, KNOWN_OPTIONS } from './text.js';
import { confidenceBand } from './explain.js';

const list = (xs) => (xs || []).filter(Boolean).join(', ');
const MODALITY = { MUST: 'a requirement ("must")', WILL: 'a plain statement ("will")', SHOULD: 'a preference ("should")', MAY: 'optional ("may")' };

// Only named options (MongoDB, Okta, "document-db") are shown as picks: the engine's other "options" are internal matching phrases
// ("enterprise trial extend") that read as nonsense to a person.
const isNamed = (o) => String(o).split(' ').some((w) => KNOWN_OPTIONS.has(w));
const plural = (n, unit) => (n === 1 || unit === '%' ? unit : unit === 'money' ? unit : `${unit}s`);
function describe(d) {
  const bits = [];
  const picks = (d.chosen || []).filter(isNamed), rules = (d.rejected || []).filter(isNamed);
  if (picks.length) bits.push(`picks ${list(picks)}`);
  if (rules.length) bits.push(`rules out ${list(rules)}`);
  for (const q of d.quantities || []) bits.push(q.unit === 'money' ? `sets an amount of ${q.value}` : q.unit === '%' ? `sets ${q.value}%` : `sets ${q.value} ${plural(q.value, q.unit)}`);
  if (!bits.length) bits.push('names no technology or number (judged on its topic and wording)');
  const m = d.facets?.modality;
  return `${bits.join('; ')}. Wording: ${MODALITY[m || 'WILL']}.`;
}

/**
 * @param {{statement:string, relation?:string, score?:number}} finding the stored finding
 * @param {object} decision the decision row (as returned by repo.getDecision)
 * @param {{sim?:number|null}} [opts] similarity from the meaning layer, when it could be computed
 * @returns {{headline:string, steps:{title:string, detail:string}[], checks:{name:string, result:string, cleared:boolean}[], confidence:string}}
 */
export function buildEvidence(finding, decision, { sim = null, opinion = null } = {}) {
  const nu = extractFromSentence(finding.statement, { native: true }) || { statement: finding.statement, chosen: [], rejected: [], polarity: 1, subjectTerms: terms(finding.statement), quantities: [], facets: {} };
  const old = decision;
  const rel = relate(nu, old, { sim: sim || 0 });

  const nuTopic = subjectOf(nu).filter((t) => !GENERIC_STEMS.has(t));
  const oldTopic = subjectOf(old).filter((t) => !GENERIC_STEMS.has(t));
  // Internal stems are truncated for matching ("bill"); show a real word from the text instead ("billing").
  const rawWords = [...String(finding.statement).split(/[^A-Za-z0-9-]+/), ...String(old.statement).split(/[^A-Za-z0-9-]+/)].filter(Boolean);
  const readable = (stem) => rawWords.find((w) => (terms(w)[0] || '').slice(0, 5) === stem)?.toLowerCase() || stem;
  const shared = nuTopic.filter((t) => oldTopic.includes(t)).map(readable);
  const overlapPct = Math.round(jaccard(subjectOf(nu), subjectOf(old)) * 100);

  const steps = [
    { title: 'What the new text says', detail: describe(nu) },
    { title: 'What the decision says', detail: describe(old) },
    {
      title: 'Are they about the same thing?',
      detail: `${shared.length ? `Shared topic words: ${shared.join(', ')}. ` : 'No shared topic words. '}Word overlap ${overlapPct}%.${sim ? ` Meaning similarity ${sim.toFixed(2)}, which the bundled language model reads as ${sim >= 0.65 ? 'the same subject' : sim >= 0.44 ? 'a closely related subject' : 'a loosely related subject'}.` : ' The meaning layer was not used for this view.'}`,
    },
    finding.relation === 'POSSIBLE'
      ? { title: 'What the second reader says', detail: `No fixed rule fired. A small model trained on business rules read both sentences together and ${opinion === null ? 'judged that they contradict each other' : `is ${Math.round(opinion * 100)}% sure that they contradict each other`}. It can be wrong, so it never edits a page and never blocks a work item.` }
      : { title: 'The rule that fired', detail: rel.reason || 'The statements are related but do not clearly disagree.' },
  ];

  const nuTier = [...TIER_TERMS].filter((t) => new Set(terms(finding.statement)).has(stem(t)));
  const oldTier = [...TIER_TERMS].filter((t) => new Set([...(old.subjectTerms || []), ...terms(old.statement)]).has(stem(t)));
  const nuAud = [...AUDIENCE_TERMS].filter((t) => new Set(terms(finding.statement)).has(stem(t)));
  const oldAud = [...AUDIENCE_TERMS].filter((t) => new Set([...(old.subjectTerms || []), ...terms(old.statement)]).has(stem(t)));
  const nuSet = new Set([...(nu.subjectTerms || []), ...terms(nu.statement)]);
  const oldSet = new Set([...(old.subjectTerms || []), ...terms(old.statement)]);
  const clashing = (a, b) => a.length && b.length && !a.some((t) => b.includes(t));
  const carved = (old.facets?.exceptions || []).filter((t) => nuSet.has(t));
  const limited = old.facets?.onlyFor;

  const checks = [
    { name: 'The decision has an exception that covers this', result: carved.length ? `Yes: it excludes ${carved.join(', ')}.` : 'No exception applies.', cleared: carved.length > 0 },
    { name: 'The decision applies only to a narrower scope', result: limited?.length ? (limited.some((t) => nuSet.has(t)) ? `It applies only to ${limited.join(' ')}, which this covers.` : `It applies only to ${limited.join(' ')}, which this does not cover.`) : 'No, it applies generally.', cleared: !!(limited?.length && !limited.some((t) => nuSet.has(t))) },
    { name: 'Different plans or audiences', result: clashing(oldTier, nuTier) || clashing(oldAud, nuAud) ? `Yes: ${list(oldTier.length ? oldTier : oldAud)} versus ${list(nuTier.length ? nuTier : nuAud)}.` : 'No clash: both are about the same plan or audience, or neither names one.', cleared: clashing(oldTier, nuTier) || clashing(oldAud, nuAud) },
    { name: 'The decision is still in force', result: inForce(old.facets) ? 'Yes, no expiry date has passed.' : 'No, it has expired.', cleared: !inForce(old.facets) },
    { name: 'Wording strength', result: `Decision: ${MODALITY[old.facets?.modality || 'WILL']}. New text: ${MODALITY[nu.facets?.modality || 'WILL']}. A preference is weaker to contradict than a requirement.`, cleared: false },
  ];

  const score = Number(finding.score) || 0;
  const band = confidenceBand(score);
  const cleared = checks.filter((c) => c.cleared).length;
  return {
    headline: cleared
      ? `Flagged at ${Math.round(score * 100)}%, but ${cleared} check${cleared === 1 ? '' : 's'} below point${cleared === 1 ? 's' : ''} the other way. Look closely.`
      : `Flagged at ${Math.round(score * 100)}%: no check cleared it.`,
    confidence: band.label,
    steps,
    checks,
  };
}
