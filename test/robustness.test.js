import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPolicy } from '../src/ingest/pipeline.js';
import { scopedScore, isExcluded, THRESHOLDS } from '../src/settings.js';
import { isCheckable } from '../src/db/repo.js';
import { extractDecisions, checkableStatements } from '../src/engine/extract.js';
import { findConflicts, LedgerIndex } from '../src/engine/conflict.js';

const decision = (t, scopeKey) => ({ ...extractDecisions(t, { plain: true, native: true })[0], status: 'ACTIVE', scopeKey });

test('a ticket against a policy page counts in full: a space and a project are not two teams', () => {
  assert.equal(scopedScore(0.65, 'project:SALES', 'space:1', { crossScope: 'down-weight' }), 0.65);
  assert.equal(scopedScore(0.65, 'space:1', 'project:SALES', { crossScope: 'down-weight' }), 0.65);
  assert.equal(scopedScore(0.65, 'project:A', 'project:B', { crossScope: 'down-weight' }).toFixed(2), '0.52');
  assert.equal(scopedScore(0.65, 'project:SALES', 'space:1', { crossScope: 'same-scope-only' }), 0);
});

test('cross-scope policy: down-weight, same-scope-only, site-wide', () => {
  assert.equal(scopedScore(0.8, 'space:1', 'space:1', { crossScope: 'down-weight' }), 0.8);
  assert.equal(scopedScore(0.8, 'space:1', 'space:2', { crossScope: 'down-weight' }).toFixed(2), '0.64');
  assert.equal(scopedScore(0.8, 'space:1', 'space:2', { crossScope: 'same-scope-only' }), 0);
  assert.equal(scopedScore(0.8, 'space:1', 'space:2', { crossScope: 'site-wide' }), 0.8);
});

test('excluded scopes', () => {
  assert.ok(isExcluded('space:9', { excludedScopes: ['space:9'] }));
  assert.ok(!isExcluded('space:1', { excludedScopes: ['space:9'] }));
});

test('sensitivity changes what is flagged', () => {
  const idx = new LedgerIndex();
  idx.add('D1', decision('We decided to use PostgreSQL over MongoDB for the billing service.', 'space:1'));
  const raw = findConflicts(extractDecisions('For billing we will use MongoDB.', { plain: true }), idx, { threshold: 0 });
  const strict = applyPolicy(raw, 'space:1', { sensitivity: 'strict', crossScope: 'down-weight' });
  const broad = applyPolicy(raw, 'space:2', { sensitivity: 'broad', crossScope: 'down-weight' });
  assert.ok(THRESHOLDS.strict > THRESHOLDS.broad);
  assert.equal(raw[0].relation, 'REVERSAL');
  assert.ok(broad[0].flagged);
  assert.ok(strict[0].score >= broad[0].score);
});

test('same-scope-only never flags another space', () => {
  const idx = new LedgerIndex();
  idx.add('D1', decision('We decided to use PostgreSQL over MongoDB for the billing service.', 'space:1'));
  const raw = findConflicts(extractDecisions('For billing we will use MongoDB.', { plain: true }), idx, { threshold: 0 });
  const out = applyPolicy(raw, 'space:2', { sensitivity: 'broad', crossScope: 'same-scope-only' });
  assert.equal(out[0].flagged, false);
});

test('only statements with options or numbers are stored for reverse checks', () => {
  const st = checkableStatements('Backups will be kept for 7 days. Our cafeteria has vegetarian food.', { plain: true });
  const stored = st.filter(isCheckable).map((s) => s.statement);
  assert.ok(stored.some((s) => s.includes('7 days')));
  assert.ok(!stored.some((s) => s.includes('cafeteria')));
});

test('reverse check: a NEW decision flags an EXISTING statement', () => {
  // Existing content (indexed earlier) ...
  const existing = checkableStatements('We will deploy on Fridays after 4pm to avoid weekday traffic.', { plain: true });
  // ... then a decision is recorded later.
  const idx = new LedgerIndex();
  idx.add('NEW', decision('No production deploys on Fridays.', 'space:1'));
  const flagged = existing.flatMap((s) => applyPolicy(findConflicts([s], idx, { limit: 1, threshold: 0 }), 'space:1',
    { sensitivity: 'balanced', crossScope: 'down-weight' })).filter((f) => f.flagged);
  assert.equal(flagged.length, 1);
  assert.equal(flagged[0].relation, 'REVERSAL');
});

import { extractFromSentence as extractOne } from '../src/engine/extract.js';
test('no cue backtracks badly on a pathological sentence just under the length cap', () => {
  const pieces = ['we ', 'the ', 'was ', 'has been ', 'and ', 'a, ', 'x; ', 'is not ', 'over ', 'instead of ', 'to ', 'signed off ', ' - '];
  let worst = 0;
  for (const p of pieces) {
    for (const tail of ['', ' rejected', ' signed off by legal', ' over MongoDB']) {
      const s = (p.repeat(Math.ceil(395 / p.length)) + tail).slice(0, 399);
      for (const o of [{}, { native: true }]) { const t0 = performance.now(); extractOne(s, o); worst = Math.max(worst, performance.now() - t0); }
    }
  }
  assert.ok(worst < 100, `slowest sentence took ${worst.toFixed(1)} ms`);
});
