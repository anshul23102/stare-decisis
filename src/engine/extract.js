// Decision extraction: turns ADF blocks or plain text into structured decision
// candidates. Native Confluence decision items are high confidence; free-text
// statements are matched with a pattern grammar and scored.
//
// A decision candidate:
// {
//   statement,           // the sentence, trimmed
//   polarity,            // +1 = adopt/do, -1 = reject/stop/don't
//   chosen: [optionKey], // what was picked ("postgres")
//   rejected: [optionKey],// what was ruled out ("mongo")
//   subjectTerms,        // content terms describing what the decision is about
//   confidence,          // 0..1
//   source: 'native'|'pattern',
//   evidence: { text, heading }
// }

import { readDocument } from './structure.js';
import { extractFacets } from './facets.js';
import { sentences, terms, optionKey, quantities, KNOWN_OPTIONS } from './text.js';

// Cue phrases. Order matters: more specific first. Each yields polarity and a
// capture group for the object of the decision.
// Actors that can make decisions: we / the team / a named group / a role / a person.
const ACTOR = String.raw`(?:we|the\s+team|team|everyone|leadership|management|engineering|product|design|legal|finance|hr|ops|security|sales|marketing|support|it|the\s+board|the\s+(?:cfo|ceo|cto|coo|vp|director|head)(?:\s+of\s+\w+)?|(?:cfo|ceo|cto|coo)|the\s+(?:[\w-]+\s+){0,2}(?:committee|council|board|group|team|guild|leads?|squad|org|ward|department|panel))`;
const A = (s) => new RegExp(s.replace(/ACTOR/g, ACTOR), 'i');

// Guards for the loose cues. Narrative prose ("the idea ... is not new and was rejected in 2005") matches them with an unbounded
// subject; real decisions have a short, specific one. See eval/stress-peps.mjs.
// reStructuredText / wiki markup roles (:pep:`8107`) mean the text is documentation about something, not a decision.
const MARKUP_ROLE = /:[a-z]{2,12}:`/i;
// "was set / changed / updated" is a decision only when it says to what ("the limit was set to 500"), not "was set with release 2.0".
const WEAK_PASSIVE = /\b(?:has\s+been|have\s+been|was|were|got|is\s+now)\s+(?:set|changed|updated)\b(?!\s+(?:to|and\s+approved))/i;
// Documentation about the document itself ("we will use the term X", "for brevity, we use Y in the examples"), history stated as fact
// ("were deprecated since then"), parentheticals, and code are not decisions.
const DOC_META = /\b(?:the\s+term|for\s+brevity|throughout|in\s+(?:this|the)\s+(?:document|section|pep|specification|examples?)|in\s+(?:code\s+)?examples?|to\s+mean)\b/i;
const HISTORY_FACT = /\b(?:deprecated|retired|rejected|removed)\b[^.;]*\b(?:since\s+\S|for\s+(?:several|many|a\s+few)\s)/i;
const CODEY = /[A-Za-z_]\w*(?:\.\w+)+\s*=\s*\S|\bprint\s+['"]|\bsys\.std/;
const FUNCTION_END = /\b(?:the|a|an|any|of|to|in|and|or|for|with|no|more|these|those|minor|pull|wording)\s*$/i;
const wordCount = (x) => String(x || '').trim().split(/\s+/).filter(Boolean).length;
const CLAUSEY = /[,;:()]|\s[-–—]\s|\b(?:that|which|because|since|although|while|whereas|however|but|after|before|when|if|where)\b/i;
const DEMONSTRATIVE = /^\s*(?:this|these|that|those|it|its|the\s+following|the\s+idea|the\s+reason|the\s+problem)\b/i;
// A leading label ("Quality sign-off: torque spec ...") is not part of the subject.
const stripLabel = (x) => String(x || '').replace(/^[^:]{1,40}:\s+/, '');
const shortSubject = (subject, max = 6) => { const sub = stripLabel(subject); return wordCount(sub) <= max && !CLAUSEY.test(sub); };
const proseDocument = /\b(?:this|the|current)\s+(?:pep|proposal|document|rfc|spec(?:ification)?|patch|change|implementation)\b/i;

const CUES = [
  // explicit labels ("Decision:", "Agreed with Priya:", "Final call from X:", "Signed off by Y:")
  { re: /^\s*(?:final\s+)?decision(?:\s+\([^)]*\))?\s*(?::|\s[-–]\s)\s*(.+)$/i, pol: +1, w: 0.95 },
  { re: /^\s*(?:status\s*:\s*accepted\.?|adr[-\s]?\d+\s*:|resolution|locked\s+in|settled|approved|decision\s+recorded|final|ruling|per\s+(?:today'?s|the|this\s+week'?s)\s+[\w\s-]{2,30}?|agreed\s+in\s+[\w\s-]{2,30}?|consensus\s+reached|moving\s+forward|confirmed)\s*[:,\-–]\s*(.{4,})$/i, pol: +1, w: 0.85 },
  { re: /^\s*(?:decided|resolved|outcome|agreed(?:\s+with\s+[^:]{1,60})?|conclusion|consensus|ruling|verdict|ok,?\s+final\s+answer|final\s+(?:call|answer|word)(?:\s+from\s+[^:]{1,60})?|(?:signed\s+off|approved|ratified)\s+by\s+[^:]{1,60})\s*[:\-–]\s*(.+)$/i, pol: +1, w: 0.9 },
  { re: /^([^:]{3,60}?)\s+(?:approved|agreed|decided|ratified|signed\s+off|adopted)\s*[:\-–]\s*(.+)$/i, pol: +1, w: 0.85, obj: (m) => `${m[1]} ${m[2]}` },
  // "X is now Y" / "X now require(s) Y" / "X changes to Y" / "X goes A instead of B" / "X moves from A to B"
  { re: /^(.+?)\s+(?:is|are)\s+now\s+(.+)$/i, pol: +1, w: 0.75, obj: (m) => m[2] },
  { re: /^(.+?)\s+now\s+(?:require|requires|need|needs|must|go(?:es)?|run|runs)\s+(.+)$/i, pol: +1, w: 0.75, obj: (m) => m[2] },
  { re: /^(.+?)\s+(?:changes|switches|goes|moves|shifts)\s+(?:back\s+)?(?:from\s+(.+?)\s+)?to\s+(.+)$/i, pol: +1, w: 0.75, guard: (m, sent) => shortSubject(m[1]) && !DEMONSTRATIVE.test(m[1]) && !FUNCTION_END.test(m[1]) && sent.length <= 180, obj: (m) => (m[2] ? `${m[3]} over ${m[2]}` : m[3]) },
  { re: /^(.+?)\s+(?:goes|moves|switches)\s+(\S+(?:\s+\S+)?)\s+instead\s+of\s+(.+)$/i, pol: +1, w: 0.75, obj: (m) => `${m[2]} over ${m[3]}` },
  { re: /^(.+?)\s+(?:will\s+be|is|are)\s+capped\s+at\s+(.+)$/i, pol: +1, w: 0.75, obj: (m) => `${m[1]} ${m[2]}` },
  { re: /\b(?:resolved|ruled|determined)\s+that\s+(.+)/i, pol: +1, w: 0.85 },
  { re: /\b(?:going|we\s+are\s+going)\s+(?:with|w\/)\s+(.+)/i, pol: +1, w: 0.75 },
  { re: A(String.raw`\bACTOR\s+(?:picked|selected|chose|adopted|adopt|approved)\s+(.+)`), pol: +1, w: 0.85 },
  { re: /^(.+?)\s+(?:will|shall)\s+(?:drop|stop|discontinue|end|cut)\s+(.+?)(?:\s+(?:entirely|completely))?(?:\s+and\s+(?:reallocate|move|shift)\s+it\s+to\s+(.+))?$/i, pol: +1, w: 0.75, obj: (m) => (m[3] ? `${m[3]} over ${m[2]}` : `no ${m[2]}`) },
  { re: /;\s*(?:signed\s+off|approved|agreed|confirmed)\s+by\s+.+$/i, pol: +1, w: 0.8, obj: (m) => m.input.replace(/;\s*(?:signed\s+off|approved|agreed|confirmed)\s+by\s+.+$/i, '') },
  { re: /\s[-–—]\s*(?:finance|legal|hr|ops|security|leadership|product|management|the\s+\w+\s+team)\s+(?:confirmed|approved|signed\s+off|agreed)\b.*$/i, pol: +1, w: 0.8, obj: (m) => m.input.replace(/\s[-–—]\s*.+$/, '') },
  // rejection forms
  { re: A(String.raw`\bACTOR\s+(?:have\s+|has\s+)?(?:decided|agreed|voted)\s+(?:not\s+to|against)\s+(.+)`), pol: -1, w: 0.9 },
  { re: A(String.raw`\bACTOR\s+(?:are|is)\s+not\s+going\s+to\s+(.+)`), pol: -1, w: 0.85 },
  { re: A(String.raw`\bACTOR\s+(?:won't|will\s+not|will\s+no\s+longer|shall\s+not|must\s+not|do\s+not|don't|never)\s+(?:use|adopt|support|allow|accept|ship|build|do|run|deploy|go\s+with|offer|fund|hire|approve)\s+(.+)`), pol: -1, w: 0.8 },
  { re: A(String.raw`\bACTOR\s+(?:have\s+|has\s+)?(?:rejected|ruled\s+out|dropped|deprecated|sunset|banned|abandoned|cancelled|canceled|killed|vetoed|declined)\s+(.+)`), pol: -1, w: 0.85 },
  { re: A(String.raw`\bACTOR\s+(?:are|is|will\s+be)\s+(?:dropping|sunsetting|deprecating|retiring|removing|ending)\s+(?:support\s+for\s+)?(.+)`), pol: -1, w: 0.85 },
  { re: A(String.raw`\bACTOR\s+(?:have\s+|has\s+)?decided\s+to\s+(?:sunset|deprecate|retire|drop|remove|end|stop|cancel|discontinue)\s+(.+)`), pol: -1, w: 0.9 },
  { re: /\b(?:stop|stopped|no\s+longer)\s+(?:using|doing|supporting|running|accepting|offering)\s+(.+)/i, pol: -1, w: 0.7 },
  { re: /(?:^|;\s*)([^;]+?)\s+(?:has\s+been|have\s+been|was|were|is|are)\s+(?:rejected|ruled\s+out|cancelled|canceled|deprecated|banned|vetoed|discontinued|retired|decommissioned|sunset)\b/i, pol: -1, w: 0.85, guard: (m, sent) => shortSubject(m[1]) && !DEMONSTRATIVE.test(m[1]) && !proseDocument.test(m[1]) && !HISTORY_FACT.test(sent) && sent.length <= 160 },
  // adoption: trailing "..., the team decided." / "..., as agreed with sales on Tuesday."
  { re: A(String.raw`^(.{6,}?),?\s+ACTOR\s+(?:has\s+|have\s+)?(?:decided|agreed|approved)\s*$`), pol: +1, w: 0.8 },
  { re: /^(.{6,}?),?\s+as\s+(?:agreed|decided|approved)\b.*$/i, pol: +1, w: 0.85 },
  // adoption: "X replaces Y" / "X will replace Y"
  { re: /^(?!(?:we|the\s+team|team)\s)(?:the\s+)?(.+?)\s+(?:replaces|will\s+replace|is\s+replacing|supersedes|(?:has\s+been|was|is)\s+chosen\s+to\s+replace)\s+(.+)$/i, pol: +1, w: 0.8, guard: (m, sent) => shortSubject(m[1], 5) && !DEMONSTRATIVE.test(m[1]) && !proseDocument.test(m[1]) && !/\bpep\b/i.test(sent) && sent.length <= 170, obj: (m) => `${m[1]} over ${m[2]}` },
  // adoption: passive "X was chosen / selected / approved (as Y) (over Z)"
  { re: /^(?:the\s+)?(.+?)\s+(?:has\s+been|have\s+been|was|were|got|is\s+now)\s+(?!chosen\s+to\s+replace)(?:chosen|selected|picked|approved|adopted|agreed|mandated|confirmed|standardi[sz]ed|set|changed|updated(?:\s+and\s+approved)?|signed\s+off)\b\s*(.*)$/i,
    pol: +1, w: 0.85, guard: (m, sent) => { const sub = m[1].split(/;\s*/).pop(); if (WEAK_PASSIVE.test(sent)) return false; return shortSubject(sub, 7) && (!DEMONSTRATIVE.test(sub) || m[1].includes(';')) && !proseDocument.test(sub) && sent.length <= 200; }, obj: (m) => `${m[1]} ${/^(?:over|instead\s+of|rather\s+than|replacing)\b/i.test(m[2]) ? m[2] : ''}` },
  { re: /\b(?:the\s+)?(?:vendor\s+evaluation|evaluation|rfp|bake-?off|spike|review)\s+(?:is|was|has\s+been)\s+(?:closed|complete|done|finished)\b[^,;]*[,;]?\s*(?:and\s+)?(.+)/i, pol: +1, w: 0.85 },
  { re: A(String.raw`\bACTOR\s+(?:will\s+|are\s+going\s+to\s+|plan\s+to\s+)?((?:replace|replacing)\s+.+\s+with\s+.+)`), pol: +1, w: 0.8 },
  // adoption: move/switch from X to Y (also "off X onto Y")
  { re: A(String.raw`\bACTOR\s+(?:are|is|will(?:\s+be)?|have|has)?\s*((?:moving|migrating|switching|moved|migrated|switched|move|migrate|switch)\s+(?:.+?\s+)?(?:from|off)\s+.+?\s+(?:to|onto)\s+.+)`), pol: +1, w: 0.85 },
  // adoption: actor approved / signed off on / ratified / mandated X
  { re: A(String.raw`\bACTOR\s+(?:has\s+|have\s+)?(?:approved|signed\s+off\s+on|signed\s+off|ratified|mandated|green-?lit|greenlit|endorsed)\s+(.+)`), pol: +1, w: 0.85 },
  { re: /\bconsensus\s+(?:in\s+the\s+\w+\s+)?(?:was|is)\s+(?:to\s+|that\s+)?(.+)/i, pol: +1, w: 0.8 },
  // adoption: decided / agreed / chose
  { re: A(String.raw`\bACTOR\s+(?:have\s+|has\s+)?(?:decided|agreed|chose|chosen|opted|settled|voted)\s+(?:to\s+|on\s+|for\s+|that\s+|with\s+[\w\s]{1,40}?\s+that\s+)?(.+)`), pol: +1, w: 0.9 },
  { re: A(String.raw`\bACTOR\s+(?:are|is|will\s+be)\s+(?:going\s+with|going\s+to\s+(?:use|adopt|run|move\s+to|switch\s+to)|moving\s+to|switching\s+to|migrating\s+to|standardi[sz]ing\s+on|adopting|keeping|sticking\s+with|rolling\s+out)\s+(.+)`), pol: +1, w: 0.8 },
  { re: A(String.raw`\bACTOR\s+(?:are|is|will\s+be)\s+(switching|moving|changing)\s+(.+?\s+to\s+.+)`), pol: +1, w: 0.75, obj: (m) => m[2].replace(/^.+?\s+to\s+/i, '') },
  { re: A(String.raw`\bACTOR\s+will\s+(?:move|migrate|switch)\s+.*?\s+(?:to|onto)\s+(.+)`), pol: +1, w: 0.75 },
  { re: A(String.raw`\bACTOR\s+will\s+(?:use|adopt|standardi[sz]e\s+on|go\s+with|move\s+to|switch\s+to|migrate\s+to|run|deploy\s+(?:on|to)|ship|keep|require|enforce|offer)\s+(.+)`), pol: +1, w: 0.7, guard: (m, sent) => !DOC_META.test(sent) },
  { re: /\b(?:going\s+forward|from\s+now\s+on|effective\s+immediately)[, ]+(.+)/i, pol: +1, w: 0.65 },
  { re: /^(.+?)\s+(?:will|must|shall)\s+(?:now\s+)?(?:be\s+)?(?:managed|handled|hosted|built|written|approved|required|mandatory|owned)\b.*?(?:going\s+forward|from\s+now\s+on|exclusively|effective)/i, pol: +1, w: 0.7, obj: (m) => m[0] },
  { re: /^(?!(?:we|i|you|they)\s)(.+?)\s+(?:will|must|shall)\s+(?:go\s+through|run\s+on|use|live\s+in|be\s+(?:hosted|built|written|stored|managed|deployed|handled)\s+(?:on|in|with|through|by))\s+(.+)$/i, pol: +1, w: 0.6, guard: (m, sent) => shortSubject(m[1], 5) && !DEMONSTRATIVE.test(m[1]) && !proseDocument.test(m[1]) && sent.length <= 160, obj: (m) => m[2] },
  { re: /\blet'?s\s+(?:go\s+with|use|stick\s+with|move\s+to|switch\s+to)\s+(.+)/i, pol: +1, w: 0.6 },
];

// "X over Y", "X instead of Y", "X rather than Y", "X, not Y"
const ALTERNATIVE = /^(.*?)\s+(?:over|instead\s+of|rather\s+than|in\s+favou?r\s+of|vs\.?|versus|,\s*not)\s+(.+)$/i;
// "replace Y with X", "move from Y to X", "migrate off Y to X"
const REPLACE = /\b(?:replace|replacing)\s+(.+?)\s+with\s+(.+)/i;
const FROM_TO = /\b(?:from|off)\s+(.+?)\s+(?:to|onto)\s+(.+)/i;

const HEDGES = /\b(?:(?<!\b(?:employees?|staff|everyone|anyone|contractors?|interns?|managers?|members?|customers?|partners?|teams)\s)(?-i:may)|if|when|whenever|hypothetically|if\s+we|unless|probably|nothing'?s\s+final|not\s+final|would|option\s+[a-z0-9]\b|maybe|perhaps|might|could|consider|considering|proposal|propose|proposed|suggest|should we|what if|tbd|to be decided|open question|\?)/i;

function clean(s) {
  return s.replace(/[.;!]+$/, '').replace(/\s+/g, ' ').trim();
}

function splitOptions(phrase) {
  return phrase
    .split(/\s*(?:,|\band\b|\bor\b|\/)\s*/i)
    .map(optionKey)
    .filter(Boolean)
    .slice(0, 4);
}

/** Parse the object of a decision into chosen / rejected options. */
const NEG_CLAUSE = /(?:^|[;,]|\band\b|\bbut\b)\s*(?:no\s+(?:new\s+|more\s+)?|not\s+|retire\s+|retiring\s+|drop\s+|dropping\s+|deprecate\s+|deprecating\s+|stop\s+using\s+|sunset\s+|remove\s+|phase\s+out\s+|move\s+(?:away\s+)?off\s+)(?:the\s+)?([^;,.]+)/gi;
const REVERSAL_VERB = /^(?:revers(?:e|ing)|revert(?:ing)?|roll(?:ing)?\s+back|scrap(?:ping)?|undo(?:ing)?|abolish(?:ing)?|end(?:ing)?|cancel(?:l?ing)?|freez(?:e|ing))\s+(?:the\s+)?/i;

export function parseOptions(object, polarity) {
  let obj = clean(object).replace(/^(?:we|the\s+team|team)\s+(?:are|is|will|have|has)?\s*(?:be\s+)?/i, '').replace(/^(?:to|on|for|that|with|use|using|adopt|the)\s+/i, '');
  if (REVERSAL_VERB.test(obj)) { polarity = -polarity; obj = obj.replace(REVERSAL_VERB, ''); }
  let chosen = [], rejected = [];
  // Pull negative sub-clauses ("...; no new Angular code", "... and retire Jenkins") into rejected.
  const negs = [];
  obj = obj.replace(NEG_CLAUSE, (_, x) => { negs.push(optionKey(cut(x))); return ' '; }).trim();
  const done = (r) => {
    const res = polarity < 0 ? { chosen: [], rejected: [...r.chosen, ...r.rejected] } : r;
    res.rejected = [...new Set([...res.rejected, ...negs.filter(Boolean)])];
    return res;
  };
  if (!obj) return { ...done({ chosen: [], rejected: [] }), polarity };

  let m = obj.match(REPLACE);
  if (m) {
    rejected = splitOptions(m[1]);
    chosen = splitOptions(cut(m[2]));
  } else if ((m = obj.match(FROM_TO))) {
    rejected = splitOptions(m[1]);
    chosen = splitOptions(cut(m[2]));
  } else if ((m = obj.match(ALTERNATIVE))) {
    chosen = splitOptions(cutLeft(m[1]));
    rejected = splitOptions(cut(m[2]));
  } else {
    chosen = [optionKey(cut(obj))].filter(Boolean);
  }
  return { ...done({ chosen, rejected }), polarity };
}

// Trim trailing clauses ("because ...", "for the billing service", "by Q3").
function cut(s) {
  return s.split(/\s+(?:because|since|as|so\s+that|due\s+to|for\s+now|until|by\s+q\d|by\s+\d|starting|from\s+q\d|effective|after|before|which|who|where|when|unless|except|across|going\s+forward|through|on\s+the|for\s+(?:the|all|our)|in\s+(?:the|all|our)|within)\b/i)[0];
}
// For the left side of "X over Y": keep the last noun-ish chunk ("use Postgres" -> "Postgres").
function cutLeft(s) {
  const parts = s.split(/\s+(?:use|using|adopt|with|on|to)\s+/i);
  return parts[parts.length - 1];
}

/** Extract decision candidates from one sentence. */
const CONTRACTIONS = [[/\bwe've\b/gi, 'we have'], [/\bwe're\b/gi, 'we are'], [/\bwe'll\b/gi, 'we will'],
  [/\bwon't\b/gi, 'will not'], [/\bdon't\b/gi, 'do not'], [/\bthey've\b/gi, 'they have'], [/\bit's\b/gi, 'it is'],
  [/[’‘]/g, "'"]];
// Filler adverbs between the auxiliary and the verb ("we have now decided", "we have formally approved") carry no
// meaning for the decision, but they stop the cue grammar from matching.
const FILLER_AFTER_AUX = /\b(have|has|had|will|are|is)\s+(?:(?:now|just|also|all|finally|formally|officially|unanimously|already|jointly|collectively|ultimately|definitively)\s+)+/gi;
// "Newsletters go out monthly": the verb, not the language. Go the language is written with a capital, or as golang.
function dropVerbGo(sentence, ...lists) {
  if (/\bG[oO]\b|\b[Gg]olang\b|\b(?:in|to|use|using|over|chose|adopt)\s+go\b(?!\s+(?:out|live|to|through|back|ahead|with|into|up|down))/.test(sentence)) return;
  for (const l of lists) for (let i = l.length - 1; i >= 0; i--) if (l[i] === 'go') l.splice(i, 1);
}

function normalize(s) {
  let t = s;
  for (const [re, rep] of CONTRACTIONS) t = t.replace(re, rep);
  return t.replace(FILLER_AFTER_AUX, '$1 ');
}
// Help-centre and how-to text addresses the reader; team decisions don't. Skip second-person and
// instructional sentences unless they are explicit decision items.
export const INSTRUCTIONAL = /\b(?:you|your|yours|you're|you've|you'll|you'd)\b|\bgo\s+to\s+(?:the\s+)?[A-Z]|^\s*(?:if|when|once|click|tap|select|choose|learn|make\s+sure|note|please|by\s+\w+ing|don't|do\s+not|this\s+(?:helps|lets|is|will|acts|replaces)|it'll|it\s+will|learn\b|these\s+are|it's|here's|go\s+to|open|enter|set\s+it|then\s+go|to\s+do\s+so)\b/i;
// "You have 30 days to hand in the report" is a rule told to the reader; "Click Save when you are done" is a step in a manual.
const TO_READER = /\b(?:you|your|you're|you'll)\b/i;
const STEP = /^\s*(?:if|when|once|click|tap|select|choose|learn|make\s+sure|note|by\s+\w+ing|this\s+(?:helps|lets|is|will|acts|replaces)|it'll|it\s+will|these\s+are|it's|here's|go\s+to|open|enter|set\s+it|then|to\s+do\s+so|see|use|type|add|drag|press|try)\b|\b(?:click|button|menu|tab|screen|sidebar|dropdown|checkbox|toolbar|template|cursor|panel|dialog|settings|icon|tutorial|macro|link)\b|\bgo\s+to\s+(?:the\s+)?[A-Z]|\byou\s+(?:want|see|like|wish|think|know|need\s+help)\b/i;
export const ruleForReader = (s) => TO_READER.test(s) && !STEP.test(s);
// Reported speech is not our decision: customer quotes, "X said ...", text in quotation marks.
const HISTORICAL = /^\s*(?:last|in)\s+(?:year|quarter|month|20\d\d)\b|\bback\s+in\s+20\d\d\b/i;
const REPORTED = /\b(?:vendor|customer|client|partner|they|he|she|analyst)s?\s+(?:said|says|told\s+us|mentioned|claimed)\b|^\s*(?:customer|client|user|prospect)s?\s+(?:quote|said|says|feedback|wrote)\b|^\s*["“]|\b(?:said|says|told\s+us|wrote)\s*[:,]?\s*["“]/i;

export function extractFromSentence(sentence, { native = false, heading = '', allowHedged = false } = {}) {
  const s = clean(normalize(sentence));
  if (s.length < 8 || s.length > 400) return null;
  if (!native && (REPORTED.test(s) || HISTORICAL.test(s) || INSTRUCTIONAL.test(s) || MARKUP_ROLE.test(s) || CODEY.test(s) || /^\s*\(/.test(s))) return null;

  // "Agreed in the engineering leads sync." says where something was decided, not what.
  if (/^(?:agreed|decided|approved|discussed|confirmed)\s+(?:in|at|by|during)\s+[^:;]*$/i.test(s) && !/\b(?:to|that)\b/i.test(s)) return null;

  for (const cue of (native && s.includes(';') ? [] : CUES)) {
    const m = s.match(cue.re);
    if (!m) continue;
    if (cue.guard && !cue.guard(m, s)) continue;
    const object = cue.obj ? cue.obj(m) : m[1];
    if (!object || object.trim().length < 2) continue;
    const hedged = HEDGES.test(s);
    if (hedged && !native && !allowHedged) return null;
    const { chosen, rejected, polarity } = parseOptions(object, cue.pol);
    dropVerbGo(s, chosen, rejected);
    const subjectTerms = [...new Set(terms(`${heading} ${s}`))].slice(0, 16);
    if (!chosen.length && !rejected.length) continue;
    return {
      statement: s,
      polarity,
      chosen,
      rejected,
      subjectTerms,
      confidence: native ? Math.max(0.95, cue.w) : cue.w,
      source: native ? 'native' : 'pattern',
      ...(hedged && allowHedged ? { hedged: true } : {}),
      cue: CUES.indexOf(cue),
      quantities: quantities(s),
      facets: extractFacets(s),
      evidence: { text: s, heading },
    };
  }

  if (native) {
    // Native decision items are decisions even without a cue phrase:
    // "Postgres for the billing service" / "No Friday deploys" / "Backups are retained for 35 days".
    // Split clauses so "Okta for SSO; Azure AD was ruled out" yields chosen okta, rejected azure-ad.
    const clauses = s.split(/\s*;\s*/);
    let polarity = +1;
    const chosen = [], rejected = [];
    clauses.forEach((cl, i) => {
      const negPassive = cl.match(/^(.+?)\s+(?:was|were|is|are|has\s+been)\s+(?:ruled\s+out|rejected|discontinued|banned|not\s+allowed|prohibited|dropped|deprecated|retired|decommissioned|sunset|replaced)\b/i);
      if (negPassive) { rejected.push(optionKey(negPassive[1])); return; }
      const neg = /^\s*(?:no|never|don't|do\s+not|stop|avoid|ban)\b|\b(?:does|do|is|are|will|can)\s+not\b|\bnot\s+allowed\b/i.test(cl);
      // Only named options become options; other words stay in the subject.
      const named = terms(cl).filter((t) => KNOWN_OPTIONS.has(t));
      if (neg) {
        rejected.push(...(named.length ? named : [optionKey(cut(cl.replace(/^\s*(?:no|never|don't|do\s+not|stop|avoid|ban)\s+/i, '')))]));
        if (i === 0 && !named.length) polarity = -1;
      } else chosen.push(...named);
    });
    dropVerbGo(s, chosen, rejected);
    return {
      statement: s,
      polarity,
      chosen: [...new Set(chosen)].filter(Boolean),
      rejected: [...new Set(rejected)].filter(Boolean),
      subjectTerms: [...new Set(terms(`${heading} ${s}`))].slice(0, 20),
      confidence: 0.95,
      quantities: quantities(s),
      facets: extractFacets(s),
      source: 'native',
      evidence: { text: s, heading },
    };
  }
  return null;
}

/**
 * Extract decisions from an ADF document or plain text.
 * @param {object|string} body ADF object/JSON string, or plain text when opts.plain
 * @returns {object[]} decision candidates (deduplicated by statement)
 */
export function extractDecisions(body, { plain = false, native = false, title = '' } = {}) {
  const doc = plain ? null : readDocument(body, { title });
  const page = doc?.page;
  // A page that says it is rejected, deprecated or superseded no longer states anything in force, and a
  // proposal has not been decided yet. Neither belongs in the ledger.
  if (page && (page.state === 'INACTIVE' || page.state === 'PROPOSED')) return [];
  const blocks = plain
    ? sentences(body).map((text) => ({ kind: native ? 'decision' : 'text', text, heading: '' }))
    : doc.blocks;
  const seen = new Set();
  const out = [];
  for (const b of blocks) {
    if (b.isHeading) continue;
    const section = b.kind !== 'decision' && !plain ? sectionKind(b.heading) : null;
    if (b.kind === 'decision' || section) {
      if (b.state && b.state !== 'DECIDED') continue;
      // Text under a "Decisions" heading is only trusted when it reads like a statement:
      // not a question, not an instruction to the reader, and not a fragment.
      const minWords = section === 'strong' ? 3 : 5;
      if (section && (/\?\s*$/.test(b.text) || INSTRUCTIONAL.test(b.text) || HEDGES.test(b.text) || b.text.split(/\s+/).length < minWords)) continue;
      const d = extractFromSentence(b.text, { native: true, heading: b.heading });
      if (d && !seen.has(d.statement)) {
        seen.add(d.statement);
        const owner = b.structured ? b.mentions?.[0] || page?.primaryOwner || page?.owners?.[0] : null;
        out.push({
          ...d, localId: b.localId, mentions: b.mentions,
          ...(owner?.accountId ? { ownerAccountId: owner.accountId } : {}),
          ...((b.decidedAt || page?.decidedAt) ? { decidedAt: b.decidedAt || page.decidedAt } : {}),
        });
      }
      continue;
    }
    for (const sent of sentences(b.text)) {
      const d = extractFromSentence(sent, { heading: b.heading });
      if (d && !seen.has(d.statement)) {
        seen.add(d.statement);
        out.push({ ...d, mentions: b.mentions });
      }
    }
  }
  return out;
}

// Headings under which plain sentences are treated as decisions. "strong" ones are the labelled slot of a
// decision template (Outcome, Decision, Resolution), where short statements such as "Use PostgreSQL" are normal.
const STRONG_HEADING = /^\W*(?:(?:final\s+)?decisions?(?:\s+(?:outcome|log|record|made|taken))?|outcome|what\s+we\s+decided|we\s+decided|verdict)\W*$/i;
// Not "conclusion" (articles end with one) and not "resolution" (postmortems describe how an incident was fixed).
const DECISION_HEADING = /\b(?:decisions?(?!-)|decision\s+(?:outcome|log|record)|what\s+we\s+decided|agreed(?:\s+(?:items|upon|outcomes?))?)\b/i;
function sectionKind(heading) {
  if (!heading) return null;
  if (STRONG_HEADING.test(heading)) return 'strong';
  return DECISION_HEADING.test(heading) ? 'normal' : null;
}

/**
 * Statements to check against the ledger. A guardrail must catch any sentence
 * that contradicts an active decision, not only sentences phrased as decisions,
 * so every sentence is parsed; cue-phrased decisions keep their higher confidence.
 */
/**
 * Statements worth checking against the ledger. With `includeHedged` (an explicit "check this draft", never page scanning),
 * tentative sentences ("we should probably...") are compared too and marked `hedged`, so they can only ever be shown as
 * lower-confidence hints, not as warnings.
 */
export function checkableStatements(body, { plain = false, title = '', includeHedged = false } = {}) {
  const doc = plain ? null : readDocument(body, { title });
  if (doc?.page.state === 'INACTIVE') return []; // obsolete content must not raise warnings
  const decided = extractDecisions(body, { plain, title });
  const seen = new Set(decided.map((d) => d.statement));
  const blocks = plain
    ? sentences(body).map((text) => ({ text, heading: '' }))
    : doc.blocks.filter((b) => !b.isHeading && b.state !== 'INACTIVE');
  const extra = [];
  for (const b of blocks) {
    for (const sent of sentences(b.text)) {
      const d = extractFromSentence(sent, { native: true, heading: b.heading });
      if (!d || seen.has(d.statement)) continue;
      if (/\?\s*$/.test(sent) || REPORTED.test(sent)) continue;
      const toReader = INSTRUCTIONAL.test(sent);
      // Pages are full of how-to steps, so a scan skips them. When somebody asks about a sentence, the second reader may still look at it
      // ("All tips go to the restaurant owner" only resembles an instruction); no rule raises a firm warning on it.
      if (toReader && !includeHedged && !ruleForReader(sent)) continue;
      const hedged = HEDGES.test(sent);
      if (hedged && !includeHedged) continue;
      seen.add(d.statement);
      extra.push({ ...d, source: 'statement', confidence: hedged ? 0.5 : 0.7, ...(hedged ? { hedged: true } : {}), ...(toReader ? { toReader: true } : {}) });
    }
  }
  return [...decided, ...extra];
}
