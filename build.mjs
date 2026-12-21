// Build for manual packaging (app.package.bundler: manual@2026, path: out).
//
// Forge uploads the contents of ./out as is. This script produces it:
//   out/index.js   every handler (src/index.js and what it imports) bundled into one CommonJS file
//   out/*          the semantic model assets: the ONNX runtime (WASM), the model and its vocabulary (see assets/)
//
// Run: npm run build   (forge deploy does NOT run it for you with manual packaging)

import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';

rmSync('out', { recursive: true, force: true });
mkdirSync('out');

await build({
  entryPoints: ['src/index.js'],
  outfile: 'out/index.js',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  logLevel: 'info',
  // the runtime and model are loaded from disk at run time, not bundled
  external: [],
});

if (existsSync('assets')) cpSync('assets', 'out', { recursive: true });

let total = 0;
for (const f of readdirSync('out')) { const s = statSync(`out/${f}`).size; total += s; console.log(`  out/${f}  ${(s / 1048576).toFixed(2)} MB`); }
console.log(`out/ total ${(total / 1048576).toFixed(1)} MB`);
