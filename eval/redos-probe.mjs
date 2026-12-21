// ReDoS probe: pathological sentences just under the 400-character cap through every cue. Run: node eval/redos-probe.mjs
import { extractFromSentence } from '../src/engine/extract.js';
const pieces = ['we ', 'the ', 'was ', 'has been ', 'and ', 'to ', 'over ', 'instead of ', 'from ', 'a, ', 'x; ', 'is not ', 'agreed ', 'decided ', 'approved ', 'will ', 'use ', 'replace ', 'with ', 'moving ', 'switching ', 'on ', 'by ', 'of ', 'team ', 'signed off ', ' - ', ': ', '(', ')', 'no ', 'not ', 'never ', 'rejected ', 'ruled out ', 'going ', 'forward ', 'chosen ', 'selected '];
let worst = { ms: 0, s: '' }, n = 0;
let seed = 99; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const time = (s) => { for (const o of [{}, { native: true }, { allowHedged: true }]) { const t0 = performance.now(); extractFromSentence(s, o); const ms = performance.now() - t0; n++; if (ms > worst.ms) worst = { ms, s: s.slice(0, 120) }; } };
// 1) a single repeated piece up to ~395 chars, with and without a trailing anchor
for (const p of pieces) for (const tail of ['', 'x', ' rejected', ' signed off by legal', ' to Postgres', ' over MongoDB']) time((p.repeat(Math.ceil(395 / p.length)) + tail).slice(0, 399));
// 2) random sequences of pieces
for (let i = 0; i < 4000; i++) { let s = ''; while (s.length < 380) s += pieces[Math.floor(rnd() * pieces.length)]; time(s.slice(0, 399)); }
console.log(`${n} runs; worst ${worst.ms.toFixed(2)} ms on: ${worst.s}`);
