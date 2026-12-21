import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractDecisions, findConflicts, LedgerIndex, checkableStatements } from '../src/engine/index.js';

const run = (ledger, sentence) => {
  const idx = new LedgerIndex();
  ledger.forEach((t, i) => { const d = extractDecisions(t, { plain: true, native: true })[0]; if (d) idx.add(String(i), { ...d, status: 'ACTIVE' }); });
  return findConflicts(checkableStatements(sentence, { plain: true }), idx).filter((x) => x.flagged);
};

test('a different customer tier is a different rule, not a conflict', () => {
  const ledger = ['Customer support response time for Premium customers is 4 hours.'];
  assert.equal(run(ledger, 'Free customers get a response within 48 hours.').length, 0);
});

test('different audiences are different rules', () => {
  assert.equal(run(['Okta is the single sign-on provider for employees.'], 'Partners sign in with Azure AD.').length, 0);
});

test('the same tier with a different number is still a conflict', () => {
  const ledger = ['Customer support response time for Premium customers is 4 hours.'];
  assert.ok(run(ledger, 'Premium customers will get a first response within 24 hours.').length > 0);
});

test('"kept" and "retained" are the same retention verb', () => {
  assert.ok(run(['Logs are retained for 90 days.'], 'Logs will be kept for 30 days.').length > 0);
});

test('a shared retention verb and unit is not a shared topic (logs versus backups)', () => {
  assert.equal(run(['Logs are retained for 90 days.'], 'Backups are kept for 30 days.').length, 0);
});

test('mobile frameworks are one family: Flutter against React Native', () => {
  assert.ok(run(['The mobile app will be built with React Native.'], 'The mobile app will be rewritten in Flutter.').length > 0);
});

test('hedged drafts are compared only on request and can never be a firm flag', () => {
  const idx = new LedgerIndex();
  const d = extractDecisions('We will use PostgreSQL over MongoDB for the billing service.', { plain: true, native: true })[0];
  idx.add('0', { ...d, status: 'ACTIVE' });
  const text = 'Maybe we could store invoices in MongoDB.';
  // page scanning: tentative talk is ignored, as before
  assert.equal(findConflicts(checkableStatements(text, { plain: true }), idx, { threshold: 0 }).length, 0);
  // an explicit check sees it, but only as a lower-confidence finding
  const hints = findConflicts(checkableStatements(text, { plain: true, includeHedged: true }), idx, { threshold: 0 });
  assert.ok(hints.length > 0);
  assert.ok(hints.every((h) => h.flagged === false));
});

import { applyPolicy } from '../src/ingest/pipeline.js';
test('the admin policy cannot turn a hedged finding into a firm flag', () => {
  const f = { relation: 'REVERSAL', score: 0.95, hedged: true, existing: { scopeKey: null }, newSource: 'statement' };
  assert.equal(applyPolicy([f], null, { sensitivity: 'sensitive' })[0].flagged, false);
});
