// Facets: the qualifiers that decide whether a decision actually applies.
//
// "We use Okta, except for contractors" and "Trials are 14 days until 31 March 2027" and "Jenkins must be retired"
// are not the same kind of statement as a bare "We use Okta". A system that ignores the qualifiers warns about
// conflicts that are not conflicts. This module reads them, deterministically:
//
//   validity   {from, until}  explicit dates only (ISO yyyy-mm-dd). "Until next quarter" is left alone rather than guessed,
//                             so re-reading the same page never moves a date.
//   exceptions terms the decision does NOT cover ("except contractors", "unless it is a regulated customer")
//   onlyFor    terms the decision is limited to ("only for Enterprise", "for EU customers only")
//   modality   MUST | SHOULD | MAY | WILL: how binding it is
//   requires   named options this decision depends on ("billing requires PostgreSQL")

import { terms, optionKey, KNOWN_OPTIONS } from './text.js';
import { isClass } from './concepts.js';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_RE = MONTHS.join('|');
const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** @returns {{start:string,end:string}|null} the first explicit date or period found at the start of the text */
export function parsePeriod(text) {
  const t = String(text || '').toLowerCase();
  let m;
  if ((m = t.match(/^\W*(\d{4})-(\d{2})-(\d{2})/))) return { start: iso(m[1], m[2], m[3]), end: iso(m[1], m[2], m[3]) };
  if ((m = t.match(new RegExp(`^\\W*(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_RE})\\s*,?\\s*(\\d{4})`)))) {
    const mo = MONTHS.indexOf(m[2]) + 1; return { start: iso(m[3], mo, m[1]), end: iso(m[3], mo, m[1]) };
  }
  if ((m = t.match(new RegExp(`^\\W*(${MONTH_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s*(\\d{4})`)))) {
    const mo = MONTHS.indexOf(m[1]) + 1; return { start: iso(m[3], mo, m[2]), end: iso(m[3], mo, m[2]) };
  }
  if ((m = t.match(new RegExp(`^\\W*(?:the\\s+)?(?:end\\s+of\\s+)?(${MONTH_RE})\\s*,?\\s*(\\d{4})`)))) {
    const mo = MONTHS.indexOf(m[1]) + 1; return { start: iso(m[2], mo, 1), end: iso(m[2], mo, lastDay(Number(m[2]), mo)) };
  }
  if ((m = t.match(/^\W*(?:the\s+end\s+of\s+)?q([1-4])\s*(?:of\s+)?(\d{4})/) || (m = null))) {
    const q = Number(m[1]); const sm = (q - 1) * 3 + 1; const em = q * 3;
    return { start: iso(m[2], sm, 1), end: iso(m[2], em, lastDay(Number(m[2]), em)) };
  }
  if ((m = t.match(/^\W*(?:the\s+)?end\s+of\s+(?:fy\s*)?(\d{4})/))) return { start: iso(m[1], 12, 31), end: iso(m[1], 12, 31) };
  return null;
}

const UNTIL = /\b(?:until|till|through|thru|expir(?:es|ing)(?:\s+on)?|valid\s+(?:until|through)|ends?\s+on|sunset(?:ting)?\s+(?:on|in)|ending)\s+(.{3,40})/i;
const FROM = /\b(?:effective(?:\s+from)?|starting(?:\s+from)?|beginning|from|as\s+of)\s+(.{3,40})/i;

export function validityOf(text) {
  const out = {};
  const u = String(text).match(UNTIL); const up = u && parsePeriod(u[1]);
  if (up) out.until = up.end;
  const f = String(text).match(FROM); const fp = f && parsePeriod(f[1]);
  if (fp) out.from = fp.start;
  return out;
}

const EXCEPT = /\b(?:except(?:\s+for)?|excluding|other\s+than|apart\s+from|unless)\s+([^.;]+)/i;
const ONLY_FOR = /\bonly\s+(?:for|in|on|when)\s+([^.;,]+)/i; // "only for the partner portal"
const FOR_ONLY = /\bfor\s+([^.;,]+?)\s+only\b(?!\s+(?:for|in|on|when)\b)/i; // "for EU customers only"
const scopeTerms = (s) => [...new Set(terms(s))].filter((x) => x.length > 2).slice(0, 8);

export function modalityOf(text) {
  const t = String(text).toLowerCase();
  if (/\b(?:must|shall|required|requires?|mandatory|mandated|always|never|prohibited|banned|forbidden|not\s+allowed)\b/.test(t)) return 'MUST';
  if (/\b(?:should|recommended|prefer(?:red)?|encouraged|ideally|by\s+default)\b/.test(t)) return 'SHOULD';
  if (/\b(?:may|optional|permitted|allowed)\b/.test(t)) return 'MAY';
  return 'WILL';
}

const REQUIRES = /^(.{3,80}?)\s+(?:requires?|depends?\s+on|relies?\s+on|is\s+built\s+on|will\s+be\s+hosted\s+on)\s+(.{2,60})$/i;

export function requiresOf(text) {
  const m = String(text).match(REQUIRES);
  if (!m) return [];
  // only named technologies (or kinds of them): free-text dependencies are too easy to get wrong
  const key = optionKey(m[2].replace(/[.;]+$/, ''));
  const head = key.split(' ')[0];
  return KNOWN_OPTIONS.has(head) || isClass(head) ? [head] : [];
}

/** All facets of one sentence; keys with nothing to say are omitted. */
export function extractFacets(sentence) {
  const s = String(sentence || '');
  const out = {};
  const validity = validityOf(s);
  if (validity.from || validity.until) out.validity = validity;
  const ex = s.match(EXCEPT);
  if (ex) { const t = scopeTerms(ex[1]); if (t.length) out.exceptions = t; }
  const only = s.match(ONLY_FOR) || s.match(FOR_ONLY);
  if (only) { const t = scopeTerms(only[1]); if (t.length) out.onlyFor = t; }
  const modality = modalityOf(s);
  if (modality !== 'WILL') out.modality = modality;
  const requires = requiresOf(s);
  if (requires.length) out.requires = requires;
  return out;
}

/** Is a decision with these facets in force on this date (yyyy-mm-dd)? An expired one no longer binds anyone. */
export function inForce(facets, today = new Date().toISOString().slice(0, 10)) {
  const until = facets?.validity?.until;
  return !(until && until < today);
}
