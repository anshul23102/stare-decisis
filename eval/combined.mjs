// Rules engine alone versus rules plus the bundled meaning model, as production runs it, on the conflict sets.
// Needs the model files in assets/. Run: node eval/combined.mjs
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
process.env.STARE_DECISIS_ASSETS = fileURLToPath(new URL('../assets/', import.meta.url));
const S = fileURLToPath(new URL('../src', import.meta.url));
const { extractDecisions, checkableStatements } = await import(`${S}/engine/extract.js`);
const { findConflicts, LedgerIndex } = await import(`${S}/engine/conflict.js`);
const { embedTexts } = await import(`${S}/semantic/embedder.js`);
const { nearest } = await import(`${S}/semantic/vectors.js`);
const { maskOptions } = await import(`${S}/semantic/mask.js`);

const here = (f) => new URL(`./${f}`, import.meta.url);
const fromMjs = (f) => { const src = fs.readFileSync(here(f), 'utf8'); return { ledger: eval(src.match(/const ledger = (\[[\s\S]*?\n\]);/)[1]), cases: eval(src.match(/const cases = (\[[\s\S]*?\n\]);/)[1]).map(([t, c]) => ({ t, conflict: c })) }; };
const fromJson = (f) => JSON.parse(fs.readFileSync(here(f), 'utf8'));
const SETS = { 'author (14)': fromJson('conflicts.json'), 'held-out 1 (40)': fromJson('heldout_conflicts.json'), 'held-out 2 (50)': fromJson('heldout2_conflicts.json'), 'blind 4 (32)': fromMjs('blind4.mjs'), 'blind 5 (31)': fromMjs('blind5.mjs') };

for (const [name, set] of Object.entries(SETS)) {
  const idx = new LedgerIndex(); const items = [];
  const lv = await embedTexts(set.ledger.map(maskOptions));
  set.ledger.forEach((t, i) => { const d = extractDecisions(t, { plain: true, native: true })[0]; if (d) { idx.add(String(i), { ...d, status: 'ACTIVE' }); if (lv[i]) items.push({ id: String(i), vec: lv[i] }); } });
  const row = {};
  for (const mode of ['rules', 'rules+meaning']) {
    let tp = 0, fn = 0, fp = 0, tn = 0, wrong = 0; const notes = [];
    for (const c of set.cases) {
      const sts = checkableStatements(c.t, { plain: true });
      let semantic = null;
      if (mode === 'rules+meaning') {
        const qv = await embedTexts(sts.map((s) => maskOptions(s.statement)));
        semantic = new Map(sts.map((s, k) => [s.statement, new Map(qv[k] ? nearest(qv[k], items, { k: 5, minSim: 0.44 }).map((n) => [n.id, n.sim]) : [])]));
      }
      const f = findConflicts(sts, idx, { semantic }).filter((x) => x.flagged);
      const got = f[0] ? Number(f[0].decisionId) : null;
      if (c.conflict === null) { if (got === null) tn++; else { fp++; notes.push(`FALSE ALARM ${c.t}  ->  [${f[0].relation} ${f[0].score} sim ${f[0].similarity ?? '-'}] ${f[0].existingStatement}  (${f[0].reason.slice(0, 70)})`); } }
      else if (got === c.conflict) tp++; else if (got === null) { fn++; notes.push(`MISS ${c.t}`); } else { wrong++; notes.push(`WRONG ${c.t}`); }
    }
    row[mode] = { tp, n: tp + fn + wrong, fp, others: fp + tn, notes };
  }
  const r = row.rules, m = row['rules+meaning'];
  console.log(`${name.padEnd(16)} rules: ${r.tp}/${r.n} found, ${r.fp}/${r.others} false alarms   |   rules+meaning: ${m.tp}/${m.n} found, ${m.fp}/${m.others} false alarms`);
  for (const n of m.notes) console.log('     (combined) ' + n);
}
