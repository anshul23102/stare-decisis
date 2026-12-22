// Everyday business commitments: the ways ordinary sentences break a rule without using the vocabulary of a decision.
//
//  1. Doing what was forbidden.     "We do not share customer data with marketing vendors"  /  "We will share customer emails with our marketing vendor"
//  2. Going around the only route.  "Contracts are signed only through DocuSign"            /  "The contract will be signed in Adobe Sign"
//  3. Using what was ruled out.     "...; Salesforce was ruled out"                         /  "Log the leads in Salesforce"
//  4. Numbers with a direction.     "capped at 14 days" allows 7 and forbids 30; "above 20% needs approval" says nothing about 10%.
//
// All deterministic. Each rule returns a reason in plain words, or null. They are used by relateCore in conflict.js.

import { stem, words, canonical, KNOWN_OPTIONS } from './text.js';
import { oppositeKinds } from './stance.js';

const SMALL = new Set(`a an the and or but if of to for in on at by with from into over under about as is are was were be been being this that these
those it its we our us you your they their them i my he she his her will would shall should can could may might must do does did has had have having
not no never only just also all any some each every both more most other own same so than too very now new via through using use used within after
before during until up out off per directly currently still already first next team teams company`.split(/\s+/));

/** A rough word root, so "share", "shared" and "sharing" compare equal. */
export function root(w) {
  let r = String(w).toLowerCase();
  if (/^us(?:e|es|ed|ing)$/.test(r)) return 'use';
  if (r.length > 4) r = stem(r);
  r = r.replace(/(?:ing|ed|es|s|e)$/, (m) => (r.length - m.length >= 3 ? '' : m)).replace(/([bdglmnprt])\1$/, '$1');
  return r;
}
const roots = (text) => new Set(words(text).filter((w) => !SMALL.has(w) && !/^\d/.test(w)).map(root));
const shared = (a, b) => [...a].filter((x) => b.has(x));

/** Share of the earlier decision's content words that the new sentence also uses (0 to 1). */
export function coverage(oldText, newText) {
  const o = roots(oldText);
  return o.size ? shared(o, roots(newText)).length / o.size : 0;
}

const NEGATED = /\b(?:not|never|no|cannot|stop|stopped|avoid|refus\w+|n't)\b|n't\b/i;

// ---- 1. doing what was forbidden
const FORBID = /\b(?:(?:do|does|will|shall|must|may|can|should|is|are)\s+(?:not|never)|cannot|can't|won't|don't|doesn't|mustn't|never|no\s+longer|not\s+allowed\s+to|forbidden\s+to)\s+(?:be\s+|ever\s+|allowed\s+to\s+|permitted\s+to\s+)?(\w+)\b(.*)$/i;
const ACTS = [['offer', 'give', 'get', 'receive', 'provide', 'grant'], ['access', 'open', 'grant', 'view'], ['contact', 'call', 'email', 'phone', 'message'], ['share', 'send', 'sell', 'forward', 'disclose']]
  .map((g) => new Set(g.map((w) => root(w))));
const LIGHT_VERB = new Set(['have', 'has', 'get', 'gets', 'give', 'given', 'make', 'do', 'be', 'take', 'receive']);
const withWhom = (text) => { const m = String(text).match(/\b(?:with|to)\s+(?!be\b)([^,;.]+)/i); return m ? roots(m[1]) : null; };

export function breaksProhibition(oldText, newText) {
  const m = String(oldText).match(FORBID);
  // "only" and "without" rules set conditions rather than forbid the action outright.
  if (!m || /\b(?:unless|except|without|only)\b/i.test(oldText) || NEGATED.test(newText)) return null;
  if (otherObject(oldText, newText)) return null; // painting the fence is not painting the walls
  let act = root(m[1]);
  if (LIGHT_VERB.has(m[1].toLowerCase())) { const noun = words(m[2]).find((w) => !SMALL.has(w)); if (!noun) return null; act = root(noun); }
  const have = roots(newText);
  if (words(newText).some((w) => root(w) === 'use')) have.add('use');
  // "Contractors must not ..." says nothing about employees.
  const who = roots(String(oldText).slice(0, m.index));
  if (who.size && !shared(who, have).length) return null;
  if (who.size && oppositeKinds(String(oldText).slice(0, m.index), newText)) return null; // temporary staff, permanent staff
  const same = ACTS.find((g) => g.has(act)); // "offer", "give" and "get" are one act; so are "access", "open to" and "log in"
  if (!have.has(act) && !(same && [...have].some((x) => same.has(x)))) return null;
  // "We do not offer joint accounts" says nothing about other accounts: the same kind of thing needs the same qualifier.
  const object = words(m[2].split(/[,;.]|\b(?:to|with|for|in|on|at|from|by|about|during|until|so|because|and|or)\b/i)[0]).filter((w) => !SMALL.has(w)).map(root);
  const kind = object.pop();
  if (kind && have.has(kind) && object.some((w) => !have.has(w))) return null;
  const rule = roots(oldText); rule.delete(act);
  // A name in the rule ("the HR system") must be the one the new sentence talks about, not another system.
  const names = [...String(oldText).slice(1).matchAll(/\b[A-Z][\w-]+/g)].map((x) => root(x[0].toLowerCase()));
  if (names.some((x) => !have.has(x))) return null;
  const common = shared(rule, have);
  if (!common.length || common.length / rule.size < (have.has(act) ? 0.5 : 0.6)) return null; // a related verb needs more in common
  // "do not share data with vendors" is not broken by sharing it with the support team.
  const oldTo = withWhom(m[2]), newTo = withWhom(newText);
  // "open the HR system to contractors" and "contractors have access to the HR system" put the words the other way round
  const wayRound = act === root('access');
  if (oldTo?.size && !shared(oldTo, (!wayRound && newTo) || have).length) return null;
  return { reason: 'Does something an earlier decision rules out.', shared: common, wording: true };
}

// ---- 2. going around the only route
const ONLY_ROUTE = /^(.*?)\bonly\s+(?:be\s+\w+\s+)?(?:through|via|in|with|on|using|by|from)\s+(?:the\s+)?([^,;.]+)|^(.*?)\b(?:through|via|using|in)\s+(?:the\s+)?([A-Z][\w.]*(?:\s+[A-Z][\w.]*)*)\s+only\b/;
const CALENDAR = /^(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)days?$|^(?:January|February|March|April|May|June|July|August|September|October|November|December)$/;
const ROUTE = /\b(?:through|via|in|with|on|using|from|by|to)\s+(?:the\s+|our\s+|a\s+)?((?:[A-Z][\w.]*)(?:\s+[A-Z][\w.]*)*|paper|email|phone|fax|hand|any\s+\w+|another\s+\w+)\b/g;

export function goesAroundRoute(oldText, newText, sim = 0) {
  const m = String(oldText).match(ONLY_ROUTE);
  if (!m || NEGATED.test(newText)) return null;
  const before = m[1] ?? m[3], route = (m[2] ?? m[4]).trim();
  if (!/^[A-Z]/.test(route)) return null; // only a named route ("DocuSign") can be compared reliably
  const name = route.split(/\s+(?:and|or|for|by|after|within|unless|except)\b/)[0].toLowerCase();
  if (String(newText).toLowerCase().includes(name.split(' ')[0])) return null;
  const topic = roots(before), have = roots(newText);
  const common = shared(topic, have);
  if (!(common.length >= Math.min(2, topic.size) || (common.length && sim >= 0.55))) return null;
  for (const r of String(newText).matchAll(ROUTE)) {
    if (CALENDAR.test(r[1].split(' ')[0]) || /^Q[1-4]$/.test(r[1])) continue;
    // "reviewed by Legal" names who does it, not another tool
    if (/^by\s/i.test(r[0]) && /^[A-Z]/.test(r[1])) continue;
    return { reason: `Uses ${r[1]} where an earlier decision allows only ${route}.`, shared: common, uses: r[0], instead: `${(m[0].match(/\bonly\s+(?:be\s+\w+\s+)?(\w+)/i) || [])[1] || 'through'} ${route}` };
  }
  return null;
}

// "We use HubSpot as our CRM"  /  "We are moving our CRM to Pipedrive": one job, one named tool
const ROLE = /\b(?:uses?|using|chose|picked|selected|standardi[sz]es?\s+on)\s+([A-Z][\w.]*(?:\s+[A-Z][\w.]*)?)\s+(?:as|for)\s+(?:its|our|the|all)?\s*([\w -]{2,30}?)(?=[.;,]|$)/;
export function changesRole(oldText, newText) {
  const m = String(oldText).match(ROLE);
  if (!m || NEGATED.test(newText) || new RegExp(`\\b${m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(newText)) return null;
  const known = (x) => words(x).some((w) => KNOWN_OPTIONS.has(canonical(w)));
  if (known(m[1])) return null; // tools we know by name are compared by family in conflict.js
  const job = roots(m[2]), have = roots(newText);
  if (!job.size || shared(job, have).length < job.size) return null;
  const to = String(newText).match(/\b(?:to|with|on|use|using|adopt|adopting|is|in)\s+([A-Z][\w.]*(?:\s+[A-Z][\w.]*)?)/);
  if (!to || CALENDAR.test(to[1].split(' ')[0]) || job.has(root(to[1].toLowerCase()))) return null;
  return { reason: `Uses ${to[1]} for the job an earlier decision gave to ${m[1]}.`, uses: to[1], instead: m[1] };
}

// ---- a condition that was dropped: "never recorded without consent"  /  "recorded without consent"
export function dropsCondition(oldText, newText) {
  const m = String(oldText).match(/\b(?:never|not|cannot|can't|no)\b(.*?)\bwithout\s+([^,;.]+)/i);
  const n = String(newText).match(/\bwithout\s+([^,;.]+)/i);
  if (!m || !n || /\b(?:never|not|cannot|can't|no)\b/i.test(newText)) return null;
  if (!shared(roots(m[2]), roots(n[1])).length || !shared(roots(m[1]), roots(newText)).length) return null;
  return { reason: 'Skips a condition that an earlier decision requires.' };
}

/** "Visitors must sign in"  /  "Visitors no longer need to sign in" */
export function dropsObligation(oldText, newText) {
  const m = String(oldText).match(/^(.*?)\b(?:must|have\s+to|has\s+to|needs?\s+to|are\s+required\s+to|is\s+required\s+to)\s+(?!not\b)(\w+)\b([^.;]*)/i);
  if (!m || !/\b(?:no\s+longer\s+(?:have|has|need|needs|required)|(?:do|does)(?:\s+not|n't)\s+(?:have|need)\s+to|not\s+required|optional)\b/i.test(newText)) return null;
  const have = roots(newText), lead = roots(m[1]), rest = roots(`${m[2]} ${m[3]}`);
  if ((lead.size && !shared(lead, have).length) || !shared(rest, have).length) return null;
  return { reason: 'Drops something an earlier decision requires.' };
}

/** "Accounts are deleted after 12 months"  /  "Accounts are never deleted" */
export function deniesRule(oldText, newText) {
  const n = String(newText).match(/^(.*?)\b(?:is|are|will\s+be)\s+(?:not|never|no\s+longer)\s+(?:be\s+)?(\w+(?:ed|en|t))\b\s*(?:\w+\s*)?[.!]?$/i);
  const o = String(oldText).match(/^(.*?)\b(?:is|are|will\s+be)\s+(?!not\b|never\b|no\b)(?:only\s+)?(\w+(?:ed|en|t))\b/i);
  if (!n || !o || root(n[2]) !== root(o[2])) return null;
  const lead = roots(o[1]);
  return lead.size && shared(lead, roots(n[1])).length === lead.size ? { reason: 'Says the opposite of an earlier decision.' } : null;
}

/** "approved only by the communications director"  /  "the sales lead approves ..." */
export function otherApprover(oldText, newText) {
  const m = String(oldText).match(/^(.*?)\bonly\s+by\s+(?:the\s+|a\s+)?([^,;.]+)/i);
  if (!m || NEGATED.test(newText)) return null;
  const who = [...m[2].matchAll(APPROVER)].map((x) => x[1].toLowerCase());
  const now = [...String(newText).matchAll(APPROVER)].map((x) => x[1].toLowerCase());
  if (!who.length || !now.length || now.some((x) => who.includes(x))) return null;
  const topic = roots(m[1]);
  return shared(topic, roots(newText)).length >= Math.min(topic.size, 3) ? { reason: `Lets someone other than the ${m[2].trim()} do this.` } : null;
}

/** "Employees may work from abroad"  /  "Working from abroad is not allowed" */
export function revokesPermission(oldText, newText) {
  const m = String(oldText).match(/\b(?:employees?|staff|everyone|anyone|contractors?|interns?|managers?|members?|customers?|partners?)\s+(?:may|can)\s+(?!not\b|only\b)(\w+)\b([^.;]*)/i);
  if (!m || !/\b(?:not\s+(?:be\s+)?(?:allowed|permitted)|no\s+longer|may\s+not|must\s+not|cannot|can't|prohibited|forbidden|banned)\b/i.test(newText)) return null;
  const have = roots(newText), rest = roots(m[2]);
  if (!have.has(root(m[1])) || (rest.size && !shared(rest, have).length)) return null;
  return { reason: 'Takes away something an earlier decision allows.' };
}

// ---- days and how often
const ALL_WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export function dayRange(text) {
  const t = String(text || '').toLowerCase(), out = new Set();
  if (/\bweekdays?\b|\bmonday\s*(?:to|-|–|through)\s*friday\b/.test(t)) ALL_WEEK.slice(0, 5).forEach((d) => out.add(d));
  if (/\bweekends?\b/.test(t)) { out.add('sat'); out.add('sun'); }
  if (/\b24\s*[/x]\s*7\b|\b(?:seven|7)\s+days\s+a\s+week\b|\bround\s+the\s+clock\b/.test(t)) ALL_WEEK.forEach((d) => out.add(d));
  for (const m of t.matchAll(/\b(mon|tues|wednes|thurs|fri|satur|sun)days?\b/g)) out.add(m[1].slice(0, 3));
  return out;
}
/** "available on weekdays only"  /  "also on Saturdays" */
export function outsideDays(oldText, newText) {
  if (!/\bonly\b/i.test(oldText) || NEGATED.test(newText)) return null;
  const a = dayRange(oldText), b = dayRange(newText);
  const extra = [...b].filter((d) => !a.has(d));
  return a.size && a.size < 7 && extra.length ? { reason: 'Covers days that an earlier decision leaves out.' } : null;
}
const COUNT = { once: 1, one: 1, twice: 2, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 };
const PER = { day: 7, week: 1, month: 12 / 52, quarter: 4 / 52, year: 1 / 52 };
/** How often something happens, in times per week, or null. */
export function perWeek(text) {
  const t = String(text || '').toLowerCase();
  let m = t.match(/\b(once|twice|one|two|three|four|five|six|seven|ten|\d{1,3})\s+(?:\w+\s+){0,2}?(?:a|an|per|each|every)\s+(day|week|month|quarter|year)\b/);
  if (m && !/\b(?:days?|hours?|weeks?|months?|gb|tb|%)\s+(?:a|an|per|each)\s+(?:day|week|month|quarter|year)\b/.test(m[0])) return (COUNT[m[1]] ?? Number(m[1])) * PER[m[2]];
  if (/\bevery\s+other\s+day\b/.test(t)) return 3.5;
  if (/\bfortnightly\b|\b(?:every|each|a|per)\s+fortnight\b|\bevery\s+(?:two|2|other|second)\s+weeks?\b/.test(t)) return 0.5;
  if (/\b(?:every\s+day|each\s+day|daily)\b/.test(t)) return 7;
  m = t.match(/\b(?:every|each)\s+(week|month|quarter|year)\b/) || t.match(/\b(week|month|quarter|year)ly\b/);
  if (m) return PER[m[1]];
  if (/\bannually\b/.test(t)) return PER.year;
  return null;
}
/** "Trials are capped at 14 days"  /  "Trials are unlimited" */
export function liftsLimit(oldText, newText) {
  const o = String(oldText || ''), n = String(newText || '');
  if (!/\b(?:capped\s+at|limited\s+to|at\s+most|no\s+more\s+than|maximum\s+of|up\s+to|must\s+not\s+exceed)\b[^.;]*?\d/i.test(o)) return null;
  const m = n.match(/^(.*?)\b(?:(?:is|are|will\s+be)\s+(?:now\s+)?(?:unlimited|uncapped)|(?:has|have)\s+no\s+(?:end\s+date|time\s+limit|upper\s+limit|limit|cap|maximum))\s*(?:now|anymore|any\s+more)?\s*[.!]?$/i);
  if (!m) return null;
  const at = o.search(VERBISH), lead = roots(at > 0 ? o.slice(0, at) : ''), now = roots(m[1]);
  // the same thing on both sides, word for word: "Enterprise trials", not "Starter trials" or "seats in an Enterprise trial"
  return lead.size && lead.size === now.size && shared(lead, now).length === lead.size ? { reason: 'Removes a limit that an earlier decision sets.' } : null;
}
/** Only for rules with a stated limit ("at most twice a week"). */
export function tooOften(oldText, newText) {
  const a = perWeek(oldText), b = perWeek(newText);
  if (a === null || b === null || NEGATED.test(newText)) return null;
  if (/\b(?:at\s+most|no\s+more\s+than|maximum|max|up\s+to|limited\s+to)\b/i.test(oldText) && b > a * 1.1) return { reason: 'Happens more often than an earlier decision allows.' };
  if (/\b(?:at\s+least|minimum)\b/i.test(oldText) && b < a * 0.9) return { reason: 'Happens less often than an earlier decision requires.' };
  // A fixed rhythm ("once a year") is replaced by another one, for the same thing and the same action.
  if (!/\b(?:at\s+(?:most|least)|no\s+more\s+than|maximum|max|minimum|up\s+to|limited\s+to)\b/i.test(oldText) && Math.max(a, b) / Math.min(a, b) > 1.2 && shared(roots(oldText), roots(newText)).length >= 2) return { reason: 'Sets a different rhythm from an earlier decision.' };
  return null;
}

// ---- is it about the same thing? A number only clashes when the thing the rule is about ("laptops", "new hires") is there too.
const BILLING = /\b(daily|weekly|monthly|quarterly|annual|yearly)\s+(?:plans?|subscriptions?|contracts?|billing|invoices?|fees?|reports?|members?\w*)\b/i;
const VERBISH = /\s(?:is|are|was|were|will|must|may|can|should|shall|gets?|have|has|needs?|requires?|receives?|runs?|lasts?|stays?|expires?|costs?|takes?|ends?|starts?|reply|replies|need)\b/i;
const STATE = /^\s*(?:all\s+|any\s+)?(?:lost|broken|damaged|stolen|used|unused|old|new|late|missing|spare|empty|expired|faulty)\s+\w+\s*$/i;
/** "The choir rehearses on Tuesdays" and "The orchestra rehearses on Thursdays": the same verb, two different groups. */
export function otherActor(oldText, newText, sim = 0) {
  const one = (t) => String(t).match(/^(?:the|our)\s+([a-z]+)\s+([a-z]+s)\s+(?:on|at|in|every|each)\b/i);
  const a = one(oldText), b = one(newText);
  return !!a && !!b && root(a[2]) === root(b[2]) && root(a[1]) !== root(b[1]) && sim < 0.85;
}
// Qualifiers that exclude each other when they stand before the same noun: nobody is a visiting and a permanent researcher at once.
const EXCLUSIVE = [['visiting', 'permanent', 'resident'], ['permanent', 'temporary', 'seasonal'], ['full-time', 'part-time'], ['adult', 'child', 'youth'], ['indoor', 'outdoor'], ['domestic', 'international'],
  ['inbound', 'outbound'], ['incoming', 'outgoing'], ['junior', 'senior'], ['private', 'public'], ['day', 'night'], ['front', 'back', 'side'], ['new', 'used', 'second-hand'], ['summer', 'winter'], ['frozen', 'fresh'], ['red', 'white', 'black', 'blue', 'green', 'yellow']];
const KIND = new Map(); EXCLUSIVE.forEach((g, i) => g.forEach((q) => KIND.set(q, [...(KIND.get(q) || []), i])));
/** "Visiting researchers" and "permanent researchers" at the start of both sentences: two groups, two rules. */
export function otherGroup(oldText, newText) {
  const subject = (t) => String(t).toLowerCase().match(/^\s*(?:the\s+|our\s+|all\s+|every\s+|each\s+|an?\s+)?([a-z][a-z-]*)\s+([a-z]+)\b/);
  const a = subject(oldText), b = subject(newText);
  if (!a || !b || a[1] === b[1] || root(a[2]) !== root(b[2])) return false;
  if (new RegExp(`\\b${a[1]}\\b`, 'i').test(newText) || new RegExp(`\\b${b[1]}\\b`, 'i').test(oldText)) return false; // one side names both
  return (KIND.get(a[1]) || []).some((i) => (KIND.get(b[1]) || []).includes(i));
}
const ALLOWED = /^\s*(?:(?:the|our|all|any|no)\s+)?([a-z][a-z-]*(?:\s+[a-z][a-z-]*){0,2}?)\s+(?:is|are)\s+(?:(?:not|never|always|only|now|no\s+longer)\s+)*(?:allowed|permitted|welcome|banned|prohibited|forbidden)\b/i;
const MAY_DO = /\b(?:may|can|must|cannot|can't)\s+(?:(?:not|never|only|now|also)\s+)*([a-z]+)\s+((?:[a-z][a-z-]*\s*)+)/i;
const PHRASE_END = /^(?:in|on|at|for|with|without|during|after|before|to|from|until|if|when|while|unless|and|or|by|of|as|than|over|under|inside|outside|per|every|again|themselves|freely)$/;
/** The word a phrase is about: "the walls in any colour" -> wall. */
const headOf = (phrase) => { const w = String(phrase).toLowerCase().trim().split(/\s+/), end = w.findIndex((x) => PHRASE_END.test(x)); const np = end < 0 ? w : w.slice(0, end); return np.length ? root(np[np.length - 1]) : null; };
/**
 * "Candles are not allowed in the rooms" and "Pets are allowed in the rooms", "may not paint the walls" and "can paint their fence":
 * a permission for one thing says nothing about another. The words may still be synonyms, so the rules stay out and the second reader decides.
 */
export function otherObject(oldText, newText) {
  const pair = (a, b) => !!a && !!b && a !== b && !roots(newText).has(a) && !roots(oldText).has(b);
  const a = String(oldText).match(ALLOWED), b = String(newText).match(ALLOWED);
  if (a && b) return pair(headOf(a[1]), headOf(b[1]));
  const c = String(oldText).match(MAY_DO), d = String(newText).match(MAY_DO);
  return !!c && !!d && root(c[1]) === root(d[1]) && pair(headOf(c[2]), headOf(d[2]));
}
const teamsIn = (t) => new Set([...String(t).toLowerCase().matchAll(/\b([a-z]+)\s+team\b/g)].map((m) => m[1]).filter((w) => !SMALL.has(w) && !/^(?:whole|entire|new|own|same|every|each|other)$/.test(w)));
/** A choice made "for the event team" does not bind the marketing team. */
export function otherTeam(oldText, newText) {
  const made = teamsIn((String(oldText).match(/\bfor\s+(?:the|our)\s+[a-z]+\s+team\b/i) || [''])[0]), now = teamsIn(newText);
  return made.size > 0 && now.size > 0 && !shared(made, now).length;
}
/** Plainly another thing: one ticket against a whole budget, "exit interviews" and "job interviews", "lost badges" and "lost keys". */
export function otherThing(oldText, newText) {
  // "The summer party budget is 6,000 euros" is not about what one ticket costs
  if (/\bbudget\b/i.test(oldText) && !/\bbudget\b/i.test(newText)) {
    const priced = String(newText).match(/^(?:the\s+|a\s+|each\s+)?([\w-]+)(?:\s+(?:for|to|at)\b[^.;]*?)?\s+costs?\b/i);
    if (priced && !roots(oldText).has(root(priced[1].toLowerCase()))) return true;
  }
  const at = String(oldText).search(VERBISH), nt = String(newText), at2 = nt.search(VERBISH);
  if (at < 0 || at2 <= 0) return false;
  // "Marketing emails" and "Invoice emails": same noun, another kind
  const tail = (x) => words(x).filter((w) => !SMALL.has(w)).map(root);
  const a = tail(String(oldText).slice(0, at)), b = tail(nt.slice(0, at2));
  if (a.length === 2 && b.length === 2 && a[1] === b[1] && a[0] !== b[0]) return true;
  // "Lost badges" and "lost keys": the same state, another thing
  return a.length === 2 && b.length === 2 && a[0] === b[0] && a[1] !== b[1] && STATE.test(String(oldText).slice(0, at)) && STATE.test(nt.slice(0, at2));
}

/** The new sentence stays inside what the decision allows: "at most twice a week" / "once a week", "weekdays only" / "Monday to Friday". */
export function respectsLimit(oldText, newText) {
  const o = String(oldText), n = String(newText);
  if (NEGATED.test(n) || coverage(o, n) < 0.4) return null;
  const a = perWeek(o), b = perWeek(n);
  if (a !== null && b !== null && /\b(?:at\s+most|no\s+more\s+than|maximum|up\s+to|limited\s+to)\b/i.test(o) && b <= a) return 'Happens no more often than the earlier decision allows.';
  const da = dayRange(o), db = dayRange(n);
  if (da.size && db.size && [...db].every((d) => da.has(d)) && (db.size === da.size || !/\bonly\b/i.test(n)) && !/\d/.test(n)) return 'Names days that the earlier decision allows.';
  const line = o.match(/\b(?:over|above|more\s+than|exceeding|at\s+most|up\s+to|no\s+more\s+than)\s+(\d+(?:\.\d+)?)\s*(kg|kilos?|tons?|tonnes?|km|miles?|metres?|meters?|litres?|liters?)\b/i);
  if (line) {
    const unit = line[2].toLowerCase().replace(/^kilos?$/, 'kg').replace(/s$/, '');
    const x = [...n.matchAll(/(\d+(?:\.\d+)?)\s*(kg|kilos?|tons?|tonnes?|km|miles?|metres?|meters?|litres?|liters?)\b/gi)].filter((m) => m[2].toLowerCase().replace(/^kilos?$/, 'kg').replace(/s$/, '') === unit);
    if (x.length && x.every((m) => Number(m[1]) <= Number(line[1])) && !/\b(?:over|above|more\s+than)\b/i.test(n)) return 'Stays within the amount in the earlier decision.';
  }
  return null;
}

export function sameSubject(oldText, newText, sim = 0) {
  if (otherThing(oldText, newText)) return false;
  const pa = String(oldText).match(BILLING), pb = String(newText).match(BILLING);
  const norm = (x) => x.toLowerCase().replace('yearly', 'annual');
  if (pa && pb && norm(pa[1]) !== norm(pb[1])) return false;
  // creating something and deleting it are different steps, each with its own number
  const birth = /\b(?:creat|open|activat|issu|set\s+up)\w*/i, end = /\b(?:delet|clos|remov|keep|kept|retain|retention|stor|archiv)\w*/i;
  if ((birth.test(oldText) && !end.test(oldText) && end.test(newText) && !birth.test(newText)) || (end.test(oldText) && !birth.test(oldText) && birth.test(newText) && !end.test(newText))) return false;
  const at = String(oldText).search(VERBISH);
  if (at < 0) return true;
  const lead = roots(String(oldText).slice(0, at));
  if (!lead.size || lead.size > 5) return true;
  const nt = String(newText);
  // One named person or company under a rule for everybody: "Employees may ... 20 days"  /  "Lena will ... 45 days"
  if (/^(?:all\s+)?(?:employees?|staff|everyone|customers?|partners?)\s*$/i.test(String(oldText).slice(0, at)) && /^[A-Z][a-z]+\s+(?:will|is|has|gets|works?)\b/.test(nt) && !/^(?:The|This|That|It|There|We|Our)\b/.test(nt)) return true;
  // "Support replies to Premium customers" and "Premium customers get a reply": turned around, and nearly the same meaning
  return shared(lead, roots(newText)).length > 0 || sim >= 0.85;
}

// ---- 3. using a named thing that was ruled out
const LEAVING = /\b(?:off|away\s+from|instead\s+of|rather\s+than|replac\w+|retir\w+|remov\w+|drop\w*|leav\w+|cancel\w*|decommission\w*|sunset\w*|migrat\w+\s+from|mov\w+\s+from|switch\w*\s+from|export\w*\s+from|unlike|than)\b/i;
const RULED_OUT = /(?:^|[;,.]\s*|\band\s+)((?:[A-Z][\w.]*)(?:\s+[A-Z][\w.]*){0,2})\s+(?:was|were|is|are|has\s+been)\s+(?:ruled\s+out|rejected|banned|prohibited|retired|discontinued|dropped)\b/g;

const RULED_OUT_ACTIVE = /\b(?:ruled\s+out|rejected|banned|dropped|retired|discontinued|decided\s+against)\s+((?:[A-Z][\w.]*)(?:\s+[A-Z][\w.]*){0,2})/g;
// "The team compared Notion and Coda last year", "We looked at Mural before choosing": weighing up an option is not using it.
export const WEIGHED = /\b(?:compared|evaluated|assessed|weighed|considered|looked\s+at|listened\s+to|tried\s+out)\b|\bbefore\s+(?:choosing|deciding|we\s+(?:chose|decided))\b/i;
export function usesRuledOut(oldText, newText) {
  if (NEGATED.test(newText) || LEAVING.test(newText) || WEIGHED.test(newText)) return null;
  for (const m of [...String(oldText).matchAll(RULED_OUT), ...String(oldText).matchAll(RULED_OUT_ACTIVE)]) {
    const name = m[1].trim();
    if (new RegExp(`\\bfrom\\s+(?:the\\s+)?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(newText)) continue;
    if (name.length < 3 || SMALL.has(name.toLowerCase())) continue;
    // "chose Sonos for the lobby music and ruled out Bose" says nothing about headphones: an unfamiliar name needs the same purpose
    const purpose = String(oldText).match(/\bfor\s+(?:the\s+|our\s+|all\s+)?([^,;.]+?)(?=\s+and\b|[,;.]|$)/i);
    if (purpose && m[0].trimEnd().endsWith(name) && !words(name).some((w) => KNOWN_OPTIONS.has(canonical(w))) && !shared(roots(purpose[1]), roots(newText)).length) continue;
    if (new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(newText)) return { reason: `Uses ${name}, which an earlier decision ruled out.`, name };
  }
  return null;
}

// ---- release on a day when releases are not allowed ("ship", "go live" and "deploy" are the same act; "release notes" is not one)
const RELEASE_ACT = /\b(?:(?:will|to|we|we'll|can|is|are|be|being|gets?)\s+(?:deploy|releas|ship|launch|roll(?:ed|ing)?\s+out|push)\w*|go(?:es|ing)?\s+live)\b/i;
export function releasesOnBlockedDay(oldText, newText, days) {
  return /^\s*(?:no|never)\b.*\b(?:deploy|releas|ship|launch)\w*/i.test(oldText) && RELEASE_ACT.test(newText) && !NEGATED.test(newText) && days.size > 0;
}

// ---- 4. numbers with a direction
const N = String.raw`\s+(?:of\s+)?(?:\$|€|£)?\s*(?:\d|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|ten\b|twelve\b|thirty\b|sixty\b|ninety\b)`;
const UPPER = new RegExp(String.raw`\b(?:capped\s+at|cap|up\s+to|at\s+most|no\s+more\s+than|not\s+exceed|maximum|max|limited\s+to|no\s+longer\s+than|within|under|below|less\s+than|fewer\s+than)${N}`, 'i');
const LOWER = new RegExp(String.raw`\b(?:at\s+least|minimum|min|no\s+less\s+than|not\s+less\s+than)${N}`, 'i');
const TRIGGER = new RegExp(String.raw`\b(?:above|over|more\s+than|exceeding|greater\s+than|beyond)${N}`, 'i');
export function boundOf(text) {
  const t = String(text || '');
  return TRIGGER.test(t) ? 'TRIGGER' : UPPER.test(t) ? 'UPPER' : LOWER.test(t) ? 'LOWER' : null;
}
const amount = (q) => q.days ?? q.value;
/** "Orders above 10,000 euros need two signatures" says nothing about an order of 900 euros. @returns {[object, object]|null} [line, smaller amount] */
export function belowTheLine(oldText, oldQs, newText, newQs) {
  const m = String(oldText || '').match(TRIGGER);
  if (!m || TRIGGER.test(String(newText || ''))) return null; // a new "above N" is a new line, not a case below it
  const from = m.index + m[0].length - 1, lead = parseFloat(String(oldText).slice(from).replace(/,(?=\d{3})/g, ''));
  const line = (oldQs || []).find((q) => q.value === lead || q.raw === lead) || null;
  if (!line) return null;
  const small = (newQs || []).find((q) => q.unit === line.unit && amount(q) <= amount(line));
  return small ? [line, small] : null;
}
const APPROVER = /\b(cfo|ceo|cto|coo|vp|director|finance|legal|security|manager|lead|board|head|owner)\b/gi;

const NUM = '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|sixty|ninety)', TIME_UNIT = '(?:second|minute|hour|day|week|month|year)s?';
const RHYTHM = new RegExp(`\\b(?:every|each)\\s+(?:${NUM}\\s+)?${TIME_UNIT}\\b`, 'i');
const SPAN = new RegExp(`\\bfor\\s+(?:up\\s+to\\s+|at\\s+least\\s+|only\\s+)?${NUM}\\s+${TIME_UNIT}\\b|\\b(?:lasts?|warranty|guarantee|valid)\\b`, 'i');
const HAPPENED = /\b(?:broke|failed|died|crashed|stopped\s+working|resigned|quit)\b[^.;]*\bafter\b/i;
/**
 * "Backups run every 6 days" is how often, "kept for 30 days" is how long: two measures of time, so different numbers prove nothing.
 * The same goes for something that simply happened ("the phone broke after eight months") next to a one-year warranty.
 */
export function otherMeasure(oldText, newText) {
  const a = String(oldText || ''), b = String(newText || '');
  if (RHYTHM.test(a) !== RHYTHM.test(b) && SPAN.test(a) !== SPAN.test(b)) return true;
  return HAPPENED.test(b) && !HAPPENED.test(a);
}

const REFUSES = /\b(?:declin|refus|reject|return|den(?:y|ied|ies)|turn(?:ed|s)?\s+down|not\s+(?:be\s+)?accept)\w*/i, ACCEPTS = /(?<!\bnot\s)(?<!\bnot\s+be\s)\b(?:accept|allow|approv|kept|took)\w*/i;
/**
 * Two amounts of the same kind that differ: is that really a clash?
 * @returns {'CLASH'|'FITS'|'DEPENDS'} FITS when the new amount respects the old rule; DEPENDS when only a person can tell
 */
export function amountsClash(oldText, oldQ, newText, newQ, { first = true } = {}) {
  // "Invoices over $10,000 require two signatures": "over" belongs to the money, not to the signatures
  const o = first || boundOf(oldText) !== 'TRIGGER' ? boundOf(oldText) : null, n = boundOf(newText);
  const smaller = amount(newQ) <= amount(oldQ);
  // "accepted for up to 24 months" and "refused after 12 months"; "above 50 euros must be declined" and "accepted a 200 euro gift"
  const flips = (REFUSES.test(oldText) && ACCEPTS.test(newText) && !REFUSES.test(newText)) || (ACCEPTS.test(oldText) && REFUSES.test(newText) && !REFUSES.test(oldText));
  if (flips && o === 'UPPER' && smaller && /\bafter\b/i.test(newText)) return 'CLASH';
  if (flips && o === 'TRIGGER' && !smaller) return 'CLASH';
  if (o && o === n) return 'CLASH'; // the rule itself was given another number
  if (o === 'UPPER' && !n) return smaller ? 'FITS' : 'CLASH';
  if (o === 'LOWER' && n !== 'UPPER') return smaller ? 'CLASH' : 'FITS';
  if (o === 'TRIGGER') {
    if (smaller) return 'FITS';
    const who = new Set([...String(oldText).matchAll(APPROVER)].map((m) => m[1].toLowerCase()));
    const named = [...String(newText).matchAll(APPROVER)].map((m) => m[1].toLowerCase());
    if (/\bwithout\b/i.test(newText)) return 'CLASH';
    if (named.some((x) => who.has(x))) return 'FITS'; // it went to the person the rule names
    return named.length ? 'CLASH' : 'DEPENDS';
  }
  return 'CLASH';
}
