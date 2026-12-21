import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chainHash, verifyRows, rowIntact } from '../src/audit.js';
import { analyse, MAX_DECISIONS_PER_CONTAINER, MAX_STATEMENTS_PER_CONTAINER } from '../src/ingest/pipeline.js';
import { seedSteps } from '../src/demo.js';
import { adf } from '../src/engine/adf.js';
import { laneFor, INDEX_LANES } from '../src/lanes.js';

// ---- audit chain
function entry(i, target, prevRow, patch = {}) {
  const row = { id: `aud-${i}`, actor_account_id: 'acc-1', actor_kind: 'user', action: `ACTION_${i}`, target_id: target,
    detail: JSON.stringify({ i }), ts_ms: 1000 + i, ...patch };
  row.prev_hash = prevRow ? prevRow.row_hash : '';
  row.row_hash = chainHash(row.prev_hash, row);
  return row;
}
const chain = () => { const a = entry(1, 'dec-1'); const b = entry(2, 'dec-1', a); const c = entry(3, 'dec-1', b); return [a, b, c]; };

test('audit chain: untouched history verifies', () => {
  const r = verifyRows(chain());
  assert.equal(r.verified, 3);
  assert.equal(r.broken.length, 0);
});

test('audit chain: editing an entry is detected', () => {
  const [a, b, c] = chain();
  const r = verifyRows([a, { ...b, detail: JSON.stringify({ i: 'changed' }) }, c]);
  assert.equal(r.broken.length, 1);
  assert.equal(r.broken[0].id, 'aud-2');
  assert.match(r.broken[0].reason, /content/);
});

test('audit chain: deleting an entry breaks the link after it', () => {
  const [a, , c] = chain();
  const r = verifyRows([a, c]);
  assert.equal(r.broken.length, 1);
  assert.equal(r.broken[0].id, 'aud-3');
});

test('audit chain: separate targets are independent and rows may arrive in any order', () => {
  const x = chain();
  const y = [entry(10, 'dec-2'), entry(11, 'dec-2', entry(10, 'dec-2'))];
  const r = verifyRows([...y.reverse(), ...x.reverse()]);
  assert.equal(r.broken.length, 0);
  assert.equal(r.verified, 5);
});

test('audit chain: a truncated window does not flag the oldest entry of each target', () => {
  const [, b, c] = chain(); // the first entry is outside the window
  assert.equal(verifyRows([b, c]).broken.length, 1);
  assert.equal(verifyRows([b, c], { truncated: true }).broken.length, 0);
  assert.equal(verifyRows([c], { truncated: true }).broken.length, 0);
  // editing inside the window is still caught
  assert.equal(verifyRows([{ ...b, detail: 'x' }, c], { truncated: true }).broken.length, 1);
});

test('audit chain: rows written before signing are counted, not failed', () => {
  const r = verifyRows([{ id: 'old', target_id: 'dec-1', action: 'X', ts_ms: 1, row_hash: null }, ...chain()]);
  assert.equal(r.unchained, 1);
  assert.equal(r.broken.length, 0);
  assert.ok(!rowIntact({ row_hash: null }));
});

// ---- analysis: comments and caps
test('Confluence comments are analysed separately with their own author and date', () => {
  const src = {
    product: 'confluence',
    body: JSON.stringify(adf.doc(adf.p('Notes from the planning meeting.'))),
    comments: [{ id: 'f1', authorAccountId: 'acc-9', created: '2026-11-04 10:00:00',
      body: JSON.stringify(adf.doc(adf.p('We decided to use SQS over Kafka for order events.'))) }],
  };
  const { decisions } = analyse(src);
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].ownerAccountId, 'acc-9');
  assert.equal(decisions[0].commentId, 'f1');
});

test('one huge page cannot flood the ledger', () => {
  const items = Array.from({ length: 800 }, (_, i) => `We decided to use option${i} for service${i}.`);
  const body = JSON.stringify(adf.doc(...items.map((t) => adf.p(t))));
  const { decisions, statements } = analyse({ product: 'confluence', body, comments: [] });
  assert.ok(decisions.length <= MAX_DECISIONS_PER_CONTAINER);
  assert.ok(statements.length <= MAX_STATEMENTS_PER_CONTAINER);
});

// ---- sample content
test('sample content creates decisions before the content that contradicts them', () => {
  const steps = seedSteps();
  const firstConflict = steps.findIndex((s) => /Invoicing v2/.test(s.label));
  const lastDecision = steps.map((s, i) => (/ADR-012|release policy|SSO standard|Support SLAs/.test(s.label) ? i : -1)).reduce((a, b) => Math.max(a, b));
  assert.ok(lastDecision < firstConflict);
  assert.ok(steps.length >= 6);
});

// ---- indexing lanes (bounded parallelism that never indexes one item twice at once)
test('an item always maps to the same lane, and items spread across a small fixed number of lanes', () => {
  assert.deepEqual(laneFor('confluence', '123'), laneFor('confluence', '123'));
  const lanes = new Set();
  for (let n = 0; n < 500; n++) lanes.add(laneFor('confluence', String(n)).key);
  assert.equal(lanes.size, INDEX_LANES);
  assert.equal(laneFor('jira', 'ABC-1').limit, 1);
});
