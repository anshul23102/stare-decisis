import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explainFinding, explainInWords, confidenceBand, ageInDays, stanceOf } from '../src/engine/explain.js';

const NOW = Date.parse('2026-12-21T00:00:00Z');

test('confidence bands follow the score', () => {
  assert.equal(confidenceBand(0.9).level, 'high');
  assert.equal(confidenceBand(0.6).level, 'medium');
  assert.equal(confidenceBand(0.4).level, 'low');
});

test('age is computed from the date, tolerant of Confluence and Jira formats', () => {
  assert.equal(ageInDays('2026-12-11 10:00:00', NOW), 9);
  assert.equal(ageInDays(null, NOW), null);
  assert.equal(ageInDays('not a date', NOW), null);
});

test('a recent strong reversal tells the person to align or talk to the owner', () => {
  const e = explainFinding({ relation: 'REVERSAL', score: 0.85, reason: 'Chooses "mongo", which an earlier decision ruled out.', decision: { decidedAt: '2026-12-01' } }, { now: NOW });
  assert.equal(e.confidence.level, 'high');
  assert.match(e.points.join(' '), /recent/);
  assert.match(e.nextSteps[0], /Align/);
});

test('an old decision prompts checking whether it still holds', () => {
  const e = explainFinding({ relation: 'CONFLICT', score: 0.7, reason: 'Picks "a" where an earlier decision picked "b" for a similar scope.', decision: { decidedAt: '2024-01-01' } }, { now: NOW });
  assert.match(e.points.join(' '), /out of date/);
  assert.match(e.nextSteps[0], /still holds/);
});

test('a weak match is framed as a possible false alarm with the dismiss path', () => {
  const e = explainFinding({ relation: 'CONFLICT', score: 0.5, reason: 'Picks "a" where an earlier decision picked "b" for a similar scope.', decision: {} }, { now: NOW });
  assert.equal(e.confidence.level, 'low');
  assert.match(e.points.join(' '), /different products/);
  assert.match(e.nextSteps[0], /Not a conflict/);
  assert.match(explainInWords({ relation: 'CONFLICT', score: 0.5, reason: 'x' }, { now: NOW }), /false alarm/);
});

test('stance: newest active decision wins, competing decisions and staleness are called out', () => {
  const one = stanceOf([{ status: 'ACTIVE', decidedAt: '2026-12-01' }, { status: 'SUPERSEDED', decidedAt: '2025-01-01' }], { now: NOW });
  assert.equal(one.competing, false);
  assert.equal(one.replacedCount, 1);
  assert.match(one.summary, /replacing 1 earlier/);
  const consistent = stanceOf([{ status: 'ACTIVE', decidedAt: '2026-12-01' }, { status: 'ACTIVE', decidedAt: '2026-06-01' }], { now: NOW });
  assert.equal(consistent.competing, false, 'two decisions that do not disagree are not contested');
  assert.match(consistent.summary, /consistent/);
  const clash = stanceOf([{ status: 'ACTIVE', decidedAt: '2026-12-01' }, { status: 'ACTIVE', decidedAt: '2026-06-01' }], { now: NOW, conflicts: [{ a: 'x', b: 'y', reason: 'Picks "mongo" where the other picked "postgres".' }] });
  assert.equal(clash.competing, true);
  assert.match(clash.summary, /disagree/);
  assert.equal(stanceOf([{ status: 'ACTIVE', decidedAt: '2024-01-01' }], { now: NOW }).stale, true);
  assert.match(stanceOf([], { now: NOW }).summary, /No decision/);
});

test('options are named the way people write them', async () => {
  const { spelled } = await import('../src/engine/text.js');
  assert.equal(spelled('mongo', 'We will use MongoDB to store invoices'), 'MongoDB');
  assert.equal(spelled('azure-ad', 'roll out Azure AD for sign-on'), 'Azure AD');
  assert.equal(spelled('friday', 'No production deploys on Fridays'), 'Friday');
  assert.equal(spelled('unknown', 'nothing here'), 'unknown');
});

test('a decision that was only related, or agrees, is not described as a conflict', () => {
  const agrees = explainInWords({ relation: 'DUPLICATE', score: 0.41, reason: 'Restates the decision on PostgreSQL.', flagged: false }, { now: NOW });
  assert.match(agrees, /^Agrees with an earlier decision/);
  const related = explainInWords({ relation: 'RELATED', score: 0.22, reason: 'Covers the same topic.', flagged: false }, { now: NOW });
  for (const t of [agrees, related]) assert.doesNotMatch(t, /different way|false alarm/);
  assert.match(explainInWords({ relation: 'CONFLICT', score: 0.8, reason: 'x', flagged: true }, { now: NOW }), /different way/);
});
