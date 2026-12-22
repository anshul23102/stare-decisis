// Real-data backtest on the Python Enhancement Proposals (public domain, https://github.com/python/peps).
//
// A PEP is a real decision document with an official lifecycle: Final / Accepted / Active (in force), Draft / Deferred
// (not decided), Rejected / Withdrawn / Superseded (no longer in force). That gives ground truth nobody wrote for us.
//
// Question 1: does the structure reader get each PEP's lifecycle right when it is laid out like a Confluence decision page
//             (a Status / Author table on top, prose below)?
// Question 2: how many "decisions" would a flat sentence reader have recorded from PEPs that are NOT in force?
//
// Run: PEPS_DIR=/path/to/peps/peps node eval/backtest-peps.mjs

import { readdirSync, readFileSync } from 'node:fs';
import { extractDecisions } from '../src/engine/extract.js';
import { readDocument, classifyStatus } from '../src/engine/structure.js';

const DIR = process.env.PEPS_DIR || new URL('../../research-data/data/peps/peps', import.meta.url).pathname;
const EXPECTED = {
  final: 'ACTIVE', active: 'ACTIVE', accepted: 'ACTIVE', provisional: 'ACTIVE',
  draft: 'PROPOSED', deferred: 'PROPOSED',
  rejected: 'INACTIVE', withdrawn: 'INACTIVE', superseded: 'INACTIVE',
};

const t = (text) => ({ type: 'text', text });
const para = (text) => ({ type: 'paragraph', content: [t(text)] });
const cell = (text) => ({ type: 'tableCell', content: [para(text)] });
const hcell = (text) => ({ type: 'tableHeader', content: [para(text)] });

function parse(file) {
  const raw = readFileSync(`${DIR}/${file}`, 'utf8');
  const [head, ...rest] = raw.split(/\n\s*\n/);
  const fields = {};
  for (const line of head.split('\n')) { const m = line.match(/^([A-Za-z-]+):\s*(.*)$/); if (m) fields[m[1].toLowerCase()] = m[2].trim(); }
  const body = rest.join('\n\n').split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 40 && !/^(\.\.|::|=+|-+|~+|\*+|\+)/.test(p) && !/^[A-Z][A-Za-z ]+$/.test(p)).slice(0, 25);
  return { file, fields, body };
}

const peps = readdirSync(DIR).filter((f) => /^pep-\d+\.rst$/.test(f)).map(parse).filter((p) => p.fields.status);

// lay each PEP out like a Decision-blueprint page: Status / Owner table, then prose
const toDoc = (p) => ({
  type: 'doc', version: 1,
  content: [
    { type: 'table', content: [
      { type: 'tableRow', content: [hcell('Status'), cell(p.fields.status.split(/\s/)[0])] },
      { type: 'tableRow', content: [hcell('Owner'), cell(p.fields.author || '')] },
    ] },
    ...p.body.map(para),
  ],
});

let counted = 0, right = 0;
const confusion = {};
const wrong = [];
let flatTotal = 0, flatFromNotInForce = 0, notInForcePages = 0, readerFromNotInForce = 0, inForcePages = 0, readerFromInForce = 0, inForceWithDecision = 0;

for (const p of peps) {
  const key = p.fields.status.toLowerCase().split(/[\s(]/)[0];
  const expected = EXPECTED[key];
  if (!expected) continue; // "April Fool!" and anything unknown
  counted += 1;
  const doc = toDoc(p);
  const got = readDocument(doc, { title: `PEP ${p.fields.pep}: ${p.fields.title}` }).page.state;
  confusion[`${key} -> ${got}`] = (confusion[`${key} -> ${got}`] || 0) + 1;
  if (got === expected) right += 1; else if (wrong.length < 8) wrong.push(`${p.file} Status: ${p.fields.status} -> ${got}`);

  // flat reader: every paragraph as plain text, status ignored
  const flat = extractDecisions(p.body.join('\n'), { plain: true }).length;
  const structured = extractDecisions(doc, { title: `PEP ${p.fields.pep}: ${p.fields.title}` }).length;
  flatTotal += flat;
  if (expected === 'ACTIVE') { inForcePages += 1; readerFromInForce += structured; if (structured > 0) inForceWithDecision += 1; }
  else { notInForcePages += 1; flatFromNotInForce += flat; readerFromNotInForce += structured; }
}

const pct = (a, b) => `${((a / Math.max(1, b)) * 100).toFixed(1)}%`;
console.log(`PEPs read: ${peps.length} (${counted} with a recognised lifecycle status)\n`);
console.log(`Lifecycle read correctly: ${right}/${counted} (${pct(right, counted)})`);
for (const [k, v] of Object.entries(confusion).sort()) console.log(`   ${k.padEnd(26)} ${v}`);
if (wrong.length) console.log('   misses:\n     ' + wrong.join('\n     '));
console.log(`\nPEPs NOT in force (rejected, withdrawn, superseded, draft, deferred): ${notInForcePages}`);
console.log(`   decisions a flat sentence reader would have recorded from them: ${flatFromNotInForce}`);
console.log(`   decisions the structure reader recorded from them:             ${readerFromNotInForce}`);
console.log(`PEPs in force (final, active, accepted, provisional): ${inForcePages}`);
console.log(`   in-force PEPs where at least one decision was recorded: ${inForceWithDecision} (${pct(inForceWithDecision, inForcePages)}), ${readerFromInForce} decisions in total`);
