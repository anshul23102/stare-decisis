import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacets, parsePeriod, inForce, modalityOf, requiresOf } from '../src/engine/facets.js';
import { extractFromSentence } from '../src/engine/extract.js';
import { relate, findConflicts, LedgerIndex } from '../src/engine/conflict.js';

const d = (s) => extractFromSentence(s, { native: true });

test('explicit dates and periods are read, vague ones are left alone', () => {
  assert.deepEqual(parsePeriod('31 March 2027'), { start: '2027-03-31', end: '2027-03-31' });
  assert.deepEqual(parsePeriod('March 2027'), { start: '2027-03-01', end: '2027-03-31' });
  assert.deepEqual(parsePeriod('Q3 2027'), { start: '2027-07-01', end: '2027-09-30' });
  assert.deepEqual(parsePeriod('2027-06-15'), { start: '2027-06-15', end: '2027-06-15' });
  assert.equal(parsePeriod('next quarter'), null);
  assert.equal(parsePeriod('Q3'), null, 'no year, so we do not guess');
});

test('validity window comes from until / effective phrases only', () => {
  assert.deepEqual(extractFacets('Trials are capped at 14 days until 31 March 2027').validity, { until: '2027-03-31' });
  assert.deepEqual(extractFacets('Remote work is allowed effective 1 February 2027').validity, { from: '2027-02-01' });
  assert.equal(extractFacets('We migrate from Jenkins to GitHub Actions').validity, undefined, '"from Jenkins" is not a date');
  assert.equal(inForce({ validity: { until: '2020-01-01' } }, '2026-12-21'), false);
  assert.equal(inForce({ validity: { until: '2030-01-01' } }, '2026-12-21'), true);
  assert.equal(inForce({}, '2026-12-21'), true);
});

test('exceptions and scope limits', () => {
  assert.ok(extractFacets('We use Okta for SSO, except for contractors').exceptions.includes('contractor'));
  assert.ok(extractFacets('Use Azure AD only for the partner portal').onlyFor.includes('partner'));
  assert.ok(extractFacets('Stripe for payments in EU only').onlyFor.length > 0);
});

test('modality says how binding a decision is', () => {
  assert.equal(modalityOf('Jenkins must be retired'), 'MUST');
  assert.equal(modalityOf('We should prefer Postgres'), 'SHOULD');
  assert.equal(modalityOf('Contractors may use personal laptops'), 'MAY');
  assert.equal(modalityOf('We will use Okta'), 'WILL');
});

test('dependencies are only recorded for named technologies', () => {
  assert.deepEqual(requiresOf('The billing service requires PostgreSQL'), ['postgres']);
  assert.deepEqual(requiresOf('Reporting depends on Kafka'), ['kafka']);
  assert.deepEqual(requiresOf('The launch requires a lot of coordination'), []);
});

test('an expired decision no longer conflicts with anything', () => {
  const old = { ...d('We will use Jenkins for CI until 31 March 2020'), status: 'ACTIVE' };
  assert.ok(old.facets.validity.until);
  const idx = new LedgerIndex(); idx.add('old', old);
  const hits = findConflicts([d('We will use GitHub Actions for CI')], idx, { threshold: 0 });
  assert.equal(hits.filter((h) => h.flagged).length, 0);
});

test('an exception carves a scope out of a decision', () => {
  const old = d('We will use Okta for single sign-on, except for contractors');
  const asked = d('Contractors will use Azure AD for single sign-on');
  assert.notEqual(relate(asked, old).relation, 'CONFLICT');
  assert.notEqual(relate(asked, old).relation, 'REVERSAL');
  // while employees are still covered
  assert.ok(['CONFLICT', 'REVERSAL'].includes(relate(d('Employees will use Azure AD for single sign-on'), old).relation));
});

test('a scope-limited decision does not bind other scopes', () => {
  const old = d('We will use Azure AD for single sign-on only for the partner portal');
  assert.ok(!['CONFLICT', 'REVERSAL'].includes(relate(d('Employees will use Okta for single sign-on'), old).relation));
});

test('a preference is a weaker thing to contradict than a requirement', () => {
  const must = d('The billing service must use PostgreSQL');
  const should = d('The billing service should use PostgreSQL');
  const nu = d('The billing service will use MongoDB');
  assert.ok(relate(nu, must).strength > relate(nu, should).strength);
});

test('a dependency makes an implied conflict visible', () => {
  const old = d('The billing service requires PostgreSQL');
  const nu = d('We will not use PostgreSQL anywhere');
  const r = relate(nu, old);
  assert.ok(['CONFLICT', 'REVERSAL'].includes(r.relation), r.relation);
  assert.match(r.reason, /requires|depends/i);
});
