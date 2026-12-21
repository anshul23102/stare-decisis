// Robustness fuzz: hostile and malformed inputs through the whole reading path. Every input must finish quickly and must not throw
// (or, if it throws, must be reported). Run: node eval/fuzz.mjs
import { extractDecisions, checkableStatements } from '../src/engine/extract.js';
import { readDocument } from '../src/engine/structure.js';
import { findConflicts, LedgerIndex } from '../src/engine/conflict.js';
import { extractFacets } from '../src/engine/facets.js';

const LIMIT_MS = 500; // a single input must never take longer than this
const rep = (s, n) => s.repeat(n);
const t = (text) => ({ type: 'text', text });
const para = (text) => ({ type: 'paragraph', content: [t(text)] });
const doc = (...c) => ({ type: 'doc', version: 1, content: c });
const nest = (d) => { let n = para('We decided to use PostgreSQL for billing.'); for (let i = 0; i < d; i++) n = { type: 'panel', attrs: { panelType: 'info' }, content: [n] }; return doc(n); };

const strings = {
  'long single word': rep('a', 100000),
  'long spaced words': rep('word ', 40000),
  'decision cue then filler': 'We decided to ' + rep('use very large amounts of ', 2000),
  'cue with repeated "and"': 'We decided ' + rep('and ', 5000) + 'to use Postgres',
  'repeated "the"': 'The ' + rep('the ', 5000) + 'was chosen',
  'repeated "was"': 'It ' + rep('was ', 5000) + 'rejected',
  'comma soup': rep('a, ', 8000) + 'was rejected',
  'semicolon soup': rep('x; ', 8000) + 'signed off by legal',
  'near-miss passive': rep('The thing has been ', 800) + 'x',
  'over/instead alternation': rep('A over B instead of ', 800),
  'replace chain': rep('replace X with Y and ', 800),
  'parens': rep('(', 5000) + 'We decided to use Okta' + rep(')', 5000),
  'colons': rep('a: ', 6000) + 'Decision: use Okta',
  'digits and units': rep('1 day 2 weeks ', 5000),
  'dates': rep('31 March 2027 until Q3 2027 ', 2000),
  'unicode mix': rep('決定した はい решение قرار 🚀 ', 3000) + ' We will use Okta.',
  'only punctuation': rep('.,;:!?-–—()[]{}', 6000),
  'null bytes': 'We decided\u0000 to use\u0000 Okta' + rep('\u0000', 1000),
  'newlines': rep('\n', 50000) + 'We decided to use Okta',
  'markup roles': rep(':pep:`1` ', 5000),
  'emoji lozenge text': rep('✅ ', 5000) + 'Approved',
  'empty': '',
  'whitespace': '    \n\t  ',
};
const docs = {
  'deep nesting 200': nest(200),
  'deep nesting 2000': nest(2000),
  'wide table 500x20': doc({ type: 'table', content: Array.from({ length: 500 }, (_, r) => ({ type: 'tableRow', content: Array.from({ length: 20 }, (_, c) => ({ type: r === 0 ? 'tableHeader' : 'tableCell', content: [para(r === 0 ? `Col ${c}` : `cell ${r},${c} we decided to use X${c}`)] })) })) }),
  '5000 paragraphs': doc(...Array.from({ length: 5000 }, (_, i) => para(`Paragraph ${i}. We will use Postgres for service ${i}.`))),
  'empty content array': doc(),
  'node without content': doc({ type: 'paragraph' }, { type: 'table' }, { type: 'bulletList' }),
  'text node without text': doc({ type: 'paragraph', content: [{ type: 'text' }, { type: 'text', text: null }, { type: 'hardBreak' }] }),
  'unknown node types': doc({ type: 'madeUpMacro', attrs: { x: 1 }, content: [para('We decided to use Okta')] }),
  'attrs null': doc({ type: 'status', attrs: null }, { type: 'decisionList', attrs: null, content: [{ type: 'decisionItem', attrs: { state: 'DECIDED' }, content: [t('Use Okta')] }] }),
  'decision item without state': doc({ type: 'decisionList', content: [{ type: 'decisionItem', content: [t('Use Okta')] }] }),
  'cyclic-looking reuse': (() => { const p = para('We decided to use Okta.'); return doc(p, p, p, p); })(),
};

let failures = 0, worst = { name: '', ms: 0 };
const check = (name, fn) => {
  const t0 = performance.now();
  try { fn(); } catch (e) { failures++; console.log(`THROWS  ${name}: ${String(e?.message || e).slice(0, 120)}`); return; }
  const ms = performance.now() - t0;
  if (ms > worst.ms) worst = { name, ms };
  if (ms > LIMIT_MS) { failures++; console.log(`SLOW    ${name}: ${ms.toFixed(0)} ms`); }
};

const idx = new LedgerIndex();
const d0 = extractDecisions('We will use PostgreSQL over MongoDB for the billing service.', { plain: true, native: true })[0];
idx.add('0', { ...d0, status: 'ACTIVE' });

for (const [name, s] of Object.entries(strings)) {
  check(`text/${name}: extract`, () => extractDecisions(s, { plain: true }));
  check(`text/${name}: check`, () => findConflicts(checkableStatements(s, { plain: true, includeHedged: true }), idx));
  check(`text/${name}: facets`, () => extractFacets(s.slice(0, 400)));
}
for (const [name, d] of Object.entries(docs)) {
  check(`adf/${name}: read`, () => readDocument(d, { title: 'x' }));
  check(`adf/${name}: extract`, () => extractDecisions(d, { title: 'x' }));
  check(`adf/${name}: check`, () => findConflicts(checkableStatements(d, { title: 'x' }), idx));
}
console.log(`${Object.keys(strings).length * 3 + Object.keys(docs).length * 3} hostile inputs: ${failures} problem(s). Slowest: ${worst.name} at ${worst.ms.toFixed(0)} ms (limit ${LIMIT_MS} ms).`);
process.exit(failures ? 1 : 0);
