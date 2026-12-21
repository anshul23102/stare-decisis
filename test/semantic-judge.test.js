import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOptions } from '../src/semantic/mask.js';
import { semanticOverlap, SEMANTIC_MIN_SIM, bar, findConflicts, LedgerIndex, relate, contestedPairs } from '../src/engine/conflict.js';
import { extractFromSentence, checkableStatements } from '../src/engine/extract.js';

const d = (s) => extractFromSentence(s, { native: true });

test('masking takes product names out so the topic is what remains', () => {
  assert.equal(maskOptions('Staff sign in with Azure AD'), 'staff sign in with tool');
  assert.equal(maskOptions('Our identity provider is Okta'), 'our identity provider is tool');
  assert.equal(maskOptions('Invoices are kept in a relational database'), 'invoices are kept in a tool');
  assert.equal(maskOptions('We host everything on Google Cloud'), 'we host everything on tool');
});

test('similarity counts as topical overlap only above the measured line', () => {
  assert.equal(semanticOverlap(0.2), 0);
  assert.equal(semanticOverlap(SEMANTIC_MIN_SIM - 0.01), 0);
  assert.ok(semanticOverlap(SEMANTIC_MIN_SIM) >= 0.2, 'at the line it already counts as a clear overlap');
  assert.ok(semanticOverlap(0.9) <= 0.6, 'capped');
  assert.ok(semanticOverlap(0.6) > semanticOverlap(0.5));
});

test('plain sentences get a discounted bar only when the meaning evidence is strong', () => {
  assert.equal(bar(false, 0.45, 0.9), 0.45, 'decision-phrased text keeps the admin threshold');
  assert.equal(bar(true, 0.45, 0), 0.62, 'no meaning evidence: the strict bar');
  assert.equal(bar(true, 0.45, 0.3), 0.62, 'below the line: still strict');
  assert.ok(bar(true, 0.45, 0.55) < 0.62 && bar(true, 0.45, 0.55) >= 0.5, 'typical evidence: a modest discount');
  assert.ok(bar(true, 0.45, 0.9) >= 0.45, 'strongest evidence is still clamped at the admin threshold');
  assert.equal(bar(true, 0.8, 0.9), 0.8, 'never below the admin threshold');
});

test('same words-free restatement conflicts when similarity says it is the same topic', () => {
  const old = d('Our identity provider is Okta');
  const nu = d('Staff sign in with Azure AD');
  assert.equal(relate(nu, old).overlap, 0, 'no shared words, so word overlap is zero');
  assert.ok(relate(nu, old, { sim: 0.55 }).overlap > 0.2);
});

test('a candidate that shares no keywords can still be found and flagged through similarity', () => {
  const old = { ...d('Our identity provider is Okta'), status: 'ACTIVE' };
  const idx = new LedgerIndex(); idx.add('0', old);
  const st = checkableStatements('Staff sign in with Azure AD', { plain: true });
  assert.equal(findConflicts(st, idx, { threshold: 0.45 }).filter((f) => f.flagged).length, 0, 'keywords alone miss it');
  const semantic = new Map(st.map((s) => [s.statement, new Map([['0', 0.58]])]));
  const hits = findConflicts(st, idx, { threshold: 0.45, semantic }).filter((f) => f.flagged);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].decisionId, '0');
});

test('low similarity never creates a candidate that keywords would not', () => {
  const old = { ...d('Our identity provider is Okta'), status: 'ACTIVE' };
  const idx = new LedgerIndex(); idx.add('0', old);
  const st = checkableStatements('Staff sign in with Azure AD', { plain: true });
  const semantic = new Map(st.map((s) => [s.statement, new Map([['0', 0.2]])]));
  assert.equal(findConflicts(st, idx, { threshold: 0.45, semantic }).filter((f) => f.flagged).length, 0);
});

test('agreeing restatements are not conflicts even with high similarity', () => {
  const old = { ...d('Our identity provider is Okta'), status: 'ACTIVE' };
  const idx = new LedgerIndex(); idx.add('0', old);
  const st = checkableStatements('Everyone logs in through our central identity provider', { plain: true });
  const semantic = new Map(st.map((s) => [s.statement, new Map([['0', 0.75]])]));
  assert.equal(findConflicts(st, idx, { threshold: 0.45, semantic }).filter((f) => f.flagged).length, 0);
});

test('real-data regression: two unrelated "limits in days" are not a number conflict just because they sound alike', () => {
  // seen live: a help-centre line about card dispute limits was flagged against enterprise trial length
  const old = { ...d('Enterprise trials are capped at 14 days'), status: 'ACTIVE' };
  const nu = d('Visa and Mastercard set time limits for raising disputes, usually 120 days from the transaction date');
  assert.notEqual(relate(nu, old, { sim: 0.5 }).relation, 'CONFLICT', 'moderate similarity is not enough for a number clash');
  assert.equal(relate(d('Enterprise customers can trial for 30 days'), old, { sim: 0.5 }).relation, 'CONFLICT', 'shared words still make it a conflict');
});

test('contested means decisions that disagree, not just several decisions on a topic', () => {
  const mongo = { id: 'a', ...d('For the billing service we will use MongoDB to store invoices') };
  const retain = { id: 'b', ...d('Invoices are retained for 7 years in the primary database') };
  const pg = { id: 'c', ...d('We will use PostgreSQL over MongoDB for the billing service') };
  assert.equal(contestedPairs([mongo, retain]).length, 0, 'a storage choice and a retention rule do not clash');
  const pairs = contestedPairs([mongo, retain, pg]);
  assert.ok(pairs.some((p) => (p.a === 'a' && p.b === 'c') || (p.a === 'c' && p.b === 'a')), 'MongoDB versus PostgreSQL for billing does');
});
