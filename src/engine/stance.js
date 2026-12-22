// The stance layer: two general ways a new statement can disagree with an earlier one even when no named technology or number clashes.
//
//  1. A permission flip. One side restricts ("frozen", "only", "must be approved", "not allowed", "shut down"); the other permits
//     ("lifted", "cancelled", "without approval", "no longer required", "optional", "allowed", "stays on").
//  2. A value-set clash. Two statements about the same subject name different values of the same kind: weekdays, cloud regions or
//     software licences ("Mondays and Wednesdays" versus "Tuesdays and Fridays").
//
// Both are deterministic and explainable, and both only apply on a clearly shared subject (the caller decides that), so they cannot
// fire on unrelated text. They are used by relateCore in conflict.js.

// Phrases are removed from the text once they have been classified, so "not allowed" is not also read as "allowed".
const PERMIT_PHRASES = [
  /\bno\s+(?:\w+\s+){0,2}(?:mandatory|required|compulsory|obligatory)\b/g,
  // lifting a restriction is one act, not two clashing words ("the freeze is lifted", "we are cancelling the code freeze")
  /\b(?:freeze|ban|restriction|moratorium|lock|block)\w*\b[^.;]{0,30}\b(?:lifted|cancel(?:l?ed)|removed|dropped|rescinded|scrapped)\b/g,
  /\b(?:lift(?:ed|ing|s)?|cancel(?:l?ed|l?ing|s)?|remov(?:e|ed|ing)|drop(?:ped|ping)?|rescind(?:ed|ing)?|scrap(?:ped|ping)?)\b[^.;]{0,30}\b(?:freeze|ban|restriction|moratorium|lock|block)\w*\b/g,
  /\bno\s+longer\s+(?:required|needed|necessary|mandatory|applies|apply)\b/g,
  /\b(?:is|are|was|were|being)?\s*not\s+(?:required|needed|necessary|mandatory)\b/g,
  /\bwithout\b/g,
  /\b(?:lift(?:ed|ing|s)?|cancel(?:l?ed|l?ing|s)?|waiv(?:e|ed|es|ing)|revok(?:e|ed|es|ing)|rescind(?:ed|s|ing)?|scrap(?:ped|ping|s)?|abolish(?:ed|es|ing)?)\b/g,
  /\boptional\b/g,
  /\b(?:stays?|stay(?:ed|ing)?|keeps?|kept|remains?)\s+(?:on|up|open|running|enabled|available)\b/g,
  /\b(?:always|permanently)\s+(?:on|open|available|enabled)\b/g,
  /\b(?:enabled|available|open|granted)\s+(?:for|to)\s+(?:all|everyone|every|any|(?:the\s+)?(?:whole|entire))\b/g,
  /\b(?:is|are|will\s+be|can\s+be|may\s+be)\s+(?:now\s+|also\s+|still\s+|always\s+)?(?:allowed|permitted|granted|authori[sz]ed)\b/g,
  /\b(?:can|may)\s+(?!not\b|only\b)(?:now\s+)?(?:be\s+)?(?:release|issue|ship|deploy|go\s+out|read|write|access|view|approve|sign|use|store|replicate|publish|export|share|proceed)/g,
  /\bgranted\b/g,
];
const RESTRICT_PHRASES = [
  // the common rule form "No production deploys on Fridays." / "No force-pushes to main." (not "no longer ...", "no more than ...",
  // and not "no mandatory office days", which removes a requirement instead of making one)
  /(?:^|[.;]\s*)no\s+(?!longer\b|more\s+than\b|later\b|need\b)(?!(?:\w+\s+){0,2}(?:required|mandatory|needed|compulsory)\b)\w+/g,
  /\b(?:not|never)\s+(?:be\s+)?(?:allowed|permitted|authori[sz]ed|to\s+(?:access|use|ship|deploy|share|export))\b/g,
  // "we never deploy on Fridays", "we do not share customer data"
  /\b(?:never|(?:do|does|will|shall)\s+not|don't|doesn't|won't)\s+(?:release|ship|deploy|share|export|publish|access|store|sign)\b/g,
  /\b(?:must|may|can|should)\s+not\b|\bcannot\b|\bcan't\b|\bforbidden\b|\bprohibited\b|\bbanned\b|\bblocked\b/g,
  /\b(?:frozen|freeze|freezes|freezing)\b/g,
  /\bonly\b/g,
  /\b(?:must\s+be|has\s+to\s+be|have\s+to\s+be|need(?:s)?\s+to\s+be)\s+(?:approved|reviewed|co-?signed|signed|authori[sz]ed|cleared)\b/g,
  /\b(?:require[sd]?|requiring|needs?|need)\s+(?:\w+\s+){0,2}(?:approval|sign-?off|review|co-?signature|authori[sz]ation|consent)\b/g,
  /\b(?:mandatory|compulsory|required|obligatory)\b/g,
  /\b(?:shut|shuts|shutting)\s+down\b|\b(?:disabled|turned\s+off|suspended|discontinued)\b/g,
];

function count(patterns, text) {
  let t = text, n = 0;
  for (const re of patterns) { t = t.replace(re, () => { n++; return ' '; }); }
  return { n, rest: t };
}

/**
 * @returns {'RESTRICT'|'PERMIT'|null} the dominant stance of a statement, or null when it has none or is mixed.
 */
export function stanceOf(text) {
  const raw = String(text || '').toLowerCase();
  // Permissions are classified first and removed so "no longer required" is not read as "required".
  const permit = count(PERMIT_PHRASES, raw);
  const restrict = count(RESTRICT_PHRASES, permit.rest);
  if (permit.n && !restrict.n) return 'PERMIT';
  if (restrict.n && !permit.n) return 'RESTRICT';
  return null; // none, or both present (e.g. "only ... without ...")
}

// ---- value sets ----
const DAYS = { mon: 'mon', tue: 'tue', tues: 'tue', wed: 'wed', thu: 'thu', thur: 'thu', thurs: 'thu', fri: 'fri', sat: 'sat', sun: 'sun' };
export function weekdaysIn(text) {
  const out = new Set();
  for (const m of String(text || '').toLowerCase().matchAll(/\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?s?\b/g)) out.add(DAYS[m[1]]);
  return out;
}
export function regionsIn(text) {
  return new Set([...String(text || '').toLowerCase().matchAll(/\b(?:us|eu|ap|sa|ca|me|af)-[a-z]+-\d\b/g)].map((m) => m[0]));
}
const LICENCES = [['apache', /\bapache(?:[- ]?2(?:\.0)?)?\b/], ['mit', /\bmit\b/], ['agpl', /\bagpl\b/], ['lgpl', /\blgpl\b/], ['gpl', /\bgpl\b/],
  ['bsd', /\bbsd\b/], ['mpl', /\bmpl\b/], ['proprietary', /\bproprietary\b|\bclosed[- ]source\b/]];
export function licencesIn(text) {
  const t = String(text || '').toLowerCase().replace(/\blgpl\b|\bagpl\b/g, (m) => ` ${m} `);
  const out = new Set();
  for (const [name, re] of LICENCES) {
    // "gpl" must not also match inside "lgpl"/"agpl": those are matched by their own entries first
    if (name === 'gpl' && (/\blgpl\b/.test(t) || /\bagpl\b/.test(t)) && !/(^|[^la])gpl\b/.test(t.replace(/\blgpl\b|\bagpl\b/g, ' '))) continue;
    if (re.test(t)) out.add(name);
  }
  return out;
}

const disjoint = (a, b) => [...a].every((x) => !b.has(x));
/**
 * @returns {{kind:string, a:string[], b:string[]}|null} the first kind of value on which the statements name different sets
 */
export function valueClash(textA, textB) {
  for (const [kind, fn] of [['days', weekdaysIn], ['regions', regionsIn], ['licences', licencesIn]]) {
    const a = fn(textA), b = fn(textB);
    // Only disjoint sets clash: a statement that includes the old value as well as another one is an addition, not a contradiction.
    if (a.size && b.size && disjoint(a, b)) return { kind, a: [...a], b: [...b] };
  }
  return null;
}

/** Do two statements give complementary ranges around a number ("under $500 ..." and "over $500 ...")? Those do not conflict. */
export function complementaryRanges(textA, textB) {
  const above = /\b(?:over|above|more\s+than|exceed(?:s|ing)?|greater\s+than|at\s+least|beyond)\b/i;
  const below = /\b(?:under|below|less\s+than|up\s+to|at\s+most|within|no\s+more\s+than|fewer\s+than)\b/i;
  return (above.test(textA) && below.test(textB) && !above.test(textB)) || (below.test(textA) && above.test(textB) && !below.test(textB));
}

const GEO = /\b(uk|eu|us|usa|apac|emea|india|canada|germany|france|japan|australia|brazil|china)\b(?!-)/g;
/** Jurisdictions named in a statement ("UK customers", "EU data"); cloud region ids such as us-east-1 are not counted. */
export function geographiesIn(text) { return new Set([...String(text || '').toLowerCase().matchAll(GEO)].map((m) => m[1])); }

// A pair of opposites that names two different things: the summer party and the winter party, indoor courts and outdoor courts.
const OPPOSITES = [['summer', 'winter'], ['spring', 'autumn'], ['morning', 'evening'], ['daytime', 'overnight'], ['indoor', 'outdoor'], ['domestic', 'international'], ['inbound', 'outbound'], ['incoming', 'outgoing'],
  ['junior', 'senior'], ['paper', 'digital'], ['paper', 'electronic'], ['internal', 'external'], ['monthly', 'annual'], ['monthly', 'yearly'], ['wholesale', 'retail'], ['permanent', 'temporary'], ['full-time', 'part-time'], ['first', 'last'], ['adult', 'child'], ['adults', 'children'], ['import', 'export'], ['upload', 'download'], ['northern', 'southern'], ['old', 'new']];
/** @returns {[string, string]|null} the opposites, when each side names one of the pair and not the other */
export function oppositeKinds(textA, textB) {
  const words = (t) => new Set(String(t || '').toLowerCase().match(/[a-z][a-z-]*/g) || []);
  const a = words(textA), b = words(textB);
  for (const [x, y] of OPPOSITES) for (const [p, q] of [[x, y], [y, x]]) if (a.has(p) && !a.has(q) && b.has(q) && !b.has(p)) return [p, q];
  return null;
}
