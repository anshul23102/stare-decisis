// Stress test on real data: the Python PEPs laid out as Confluence decision pages (public domain, github.com/python/peps).
//   1. Ledger = every decision the engine reads from the PEPs that are in force.
//   2. Check every checkable sentence of every PEP (in force or not) against that ledger. Findings against the same PEP are skipped.
//   3. Report volume, speed, memory and a random sample of flags to read by eye.
//   4. Scale the ledger to 20,000 decisions and time candidate lookup.
// Run: node eval/stress-peps.mjs [sampleSize]
import { readdirSync, readFileSync } from 'node:fs';
import { extractDecisions, checkableStatements } from '../src/engine/extract.js';
import { findConflicts, LedgerIndex } from '../src/engine/conflict.js';
import { readDocument } from '../src/engine/structure.js';

const DIR = process.env.PEPS_DIR || '/Users/aj.ts1758/Downloads/codegeist2026/research-data/data/peps/peps';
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
const toDoc = (p) => ({ type: 'doc', version: 1, content: [
  { type: 'table', content: [
    { type: 'tableRow', content: [hcell('Status'), cell(p.fields.status.split(/\s/)[0])] },
    { type: 'tableRow', content: [hcell('Owner'), cell(p.fields.author || '')] },
  ] }, ...p.body.map(para)] });

const peps = readdirSync(DIR).filter((f) => /^pep-\d+\.rst$/.test(f)).map(parse).filter((p) => p.fields.status);
const rss = () => Math.round(process.memoryUsage().rss / 1048576);

// 1. ledger
const idx = new LedgerIndex();
const owner = new Map();
let ledgerSize = 0, t0 = performance.now();
for (const p of peps) {
  const title = `PEP ${p.fields.pep}: ${p.fields.title}`;
  for (const d of extractDecisions(toDoc(p), { title })) {
    if (d.status && d.status !== 'ACTIVE') continue;
    const id = `${p.file}#${ledgerSize}`;
    idx.add(id, { ...d, status: 'ACTIVE' });
    owner.set(id, { pep: p.fields.pep, title });
    ledgerSize++;
  }
}
console.log(`ledger: ${ledgerSize} decisions from ${peps.length} PEPs, built in ${Math.round(performance.now() - t0)} ms, rss ${rss()} MB`);

// 2. check everything
let statements = 0, flagged = 0, withAnyFinding = 0;
const byRelation = {}; const flags = []; const times = [];
for (const p of peps) {
  const title = `PEP ${p.fields.pep}: ${p.fields.title}`;
  const sts = checkableStatements(toDoc(p), { title });
  for (const s of sts) {
    statements++;
    const t1 = performance.now();
    const f = findConflicts([s], idx, { limit: 5 }).filter((x) => owner.get(x.decisionId)?.pep !== p.fields.pep);
    times.push(performance.now() - t1);
    if (f.length) withAnyFinding++;
    for (const x of f.filter((y) => y.flagged)) { flagged++; byRelation[x.relation] = (byRelation[x.relation] || 0) + 1; flags.push({ from: title, said: s.statement, vs: owner.get(x.decisionId).title, decision: x.existingStatement, relation: x.relation, score: x.score, reason: x.reason }); }
  }
}
times.sort((a, b) => a - b);
const pct = (q) => times[Math.min(times.length - 1, Math.floor(times.length * q))].toFixed(2);
console.log(`checked ${statements} sentences against ${ledgerSize} decisions: median ${pct(0.5)} ms, p95 ${pct(0.95)} ms, p99 ${pct(0.99)} ms, max ${times[times.length - 1].toFixed(1)} ms; rss ${rss()} MB`);
console.log(`flagged ${flagged} (${(1000 * flagged / statements).toFixed(2)} per 1000 sentences); ${withAnyFinding} sentences had any related finding; by relation ${JSON.stringify(byRelation)}`);

// 3. sample to read
const N = Number(process.argv[2]) || 25;
let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const sample = [...flags].sort(() => rnd() - 0.5).slice(0, N);
console.log(`\nrandom sample of ${sample.length} flags:`);
sample.forEach((x, i) => console.log(`\n#${i + 1} [${x.relation} ${x.score}] ${x.reason}\n  SAYS (${x.from}): ${x.said.slice(0, 200)}\n  VS   (${x.vs}): ${x.decision.slice(0, 200)}`));

// 4. scale
const base = [...owner.keys()];
const big = new LedgerIndex();
const q = checkableStatements('We will use PostgreSQL for the billing service and not MongoDB.', { plain: true });
for (const target of [1000, 5000, 20000]) {
  const ix = new LedgerIndex(); let n = 0;
  while (n < target) for (const id of base) { if (n >= target) break; const d = idx.docs.get(id).decision; ix.add(`${id}~${n}`, { ...d, status: 'ACTIVE' }); n++; }
  const t2 = performance.now(); for (let i = 0; i < 20; i++) findConflicts(q, ix, { limit: 5 });
  console.log(`scale ${target} decisions: ${((performance.now() - t2) / 20).toFixed(1)} ms per check, rss ${rss()} MB`);
}
