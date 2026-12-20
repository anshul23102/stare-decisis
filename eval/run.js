// Offline evaluation of the deterministic engine. Run: node eval/run.js
import { readFileSync } from 'node:fs';
import { extractDecisions, findConflicts, LedgerIndex, checkableStatements } from '../src/engine/index.js';

const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url)));
const pct = (x) => `${(x * 100).toFixed(1)}%`;

// 1) Extraction
const ex = load(process.argv[2] || './extraction.json');
let tp = 0, fp = 0, fn = 0, tn = 0;
const misses = [];
for (const c of ex) {
  const got = extractDecisions(c.t, { plain: true }).length > 0;
  if (got && c.dec) tp++; else if (got && !c.dec) { fp++; misses.push(`FP: ${c.t}`); }
  else if (!got && c.dec) { fn++; misses.push(`FN: ${c.t}`); } else tn++;
}
const p1 = tp / (tp + fp || 1), r1 = tp / (tp + fn || 1);
console.log(`Extraction  n=${ex.length}  precision=${pct(p1)}  recall=${pct(r1)}  F1=${pct((2 * p1 * r1) / (p1 + r1 || 1))}`);

// 2) Conflicts
const cf = load(process.argv[3] || './conflicts.json');
const idx = new LedgerIndex();
// Ledger entries are recorded decisions (decision items / Decisions sections), so parse them as native.
cf.ledger.forEach((t, i) => { const d = extractDecisions(t, { plain: true, native: true })[0]; if (d) idx.add(String(i), { ...d, status: 'ACTIVE' }); });
let ctp = 0, cfp = 0, cfn = 0, ctn = 0;
for (const c of cf.cases) {
  const f = findConflicts(checkableStatements(c.t, { plain: true }), idx).filter((x) => x.flagged);
  const hit = f[0] ? Number(f[0].decisionId) : null;
  if (c.conflict !== null && hit === c.conflict) ctp++;
  else if (c.conflict === null && hit === null) ctn++;
  else if (c.conflict === null) { cfp++; misses.push(`Conflict FP: ${c.t} -> ${cf.ledger[hit]}`); }
  else { cfn++; misses.push(`Conflict FN: ${c.t}${hit !== null ? ' (wrong target)' : ''}`); }
}
const p2 = ctp / (ctp + cfp || 1), r2 = ctp / (ctp + cfn || 1);
console.log(`Conflicts   n=${cf.cases.length}  precision=${pct(p2)}  recall=${pct(r2)}  F1=${pct((2 * p2 * r2) / (p2 + r2 || 1))}`);
if (misses.length) console.log('\n' + misses.join('\n'));
