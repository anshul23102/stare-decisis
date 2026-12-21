// "Change a decision everywhere": does it find every sentence that follows the decision, and leave the look-alikes alone?
// Runs the engine as the app does, with the bundled meaning model. Run: node eval/change.mjs
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
process.env.STARE_DECISIS_ASSETS = fileURLToPath(new URL('../assets/', import.meta.url));
const { extractFromSentence } = await import('../src/engine/extract.js');
const { updateFor } = await import('../src/engine/change.js');
const { embedTexts } = await import('../src/semantic/embedder.js');
const { cosine } = await import('../src/semantic/vectors.js');
const { maskOptions } = await import('../src/semantic/mask.js');
const { changes } = JSON.parse(fs.readFileSync(new URL('./change.json', import.meta.url), 'utf8'));
let found = 0, follow = 0, touched = 0, alone = 0; const notes = [];
for (const c of changes) {
  const [o, n] = [c.old, c.new].map((t) => extractFromSentence(t, { native: true }));
  const [q, ...vs] = await embedTexts([c.old, ...c.cases.map((x) => x[0])].map(maskOptions), { budgetMs: 60000 });
  c.cases.forEach(([t, want], i) => {
    const sim = cosine(q, vs[i]), r = updateFor(t, o, n, { sim: sim >= 0.44 ? sim : 0 });
    const ready = r?.status === 'ready';
    if (want) { follow++; if (ready) found++; else notes.push(`MISSED   ${t}  (${r ? r.status : 'not found'}, ${sim.toFixed(2)})`); }
    else { alone++; if (ready) { touched++; notes.push(`WRONG    ${t} => ${r.after}`); } }
  });
}
console.log(`updated ${found} of ${follow} sentences that follow the decision; wrongly touched ${touched} of ${alone} others`);
if (!process.argv.includes('--quiet')) console.log(notes.join('\n'));
