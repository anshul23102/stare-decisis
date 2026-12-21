import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFromSentence } from '../src/engine/extract.js';
import { buildEvidence } from '../src/engine/evidence.js';

const dec = (s) => ({ ...extractFromSentence(s, { native: true }), status: 'ACTIVE' });

test('evidence names what each side says and the rule that fired', () => {
  const e = buildEvidence({ statement: 'We will store invoices in MongoDB.', relation: 'REVERSAL', score: 0.7 }, dec('We will use PostgreSQL over MongoDB for the billing service.'));
  assert.match(e.steps[0].detail, /mongo/i);
  assert.match(e.steps[1].detail, /rules out mongo/i);
  assert.match(e.steps[3].detail, /ruled out/i);
  assert.equal(e.checks.length, 5);
  assert.ok(e.checks.every((c) => !c.cleared), 'nothing clears a clean reversal');
});

test('evidence shows a check that points the other way instead of hiding it', () => {
  const e = buildEvidence({ statement: 'Free customers get a response within 48 hours.', relation: 'CONFLICT', score: 0.6 }, dec('Customer support response time for Premium customers is 4 hours.'));
  const plans = e.checks.find((c) => /plans or audiences/i.test(c.name));
  assert.ok(plans.cleared);
  assert.match(e.headline, /check below points the other way/);
});

test('similarity from the meaning layer is reported only when given', () => {
  const f = { statement: 'Customer invoices will be stored in a document database.', relation: 'REVERSAL', score: 0.6 };
  const d = dec('We will use PostgreSQL over MongoDB for the billing service.');
  assert.match(buildEvidence(f, d).steps[2].detail, /not used/);
  assert.match(buildEvidence(f, d, { sim: 0.7 }).steps[2].detail, /0\.70/);
});

test('shared topic words are shown as readable words, not internal stems', () => {
  const e = buildEvidence({ statement: 'Billing invoices will be stored in MongoDB.', relation: 'REVERSAL', score: 0.7 }, dec('We will use PostgreSQL over MongoDB for the billing service.'));
  assert.match(e.steps[2].detail, /billing/);
  assert.doesNotMatch(e.steps[2].detail, /\bbilli\b/);
});

test('internal matching phrases are not shown as options, and numbers read naturally', () => {
  const e = buildEvidence({ statement: 'Sales leadership approved this: Enterprise trials will be extended to 30 days starting next month', relation: 'CONFLICT', score: 0.7 }, dec('Enterprise trials are capped at 14 days'));
  assert.match(e.steps[0].detail, /sets 30 days/);
  assert.match(e.steps[1].detail, /sets 14 days/);
  assert.doesNotMatch(e.steps[0].detail + e.steps[1].detail, /picks enterprise/);
});
