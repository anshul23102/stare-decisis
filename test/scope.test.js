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
