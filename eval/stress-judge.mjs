// False alarms of the second reader on real text: every sentence of the ODD-numbered PEPs (its training used even ones only) against every
// decision of the PEPs in force, as the app runs it (meaning model, then the pairs the rules left open).
// Run: PEPS_DIR=<peps>/peps node eval/stress-judge.mjs [share, default 1]
import { readdirSync, readFileSync } from 'node:fs'; import { fileURLToPath } from 'node:url';
process.env.STARE_DECISIS_ASSETS ||= fileURLToPath(new URL('../assets/', import.meta.url));
const { extractDecisions, checkableStatements } = await import('../src/engine/extract.js');
const { findConflicts, openPairs, opinionCounts, LedgerIndex, READER_MIN_SIM } = await import('../src/engine/conflict.js');
const { selectForCheck } = await import('../src/ingest/select.js');
const { embedTexts } = await import('../src/semantic/embedder.js'); const { secondOpinions } = await import('../src/semantic/judge.js');
const { maskOptions } = await import('../src/semantic/mask.js'); const { nearest } = await import('../src/semantic/vectors.js');
const DIR = process.env.PEPS_DIR || fileURLToPath(new URL('../../research-data/data/peps/peps', import.meta.url)); const SHARE = Number(process.argv[2] || 1);
const p1 = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }), row = (a, b) => ({ type: 'tableRow', content: [{ type: 'tableHeader', content: [p1(a)] }, { type: 'tableCell', content: [p1(b)] }] });
const peps = readdirSync(DIR).filter((f) => /^pep-\d+\.rst$/.test(f)).map((file) => {
  const [head, ...rest] = readFileSync(`${DIR}/${file}`, 'utf8').split(/\n\s*\n/); const fields = {};
  for (const line of head.split('\n')) { const m = line.match(/^([A-Za-z-]+):\s*(.*)$/); if (m) fields[m[1].toLowerCase()] = m[2].trim(); }
  const body = rest.join('\n\n').split(/\n\s*\n/).map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x.length > 40 && !/^(\.\.|::|=+|-+|~+|\*+|\+)/.test(x) && !/^[A-Z][A-Za-z ]+$/.test(x)).slice(0, 25);
  return { n: Number(file.match(/\d+/)[0]), fields, body };
}).filter((p) => p.fields.status);
const doc = (p) => ({ type: 'doc', version: 1, content: [{ type: 'table', content: [row('Status', p.fields.status.split(/\s/)[0]), row('Owner', p.fields.author || '')] }, ...p.body.map(p1)] });
const idx = new LedgerIndex(), ledger = [];
for (const p of peps) for (const d of extractDecisions(doc(p), { title: `PEP ${p.n}` })) { if (d.status && d.status !== 'ACTIVE') continue; const id = `${p.n}#${ledger.length}`; idx.add(id, { ...d, status: 'ACTIVE' }); ledger.push({ id, s: d.statement }); }
const lv = await embedTexts(ledger.map((x) => maskOptions(x.s)), { budgetMs: 120000 }); const items = ledger.map((x, i) => ({ id: x.id, vec: lv[i] }));
let n = 0, pairs = 0, rules = 0; const at = { 0.9: 0, 0.94: 0, 0.95: 0 }; const shown = []; const t0 = Date.now();
for (const p of peps.filter((x) => x.n % 2).filter((_, i) => i % Math.round(1 / SHARE) === 0)) {
  const sts = selectForCheck(checkableStatements(doc(p), { title: `PEP ${p.n}` })); n += sts.length; if (!sts.length) continue;
  const v = await embedTexts(sts.map((s) => maskOptions(s.statement)), { budgetMs: 120000 }); const other = items.filter((x) => !x.id.startsWith(`${p.n}#`)); const own = new Set(items.filter((x) => x.id.startsWith(`${p.n}#`)).map((x) => x.id));
  const semantic = new Map(sts.map((s, i) => [s.statement, new Map(nearest(v[i], other, { k: 6, minSim: READER_MIN_SIM }).map((h) => [h.id, h.sim]))]));
  const open = openPairs(sts, idx, { semantic }); pairs += open.length; const opinions = await secondOpinions(open, { budgetMs: 120000 });
  for (const f of findConflicts(sts, idx, { semantic, opinions, excludeIds: own, limit: 100 })) { if (f.flagged) rules++; else for (const T of [0.9, 0.94, 0.95]) if (opinionCounts(f, T)) { at[T]++; if (T === 0.94) shown.push(`${f.opinion} ${f.newStatement.slice(0, 110)} || ${f.existingStatement.slice(0, 110)}`); } }
}
console.log(`${n} sentences of odd-numbered PEPs against ${ledger.length} decisions: rules flag ${rules}; ${pairs} pairs read by the second reader, ${at[0.95]} shown at 0.95, ${at[0.94]} at 0.94, ${at[0.9]} at 0.9 (${Math.round((Date.now() - t0) / 1000)} s)`);
console.log(shown.slice(0, 15).join('\n'));
