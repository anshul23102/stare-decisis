// Changing a decision: sentences with nothing to swap that still follow the old one. Does the second reader show them to a person?
// Run: node eval/change-meaning.mjs [new-min old-max]
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
process.env.STARE_DECISIS_ASSETS ||= fileURLToPath(new URL('../assets/', import.meta.url));
const { extractFromSentence } = await import('../src/engine/extract.js');
const { updateFor } = await import('../src/engine/change.js');
const { embedTexts } = await import('../src/semantic/embedder.js');
const { followsOldOnly, judgePairs } = await import('../src/semantic/judge.js');
const { cosine } = await import('../src/semantic/vectors.js');
const { maskOptions } = await import('../src/semantic/mask.js');
const [newMin, oldMax] = process.argv.slice(2).map(Number); const opts = newMin ? { newMin, oldMax, budgetMs: 60000 } : { budgetMs: 60000 };
const { changes } = JSON.parse(fs.readFileSync(new URL('./change-unseen.json', import.meta.url), 'utf8'));
let rules = 0, both = 0, follow = 0, wrongRules = 0, wrong = 0, alone = 0; const notes = [];
for (const c of changes) {
  const parse = (t) => extractFromSentence(t, { native: true }) || { statement: t, chosen: [], rejected: [], quantities: [], subjectTerms: [], polarity: 1, facets: {} };
  const [q, ...vs] = await embedTexts([c.old, ...c.cases.map((x) => x[0])].map(maskOptions), { budgetMs: 60000 });
  for (const [i, [t, want]] of c.cases.entries()) {
    const sim = cosine(q, vs[i]), u = updateFor(t, parse(c.old), parse(c.new), { sim: sim >= 0.44 ? sim : 0 }), shown = !!u && u.status !== 'history';
    const second = !u && sim >= 0.44 && (await followsOldOnly([t], c.old, c.new, opts)).length > 0;
    if (want) { follow++; rules += shown; both += shown || second; } else { alone++; wrongRules += shown; wrong += shown || second; }
    if (want !== (shown || second)) notes.push(`${want ? 'MISSED' : 'WRONG '} ${t} (sim ${sim.toFixed(2)}, new/old ${(await judgePairs([{ decision: c.new, statement: t }, { decision: c.old, statement: t }], { budgetMs: 60000 }))?.join(' / ')})`);
  }
}
console.log(`rules alone: ${rules} of ${follow} shown, ${wrongRules} of ${alone} others; with the second reader: ${both} of ${follow} shown, ${wrong} of ${alone} others`);
if (!process.argv.includes('--quiet')) console.log(notes.join('\n'));
