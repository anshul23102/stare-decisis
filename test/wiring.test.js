// Wiring checks: the manifest, the backend and the UI must all agree. These catch the bugs that unit tests
// cannot, such as a deleted handler, a button calling a resolver that does not exist, or an agent action that
// is not exposed as a tool.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const manifest = readFileSync('manifest.yml', 'utf8');
const backend = readFileSync('src/index.js', 'utf8');
const frontendFiles = readdirSync('src/frontend').filter((f) => f.endsWith('.jsx'));
const frontend = frontendFiles.map((f) => readFileSync(`src/frontend/${f}`, 'utf8')).join('\n');

/** Values of "- x" list entries under `key:` at any indentation, for lists of plain strings. */
function listUnder(text, key) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(new RegExp(`^(\\s*)${key}:\\s*$`));
    if (!m) continue;
    const indent = m[1].length;
    for (let j = i + 1; j < lines.length; j++) {
      const item = lines[j].match(/^(\s*)- ([\w:.-]+)\s*$/);
      if (item && item[1].length > indent) out.push(item[2]); else if (lines[j].trim()) break;
    }
  }
  return out;
}

function blockKeys(text, section) {
  const re = new RegExp(`^  ${section}:\\n((?:    .*\\n|      .*\\n|\\n)+)`, 'm');
  const block = (text.match(re) || [])[1] || '';
  return [...block.matchAll(/^    - key: ([\w-]+)/gm)].map((m) => m[1]);
}

test('every handler named in the manifest is exported by the backend', () => {
  const handlers = [...manifest.matchAll(/handler: index\.(\w+)/g)].map((m) => m[1]);
  assert.ok(handlers.length > 10);
  for (const h of handlers) assert.match(backend, new RegExp(`export (async )?(function|const) ${h}\\b`), `missing export: ${h}`);
});

test('every function referenced by a module is declared', () => {
  const declared = new Set(blockKeys(manifest, 'function'));
  const referenced = [...manifest.matchAll(/^\s+function: ([\w-]+)/gm)].map((m) => m[1]);
  for (const r of referenced) assert.ok(declared.has(r), `module references undeclared function: ${r}`);
  for (const d of declared) assert.ok(referenced.includes(d) || /handler/.test(''), `declared function never used: ${d}`);
});

test('every resolver the UI invokes exists in the backend', () => {
  const invoked = new Set([...frontend.matchAll(/(?:call|invoke|act|judge)\(\s*(?:[\w.]+,\s*)?'(\w+)'/g)].map((m) => m[1]));
  assert.ok(invoked.size >= 10);
  for (const name of invoked) assert.match(backend, new RegExp(`define\\('${name}'`), `UI calls missing resolver: ${name}`);
});

test('every resolver in the backend is used by some UI (no dead endpoints)', () => {
  const defined = [...backend.matchAll(/define\('(\w+)'/g)].map((m) => m[1]);
  // Buttons call resolvers through small helpers too (act('name', ...)), so any quoted use counts.
  for (const name of defined) assert.match(frontend, new RegExp(`['"]${name}['"]`), `resolver never called by the UI: ${name}`);
});

test('agent actions and MCP tools are real actions, and every action is exposed to the agent and to MCP', () => {
  const actions = blockKeys(manifest, 'action');
  const agentActions = listUnder(manifest, 'actions');
  const mcpTools = listUnder(manifest, 'tools');
  assert.ok(actions.length >= 7);
  for (const a of [...agentActions, ...mcpTools]) assert.ok(actions.includes(a), `unknown action referenced: ${a}`);
  for (const a of actions) {
    assert.ok(agentActions.includes(a), `action not given to the agent: ${a}`);
    assert.ok(mcpTools.includes(a), `action not exposed as an MCP tool: ${a}`);
  }
});

test('every resource path exists', () => {
  const paths = [...manifest.matchAll(/^\s+path: (\S+)/gm)].map((m) => m[1]);
  assert.ok(paths.length >= 5);
  // `out` is what `npm run build` makes, so a fresh clone does not have it yet
  for (const p of paths.filter((x) => x !== 'out')) assert.ok(existsSync(p), `resource path missing: ${p}`);
});

test('manifest keys stay within Forge limits', () => {
  for (const m of manifest.matchAll(/^\s+- key: ([\w-]+)/gm)) assert.ok(m[1].length < 64, `key too long: ${m[1]}`);
  for (const f of blockKeys(manifest, 'function')) assert.ok(f.length <= 23, `function key longer than 23 characters: ${f}`);
});
