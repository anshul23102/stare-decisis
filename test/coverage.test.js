import { test } from 'node:test';
import assert from 'node:assert/strict';
import { topicWords, coverage } from '../src/engine/coverage.js';

const ledger = [
  { statement: 'Going forward product strategy for the mobile app focuses on performance and user experience', containerTitle: 'Mobile Portfolio QBR' },
  { statement: 'We will use PostgreSQL over MongoDB for the billing service', containerTitle: 'ADR-012: Datastore for the billing service' },
];

test('question scaffolding is not a topic', () => {
  const w = topicWords('What have we decided about our pricing for the mobile app?');
  assert.ok(w.some((x) => x.startsWith('prici') || x.startsWith('pric')));
  assert.ok(!w.some((x) => x.startsWith('decid')));
});

test('pricing is reported as uncovered even though the mobile app is covered', () => {
  const c = coverage('What have we decided about our pricing for the mobile app?', [ledger[0]]);
  assert.ok(c.uncovered.some((x) => x.startsWith('pric')), JSON.stringify(c));
  assert.ok(c.matched[0].some((x) => x.startsWith('mobil')));
});

test('a question the ledger covers has no uncovered topic words', () => {
  const c = coverage('database for billing', [ledger[1]]);
  assert.ok(!c.uncovered.some((x) => x.startsWith('bill')));
});

test('no results means every topic word is uncovered', () => {
  const c = coverage('pricing for the mobile app', []);
  assert.deepEqual(c.uncovered, c.queryWords);
});

test('uncovered words are shown as the person typed them', () => {
  const c = coverage('What have we decided about our pricing for the mobile app?', [ledger[0]]);
  assert.ok(c.uncovered.includes('pricing'), JSON.stringify(c));
});
