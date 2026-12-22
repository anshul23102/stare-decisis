// "Change a decision everywhere": when a decision changes, which sentences elsewhere still say the old thing, and what is the
// smallest edit that brings each one up to date?
//
// Finding sentences that contain "14 days" is easy and wrong: most of them are about something else. So each candidate goes through
// a counterfactual test. Put the NEW value into the sentence and ask the conflict engine whether that would contradict the OLD
// decision (or whether the sentence as written contradicts the NEW one). Only then is the sentence governed by this decision. This
// reuses every guard the engine has (other plans, audiences, regions, exceptions, topics) without a second set of rules.
//
// Pure and deterministic: no text is generated, only the changed value is swapped.

import { extractFromSentence } from './extract.js';
import { findConflicts, LedgerIndex } from './conflict.js';
import { quantitiesDiffer, KNOWN_OPTIONS } from './text.js';
import { suggestFix, optionSpans, amountSpans, applyEdits, likeThis, withArticle, REPORTS_PAST, ANY_CHANGE } from './fix.js';

const DAYS = /\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day(s?)\b/gi;
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tidy = (t) => String(t || '').replace(/\s+/g, ' ').trim();

/** One edit that turns `before` into `after`, on whole words. */
export function wholeEdit(before, after) {
  const a = before.split(/(\s+)/), b = after.split(/(\s+)/);
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0; while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const start = a.slice(0, i).join('').length;
  return { start, end: before.length - a.slice(a.length - j).join('').length, to: b.slice(i, b.length - j).join('') };
}

const sameAmount = (x, y) => quantitiesDiffer(x, y) === false;

/**
 * What changed between the old and the new wording of a decision?
 * @returns {{kind:'amount'|'choice'|'day'|'name', from:string, to:string, spans:(text:string)=>object[]}|null} null when it is not one simple swap
 */
export function changeOf(oldText, newText) {
  const oa = amountSpans(oldText), na = amountSpans(newText);
  const goneA = oa.filter((x) => !na.some((y) => sameAmount(x.q, y.q))), newA = na.filter((x) => !oa.some((y) => sameAmount(x.q, y.q)));
  const oo = optionSpans(oldText), no = optionSpans(newText);
  const { chosen: oc = [] } = extractFromSentence(oldText, { native: true }) || {}, { chosen: nc = [] } = extractFromSentence(newText, { native: true }) || {};
  const pick = (spans, chosen, other) => { const named = chosen.filter((c) => KNOWN_OPTIONS.has(c) && !other.includes(c)); return named.length === 1 ? spans.find((x) => x.key === named[0]) : null; };
  const goneO = pick(oo, oc, nc), newO = pick(no, nc, oc);
  if (goneA.length === 1 && newA.length === 1 && !goneO && !newO && quantitiesDiffer(goneA[0].q, newA[0].q) === true) {
    const [f, t] = [goneA[0], newA[0]];
    return { kind: 'amount', from: f.text, to: t.text, spans: (text) => amountSpans(text).filter((x) => sameAmount(x.q, f.q)).map((x) => ({ start: x.start, end: x.end, to: likeThis(t.text, x.text) })) };
  }
  if (goneA.length || newA.length) return null;
  if (goneO && newO) return { kind: 'choice', from: goneO.text, to: newO.text, spans: (text) => optionSpans(text).filter((x) => x.key === goneO.key).map((x) => ({ start: x.start, end: x.end, to: newO.text })) };
  const od = [...oldText.matchAll(DAYS)], nd = [...newText.matchAll(DAYS)];
  if (od.length === 1 && nd.length === 1 && od[0][1].toLowerCase() !== nd[0][1].toLowerCase()) {
    const day = od[0][1].toLowerCase();
    return { kind: 'day', from: od[0][0], to: nd[0][0], spans: (text) => [...text.matchAll(DAYS)].filter((m) => m[1].toLowerCase() === day).map((m) => ({ start: m.index, end: m.index + m[0].length, to: `${nd[0][1]}day${m[2]}` })) };
  }
  // "only through DocuSign" to "only through Adobe Sign": a name we do not know, but the wording around it is unchanged
  const e = wholeEdit(tidy(oldText).replace(/[.\s]+$/, ''), tidy(newText).replace(/[.\s]+$/, ''));
  const from = tidy(oldText).slice(e.start, e.end).replace(/[,;.]+$/, ''), to = e.to.replace(/[,;.]+$/, '');
  if (/^[A-Z][\w.-]{2,}(?:\s+[A-Z][\w.-]*){0,2}$/.test(from) && /^[A-Z][\w.-]*(?:\s+[A-Z][\w.-]*){0,2}$/.test(to) && e.start > 0) {
    return { kind: 'name', from, to, spans: (text) => [...text.matchAll(new RegExp(`(?<![\\w-])${esc(from)}(?![\\w-])`, 'g'))].map((m) => ({ start: m.index, end: m.index + from.length, to })) };
  }
  return null;
}

// "We gave Globex a 14-day trial in March" is history too, although the verb does not end in -ed.
const PAST = /^(?:We|I|They|He|She|[A-Z]\w+(?:\s+\w+)?)\s+(?:gave|got|sent|paid|sold|ran|took|made|kept|held|built|bought|wrote|went|met|chose|spent|won|lost|told|began)\b/;
const isHistory = (text) => { const t = text.replace(/^[^:]{1,60}:\s+/, ''); return REPORTS_PAST.test(t) || PAST.test(t); };

const parse = (text) => { const d = extractFromSentence(text, { native: true }); return d ? { ...d, source: 'statement' } : null; };
function contradicts(statement, decision, sim) {
  if (!statement) return null;
  const idx = new LedgerIndex(); idx.add('d', { ...decision, status: 'ACTIVE' });
  const semantic = sim ? new Map([[statement.statement, new Map([['d', sim]])]]) : null;
  return findConflicts([statement], idx, { limit: 1, threshold: 0.45, semantic, pastToo: true }).find((f) => f.flagged) || null;
}

/** Changed wording such as "extended from 7 to 14 days" describes a move to the old value; swapping the number would tell a false story. */
const tellsAStory = (text) => ANY_CHANGE.test(text) || /\bfrom\b[^.;]*\bto\b/i.test(text);

/**
 * Judge one sentence against a change of decision.
 * @param {string} text the sentence as written on the page or work item
 * @param {object} oldD the decision before (with statement, chosen, ...)
 * @param {object} newD the decision after
 * @param {{change?:object|null, sim?:number}} [opts]
 * @returns {null|{status:'ready'|'person'|'history', before:string, after?:string, edits?:object[], why:string, checkReason?:boolean, checkApproval?:boolean}}
 */
export function updateFor(text, oldD, newD, { change = changeOf(oldD.statement, newD.statement), sim = 0 } = {}) {
  const st = parse(text);
  if (!st) return null;
  const edits = change ? change.spans(text).map((e) => withArticle(text, e)) : [];
  const flags = { checkReason: /\b(?:because|since|due\s+to|so\s+that|as\s+it)\b/i.test(text), checkApproval: /\b(?:approved|agreed|signed\s+off|confirmed|voted)\b/i.test(text) };
  if (edits.length) {
    const after = applyEdits(text, edits);
    if (contradicts(parse(after), oldD, sim) || contradicts(st, newD, sim)) {
      if (isHistory(text)) return { status: 'history', before: text, why: 'Reports something that already happened, so it stays as it is.' };
      if (tellsAStory(text)) return { status: 'person', before: text, why: `Describes an earlier change to ${change.from}. A person should reword it.` };
      if (contradicts(parse(after), newD, sim)) return { status: 'person', before: text, why: `Mentions ${change.from}, but a simple swap would not match the new decision.` };
      return { status: 'ready', before: text, after, edits, why: `Still says ${change.from}.`, ...flags };
    }
    return null;
  }
  const clash = contradicts(st, newD, sim);
  if (!clash) return null;
  if (isHistory(text)) return { status: 'history', before: text, why: 'Reports something that already happened, so it stays as it is.' };
  const fix = suggestFix(text, newD);
  if (fix) return { status: 'ready', before: text, after: fix.after, edits: fix.edits, why: clash.reason, ...flags };
  return { status: 'person', before: text, why: 'Does not fit the new decision, and there is no single safe edit.' };
}

/** The old decision reworded with the value a newer sentence uses: the starting point when someone says "the new one is right". */
export function proposeDecision(oldStatement, newerText) {
  const newer = extractFromSentence(tidy(newerText), { native: true });
  const fix = newer && suggestFix(oldStatement, newer);
  if (fix) return { text: fix.after, exact: true };
  // "PostgreSQL over MongoDB" and the newer page picks MongoDB: the two trade places, and the person checks the wording
  const old = extractFromSentence(oldStatement, { native: true }), spans = optionSpans(oldStatement);
  const was = (old?.chosen || []).filter((c) => KNOWN_OPTIONS.has(c)), now = (newer?.chosen || []).filter((c) => KNOWN_OPTIONS.has(c));
  const a = spans.filter((x) => x.key === was[0]), b = spans.filter((x) => x.key === now[0]);
  if (was.length === 1 && now.length === 1 && a.length === 1 && b.length === 1 && was[0] !== now[0]) {
    return { text: applyEdits(oldStatement, [{ start: a[0].start, end: a[0].end, to: b[0].text }, { start: b[0].start, end: b[0].end, to: a[0].text }]), exact: false };
  }
  return { text: tidy(newerText), exact: false };
}
