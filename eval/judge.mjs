// Rules alone, against rules plus the trained second reader, at several certainty levels.
// Run: node eval/judge.mjs [--list 0.95] eval/business-unseen.json ...      (assets/ must hold judge_quantized.onnx)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.STARE_DECISIS_ASSETS ||= path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const { extractFromSentence, checkableStatements } = await import('../src/engine/extract.js');
const { findConflicts, openPairs, opinionCounts, LedgerIndex, READER_MIN_SIM } = await import('../src/engine/conflict.js');
const { embedTexts } = await import('../src/semantic/embedder.js');
const { secondOpinions } = await import('../src/semantic/judge.js');
const { maskOptions } = await import('../src/semantic/mask.js');
const { nearest } = await import('../src/semantic/vectors.js');
const { selectForCheck } = await import('../src/ingest/select.js');

const args = process.argv.slice(2); const li = args.indexOf('--list'); const LIST = li >= 0 ? Number(args.splice(li, 2)[1]) : null;
const LEVELS = [0.8, 0.9, 0.93, 0.94, 0.95, 0.97];
const tot = { pos: 0, neg: 0, tp: 0, fp: 0, at: LEVELS.map(() => [0, 0]) }; let ms = 0, pairs = 0;
for (const file of args) {
  const set = JSON.parse(fs.readFileSync(file, 'utf8')); const r = { pos: 0, neg: 0, tp: 0, fp: 0, at: LEVELS.map(() => [0, 0]) };
  const idx = new LedgerIndex(); const parsed = set.ledger.map((t, i) => { const d = extractFromSentence(t, { native: true }); if (d) idx.add(String(i), { ...d, status: 'ACTIVE' }); return d; });
  const items = (await embedTexts(set.ledger.map(maskOptions), { budgetMs: 60000 })).map((vec, i) => ({ id: String(i), vec })).filter((x) => x.vec && parsed[x.id]);
  for (const [t, want] of set.cases) {
    const sts = selectForCheck(checkableStatements(t, { plain: true, includeHedged: true }));
    const qv = await embedTexts(sts.map((s) => maskOptions(s.statement)));
    const semantic = new Map(sts.map((s, k) => [s.statement, new Map(nearest(qv[k], items, { k: 6, minSim: READER_MIN_SIM }).map((n) => [n.id, n.sim]))]));
    const open = openPairs(sts, idx, { semantic }); const t0 = Date.now(); const opinions = await secondOpinions(open, { budgetMs: 60000 }); ms += Date.now() - t0; pairs += open.length;
    if (!opinions) throw new Error('second reader not loaded');
    const all = findConflicts(sts, idx, { semantic, opinions, limit: 25 }); const rule = all.find((x) => x.flagged);
    const by = (T) => (rule ? Number(rule.decisionId) : (() => { const o = all.filter((x) => opinionCounts(x, T)).sort((a, b) => b.opinion - a.opinion)[0]; return o ? Number(o.decisionId) : null; })());
    if (want === null) { r.neg++; if (rule) r.fp++; LEVELS.forEach((T, i) => { if (by(T) !== null) r.at[i][1]++; }); }
    else { r.pos++; if (rule && Number(rule.decisionId) === want) r.tp++; LEVELS.forEach((T, i) => { if (by(T) === want) r.at[i][0]++; }); }
    if (LIST) { const got = by(LIST); if (got !== want) { const o = all.find((x) => Number(x.decisionId) === (want ?? got)); console.log(`  ${want === null ? 'FALSE ALARM' : 'MISS'} ${t} -> [${want ?? got}] ${set.ledger[want ?? got]} (${o ? `${o.relation} ${o.settled ? 'settled ' : ''}opinion ${o.opinion ?? '-'} sim ${o.similarity ?? '-'}` : 'not a candidate'}${got === null ? '' : `, flagged [${got}]${rule ? ' by a rule' : ''}`})`); } }
  }
  const show = (x) => `rules ${x.tp}/${x.pos} found ${x.fp}/${x.neg} false | ` + LEVELS.map((T, i) => `>${T}: ${x.at[i][0]} found ${x.at[i][1]} false`).join(' | ');
  console.log(path.basename(file), show(r)); for (const k of ['pos', 'neg', 'tp', 'fp']) tot[k] += r[k]; r.at.forEach((a, i) => { tot.at[i][0] += a[0]; tot.at[i][1] += a[1]; }); if (file === args.at(-1)) console.log('ALL', show(tot), `| ${pairs} pairs read, ${(ms / Math.max(1, pairs)).toFixed(0)} ms each`);
}
