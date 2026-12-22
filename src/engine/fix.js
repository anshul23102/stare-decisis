// "Suggest a fix": the smallest edit that makes a sentence respect an earlier decision.
//
// Deterministic, no text generation. It only ever swaps one thing the decision settles (a named tool, an amount, a weekday, the
// only allowed route) for the value the decision chose, and only when there is exactly one sensible swap. Everything else in the
// sentence stays as the author wrote it. The result is judged again by the same engine; if it would still conflict, nothing is offered.

import { extractFromSentence } from './extract.js';
import { relate } from './conflict.js';
import { words, canonical, quantities, quantitiesDiffer, FAMILIES, KNOWN_OPTIONS } from './text.js';
import { amountsClash, boundOf, usesRuledOut, goesAroundRoute, changesRole } from './commitments.js';

const sameFamily = (a, b) => FAMILIES.some((f) => f.includes(a) && f.includes(b));
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Where named options appear in a sentence, as the author spelled them: [{key, start, end, text}] */
export function optionSpans(text) {
  const toks = [...String(text).matchAll(/[A-Za-z0-9][\w.+#-]*[\w+#]|[A-Za-z0-9]/g)].map((m) => ({ s: m.index, e: m.index + m[0].length }));
  const out = [];
  for (let i = 0; i < toks.length;) {
    let hit = null;
    for (let n = Math.min(3, toks.length - i); n >= 1 && !hit; n--) {
      const s = toks[i].s, e = toks[i + n - 1].e, t = text.slice(s, e), w = words(t);
      if (w.length === 1 && KNOWN_OPTIONS.has(canonical(w[0]))) hit = { key: canonical(w[0]), start: s, end: e, text: t, n };
    }
    if (hit) { out.push(hit); i += hit.n; } else i++;
  }
  return out;
}

const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|sixty|ninety)`;
const AMOUNT = new RegExp(String.raw`(?:[$€£]\s?${NUM}|\b${NUM}(?:\s?%|[\s-](?:business\s+|working\s+|calendar\s+)?(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?|percent|[kmgt]b)\b|[kmgt]b\b))`, 'gi');
/** Amounts as written: [{q, start, end, text}] */
export function amountSpans(text) {
  return [...String(text).matchAll(AMOUNT)].map((m) => ({ q: quantities(m[0])[0], start: m.index, end: m.index + m[0].length, text: m[0] })).filter((x) => x.q);
}
// "a 30-day trial" keeps its hyphen: "14 days" becomes "14-day"
export const likeThis = (replacement, original) => (/\w-[a-z]/i.test(original) ? replacement.replace(/\s+/, '-').replace(/s$/, '') : replacement.replace(/^(\d+|\w+)-(\w+?)s?$/, (_, n, u) => (/^\d|^[a-z]+$/i.test(n) ? `${n} ${u}s` : `${n} ${u}`)));

// "an 8-day trial" but "a 14-day trial"; "in a document database" but "in PostgreSQL"
const VOWEL_START = /^(?:8|1[18](?!\d)|[aeio]|u(?!ni|s[aei]|ti))/i, ACRONYM = /^[A-Z]{2,}\b/;
const NO_NOUN_NEXT = /^\s*(?:$|[.,;:!?)]|(?:for|in|on|to|with|and|or|but|by|from|as|at|of|because|since|so|instead|when|if|before|after|starting|until|unless|is|are|was|will|that|which)\b)/i;
/** Widen an edit to the "a" or "an" in front of it when the new words need another one, or none. */
export function withArticle(text, edit) {
  const m = text.slice(0, edit.start).match(/\b(an?)\s+$/i);
  if (!m || /^(?:an?|the)\s/i.test(edit.to)) return edit;
  const at = m.index, named = optionSpans(edit.to);
  if (named.length === 1 && named[0].start === 0 && named[0].end === edit.to.length && /^[A-Z]/.test(edit.to) && at > 0 && NO_NOUN_NEXT.test(text.slice(edit.end))) return { ...edit, start: at };
  if (ACRONYM.test(edit.to)) return edit;
  const right = VOWEL_START.test(edit.to) ? 'an' : 'a';
  return right === m[1].toLowerCase() ? edit : { ...edit, start: at, to: `${m[1][0] === 'A' ? right[0].toUpperCase() + right.slice(1) : right} ${edit.to}` };
}

const DAY = /\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day(s?)\b/gi;

function candidate(text, decision) {
  const old = String(decision.statement || '');
  // 1. a named tool
  const chosen = (decision.chosen || []).filter((c) => KNOWN_OPTIONS.has(c));
  if (chosen.length === 1) {
    const spans = optionSpans(text);
    if (!spans.some((x) => x.key === chosen[0])) {
      const wrong = spans.filter((x) => (decision.rejected || []).includes(x.key) || sameFamily(x.key, chosen[0]));
      const target = optionSpans(old).find((x) => x.key === chosen[0]);
      if (target && wrong.length && new Set(wrong.map((x) => x.key)).size === 1) return { kind: 'choice', edits: wrong.map((x) => ({ start: x.start, end: x.end, to: target.text })) };
    }
  }
  const swap = (raw, instead) => {
    const uses = raw.replace(/[.\s]+$/, '');
    if (/^to\s/i.test(uses)) return null; // "orders to Spain", "the offer to Maria": a destination, not the route
    const at = text.indexOf(uses);
    return at >= 0 && text.indexOf(uses, at + 1) < 0 && !text.toLowerCase().includes(instead.toLowerCase()) ? { kind: 'choice', edits: [{ start: at, end: at + uses.length, to: instead }] } : null;
  };
  const ruled = usesRuledOut(old, text);
  if (ruled) {
    const m = old.match(/\b(?:uses?|chose|picked|selected|adopted|standardi[sz]es?\s+on|goes\s+with)\s+([A-Z][\w.]*(?:\s+[A-Z][\w.]*)?)/);
    const seen = text.match(new RegExp(esc(ruled.name), 'i'));
    if (m && seen && m[1] !== ruled.name) return swap(seen[0], m[1]);
    return null;
  }
  const route = goesAroundRoute(old, text, 1) || changesRole(old, text);
  if (route) return swap(route.uses, route.instead);

  // 2. an amount
  const mine = amountSpans(text), theirs = amountSpans(old);
  const clashes = [];
  for (const a of mine) for (const b of theirs) {
    if (quantitiesDiffer(a.q, b.q) === true && amountsClash(old, b.q, text, a.q, { first: b === theirs[0] }) === 'CLASH') clashes.push({ a, b });
  }
  if (clashes.length === 1 && !(boundOf(old) === 'TRIGGER' && boundOf(text) !== 'TRIGGER')) {
    const { a, b } = clashes[0];
    return { kind: 'amount', edits: [{ start: a.start, end: a.end, to: likeThis(b.text, a.text) }] };
  }

  // 3. a weekday, when each side names exactly one and the decision is not a ban on that day
  const d1 = [...text.matchAll(DAY)], d2 = [...old.matchAll(DAY)];
  if (d1.length === 1 && d2.length === 1 && d1[0][1].toLowerCase() !== d2[0][1].toLowerCase() && !/\b(?:no|not|never)\b/i.test(old)) {
    return { kind: 'day', edits: [{ start: d1[0].index, end: d1[0].index + d1[0][0].length, to: `${d2[0][1]}day${d1[0][2]}` }] };
  }
  return null;
}

// "We refunded Contoso after 5 months" reports what happened. Changing the number would make the page untrue, so a person decides.
export const REPORTS_PAST = /\b(?:was|were|did|had)\b|^(?:We|I|They|He|She|[A-Z]\w+(?:\s+(?!(?:is|are|be|will|get|gets|stay|stays)\b)[A-Z]?\w+)?)\s+(?!agreed|decided|planned|need|proposed|wanted|intend)\w+ed\b(?!\s+by\b)/;

const CHANGE = '(?:mov|switch|migrat|chang|extend|rais|increas|reduc|shorten|lower|cutt?)';
const CHANGED = '(?:moved|switched|migrated|changed|extended|raised|increased|reduced|shortened|lowered|cut)';
const FROM = '(?:\\s+from\\s+[^,.;]{1,30}?)?';
const KEEP = [
  [new RegExp(`\\bbeing\\s+${CHANGED}${FROM}\\s+to\\s+$`, 'i'), () => 'staying'],
  [new RegExp(`\\bbe\\s+${CHANGED}${FROM}\\s+to\\s+$`, 'i'), () => 'stay'],
  [new RegExp(`\\b${CHANGE}ing${FROM}\\s+to\\s+$`, 'i'), () => 'staying'],
  [new RegExp(`\\b${CHANGE}ing\\s+([^,.;]{2,40}?)${FROM}\\s+to\\s+$`, 'i'), (m) => `keeping ${m[1]}`],
  [new RegExp(`\\b(?:move|switch|migrate|change)${FROM}\\s+to\\s+$`, 'i'), () => 'stay'],
  [new RegExp(`\\b(?:move|switch|migrate|change|extend|raise|increase|reduce|shorten|lower|cut)\\s+([^,.;]{2,40}?)${FROM}\\s+to\\s+$`, 'i'), (m) => `keep ${m[1]}`],
];
export const ANY_CHANGE = new RegExp(`\\b(?:${CHANGE}(?:e|es|s|ed|ing)?|cut|replac\\w+)\\b(?=.*\\b(?:to|with)\\b)`, 'i');
const WHEN = /^\s+(?:starting|beginning|effective|from|in|by|next|this|over)\b[^.,;]{0,40}(?=[.]?$)/i;

/** "Trials will be extended to 30 days" announces a change. With the decided value nothing changes, so it must say "stay at 14 days". */
function asNoChange(text, c) {
  if (c.edits.length !== 1) return ANY_CHANGE.test(text) ? null : c;
  const e = c.edits[0], before = text.slice(0, e.start);
  for (const [re, say] of KEEP) {
    const m = before.match(re);
    if (!m) continue;
    const when = text.slice(e.end).match(WHEN);
    return { ...c, edits: [{ start: m.index, end: e.end + (when ? when[0].length : 0), to: `${say(m)} ${c.kind === 'amount' ? 'at' : 'on'} ${e.to}` }] };
  }
  return /\b(?:to|with)\s+$/i.test(before) && ANY_CHANGE.test(before) ? null : c;
}

export function applyEdits(text, edits) {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.to + out.slice(e.end);
  return out;
}

/** The edits that turn the corrected sentence back into the original one. */
export function reverseEdits(text, edits) {
  let shift = 0;
  return [...edits].sort((a, b) => a.start - b.start).map((e) => {
    const start = e.start + shift; shift += e.to.length - (e.end - e.start);
    return { start, end: start + e.to.length, to: text.slice(e.start, e.end) };
  });
}

/**
 * @param {string} statement the sentence that conflicts
 * @param {object} decision the earlier decision ({statement, chosen, rejected, ...})
 * @returns {{kind:string, before:string, after:string, edits:object[], changes:{from:string,to:string}[], checkReason:boolean}|null}
 */
export function suggestFix(statement, decision) {
  const text = String(statement || '');
  if (!text || !decision?.statement) return null;
  // "Sales approved this: trials will be extended": the part after the colon is what the sentence says
  if (REPORTS_PAST.test(text.replace(/^[^:]{1,60}:\s+/, ''))) return null;
  const found = candidate(text, decision);
  const plain = found && asNoChange(text, found);
  if (!plain) return null;
  const c = { ...plain, edits: plain.edits.map((e) => withArticle(text, e)) };
  const after = applyEdits(text, c.edits);
  if (after === text) return null;
  const nu = extractFromSentence(after, { native: true });
  if (!nu || ['CONFLICT', 'REVERSAL'].includes(relate(nu, decision, { sim: 0.7 }).relation)) return null;
  // The bare values in dispute ("30 days", "14 days"), also when the sentence needs more than a swap ("will stay at 14 days").
  const [only, ...more] = found.edits;
  return { kind: c.kind, before: text, after, values: more.length ? null : { from: text.slice(only.start, only.end), to: only.to }, edits: c.edits, changes: c.edits.map((e) => ({ from: text.slice(e.start, e.end), to: e.to })),
    // the author's reason may have been about the old choice ("..., because the document model fits")
    checkReason: /\b(?:because|since|due\s+to|so\s+that|as\s+it)\b/i.test(text),
    // people agreed to the old wording, not to the corrected one
    checkApproval: /\b(?:approved|agreed|decided|signed\s+off|confirmed|voted|committed)\b/i.test(text) };
}

const HOLDS_TEXT = (n) => Array.isArray(n?.content) && n.content.some((c) => c.type === 'text');

/**
 * Apply the edits to one sentence inside an ADF document. Only the text nodes of that sentence change; formatting, links and
 * everything else on the page stay as they are.
 * @returns {{doc:object, count:number}} count 0 means the sentence was not found as written, and nothing was changed
 */
export function applyToAdf(doc, statement, edits) {
  const copy = JSON.parse(typeof doc === 'string' ? doc : JSON.stringify(doc || { type: 'doc', version: 1, content: [] }));
  let count = 0;
  const visit = (node) => {
    if (HOLDS_TEXT(node)) {
      let raw = ''; const spans = [];
      for (const c of node.content) { const t = c.type === 'text' ? c.text : '\u0000'; if (c.type === 'text') spans.push({ node: c, start: raw.length, end: raw.length + t.length }); raw += t; }
      const starts = [];
      for (let at = raw.indexOf(statement); at >= 0; at = raw.indexOf(statement, at + statement.length)) {
        // whole sentence only: "30 days" must not match inside "130 days"
        if (!/\w/.test(raw[at - 1] || '') && !/\w/.test(raw[at + statement.length] || '')) starts.push(at);
      }
      const placed = starts.map((at) => edits.map((e) => ({ s: at + e.start, e: at + e.end, to: e.to, in: spans.find((x) => x.start <= at + e.start && at + e.end <= x.end) })));
      for (const group of placed.reverse()) {
        if (group.some((g) => !g.in)) continue; // the words to change are split across formatting: leave it to a person
        for (const g of group.sort((a, b) => b.s - a.s)) g.in.node.text = g.in.node.text.slice(0, g.s - g.in.start) + g.to + g.in.node.text.slice(g.e - g.in.start);
        count++;
      }
    }
    for (const c of node.content || []) if (c.type !== 'text' && c.type !== 'codeBlock') visit(c);
  };
  visit(copy);
  return { doc: copy, count };
}

/** The same for a plain one-line field such as a work item's summary. */
export function applyToText(text, statement, edits) {
  const t = String(text || ''), at = t.indexOf(statement);
  if (at < 0 || /\w/.test(t[at - 1] || '') || /\w/.test(t[at + statement.length] || '')) return { text: t, count: 0 };
  return { text: t.slice(0, at) + applyEdits(statement, edits) + t.slice(at + statement.length), count: 1 };
}
