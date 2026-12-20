import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractDecisions, findConflicts, LedgerIndex, adf } from '../src/engine/index.js';

const one = (s) => extractDecisions(s, { plain: true })[0];

test('extracts adoption with alternative', () => {
  const d = one('We decided to use PostgreSQL over MongoDB for the billing service because of transactions.');
  assert.equal(d.polarity, 1);
  assert.deepEqual(d.chosen, ['postgres']);
  assert.deepEqual(d.rejected, ['mongo']);
});

test('extracts rejection', () => {
  const d = one('The team agreed not to deploy on Fridays.');
  assert.equal(d.polarity, -1);
  assert.ok(d.rejected.length);
});

test('extracts replace-with and from-to', () => {
  assert.deepEqual(one('We will replace Jenkins with GitHub Actions by Q3.').chosen, ['github-actions']);
  const d = one("We're migrating from AWS to GCP starting next quarter.");
  assert.deepEqual(d.chosen, ['gcp']);
  assert.deepEqual(d.rejected, ['aws']);
});

test('ignores hedged proposals and questions', () => {
  assert.equal(one('Maybe we should decide to use Kafka?'), undefined);
  assert.equal(one('Should we go with GraphQL'), undefined);
});

test('native Confluence decision items without cue phrases', () => {
  const doc = adf.doc(adf.h(2, 'Billing service datastore'), adf.decisions('Postgres for the billing service', 'No Friday deploys'));
  const ds = extractDecisions(doc);
  assert.equal(ds.length, 2);
  assert.equal(ds[0].source, 'native');
  assert.deepEqual(ds[0].chosen, ['postgres']);
  assert.equal(ds[1].polarity, -1);
});

test('skips UNDECIDED native items', () => {
  const doc = adf.doc(adf.decisions('Postgres for billing'));
  doc.content[0].content[0].attrs.state = 'UNDECIDED';
  assert.equal(extractDecisions(doc).length, 0);
});

function ledger(...stmts) {
  const idx = new LedgerIndex();
  stmts.forEach((s, i) => idx.add(`DEC-${i + 1}`, { ...one(s), status: 'ACTIVE' }));
  return idx;
}

test('flags reversal of a rejected option', () => {
  const idx = ledger(
    'We decided to use PostgreSQL over MongoDB for the billing service.',
    'The team agreed to hold the sprint review fortnightly.',
  );
  const f = findConflicts(extractDecisions('For billing we will use MongoDB to store invoices.', { plain: true }), idx);
  assert.equal(f[0].decisionId, 'DEC-1');
  assert.equal(f[0].relation, 'REVERSAL');
  assert.ok(f[0].flagged);
});

test('flags same-family conflict on same subject', () => {
  const idx = ledger('Decision: billing service runs on Postgres.');
  const f = findConflicts(extractDecisions('We are going with MySQL for the billing service.', { plain: true }), idx);
  assert.equal(f[0].relation, 'CONFLICT');
  assert.ok(f[0].flagged);
});

test('does not flag different subject in same family weakly', () => {
  const idx = ledger('Decision: billing service runs on Postgres.');
  const f = findConflicts(extractDecisions('We decided the marketing site analytics warehouse uses MySQL.', { plain: true }), idx);
  assert.ok(!f.length || !f[0].flagged, JSON.stringify(f[0]));
});

test('duplicate is linked not flagged', () => {
  const idx = ledger('We decided to use PostgreSQL for billing.');
  const f = findConflicts(extractDecisions('Agreed: billing stays on Postgres.', { plain: true }), idx);
  assert.equal(f[0].relation, 'DUPLICATE');
  assert.equal(f[0].flagged, false);
});

test('superseded decisions are ignored', () => {
  const idx = new LedgerIndex();
  idx.add('DEC-1', { ...one('We decided to use PostgreSQL over MongoDB for billing.'), status: 'SUPERSEDED' });
  assert.equal(findConflicts(extractDecisions('We will use MongoDB for billing.', { plain: true }), idx).length, 0);
});

test('opposite stance: friday deploys', () => {
  const idx = ledger('The team agreed not to deploy on Fridays.');
  const f = findConflicts(extractDecisions('Going forward we will deploy on Fridays after 4pm.', { plain: true }), idx);
  assert.ok(f.length, 'expected a finding');
  assert.equal(f[0].relation, 'REVERSAL');
});
