import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stanceOf, valueClash, complementaryRanges, geographiesIn } from '../src/engine/stance.js';
import { quantities } from '../src/engine/text.js';
import { extractDecisions, findConflicts, LedgerIndex, checkableStatements } from '../src/engine/index.js';

const run = (ledger, sentence) => {
  const idx = new LedgerIndex();
  ledger.forEach((t, i) => { const d = extractDecisions(t, { plain: true, native: true })[0]; if (d) idx.add(String(i), { ...d, status: 'ACTIVE' }); });
  return findConflicts(checkableStatements(sentence, { plain: true }), idx).filter((f) => f.flagged);
};

test('stance: restrictions and permissions are told apart, and "not allowed" is not read as "allowed"', () => {
  assert.equal(stanceOf('Production deploys are frozen until January.'), 'RESTRICT');
  assert.equal(stanceOf('Contractors are not allowed to access the database.'), 'RESTRICT');
  assert.equal(stanceOf('Exports must be approved by the officer.'), 'RESTRICT');
  assert.equal(stanceOf('Exports can go out without approval.'), 'PERMIT');
  assert.equal(stanceOf('Sign-off is no longer required.'), 'PERMIT');
  assert.equal(stanceOf('The deploy freeze is lifted.'), 'PERMIT', 'lifting a freeze is one act, not two clashing words');
  assert.equal(stanceOf('Beta is enabled only for staff.'), 'RESTRICT');
  assert.equal(stanceOf('The server is open to the whole company.'), 'PERMIT');
  assert.equal(stanceOf('Production deploys resume on Jan 4.'), null);
  assert.equal(stanceOf('No production deploys on Fridays.'), 'RESTRICT', 'the "No X" rule form');
  assert.equal(stanceOf('Fully remote from now on - no mandatory office days.'), 'PERMIT', 'no mandatory X removes a requirement');
  assert.equal(stanceOf('Sign-off is no longer required.'), 'PERMIT');
});

test('value sets clash only when disjoint: an addition is not a contradiction', () => {
  assert.ok(valueClash('Meet on Mondays and Wednesdays', 'Meet on Tuesdays and Fridays'));
  assert.equal(valueClash('Meet on Mondays and Wednesdays', 'Meet on Mondays and Wednesdays at 10'), null);
  assert.equal(valueClash('Hosted in eu-west-1', 'Add a us-east-1 replica while eu-west-1 stays primary'), null);
  assert.ok(valueClash('Hosted in eu-west-1', 'Move to us-east-1'));
  assert.ok(valueClash('Released under the MIT license', 'Now under GPL-3.0'));
  assert.equal(valueClash('Released under LGPL', 'Released under LGPL-2.1'), null);
});

test('complementary ranges and different jurisdictions are not conflicts', () => {
  assert.ok(complementaryRanges('Claims over $500 require approval', 'Claims under $500 are approved by the manager'));
  assert.equal(complementaryRanges('Claims over $500 need VP', 'Claims over $900 need CFO'), false);
  assert.deepEqual([...geographiesIn('UK customer data in eu-west-2')], ['uk']);
});

test('numbers: thousands separators, business hours and currencies', () => {
  assert.deepEqual(quantities('up to $2,000')[0], { value: 2000, unit: 'money' });
  assert.equal(quantities('answered within 8 business hours')[0].unit, 'hour');
  assert.equal(quantities('above 200 dollars')[0].unit, 'money');
  assert.equal(quantities('1,000 requests per minute')[0].value, 1000);
});

test('conflicts: a permission flip, a lifted freeze and a weekday clash are found on a shared subject', () => {
  assert.ok(run(['Production deploys are frozen from Dec 20 through Jan 3.'], 'The deploy freeze is lifted; we can ship on Dec 28.').length > 0);
  assert.ok(run(['Contractors are not allowed to access the production database.'], 'Contractors are allowed to read the production database.').length > 0);
  assert.ok(run(['The team meets in the office on Mondays and Wednesdays.'], "We'll be in the office on Tuesdays and Fridays from February.").length > 0);
  assert.ok(run(['Beta features are enabled only for internal staff.'], 'Beta features are enabled for all customers.').length > 0, 'an exclusive rule is broken by letting others in');
});

test('conflicts: lifting a "No X" rule is found', () => {
  assert.ok(run(['No production deploys on Fridays.'], 'We are lifting the Friday deploy ban for the platform team.').length > 0);
  assert.ok(run(['No production deploys on Fridays.'], 'Production deploys are now allowed on Fridays.').length > 0);
  assert.equal(run(['No production deploys on Fridays.'], 'Production deploys are allowed on Tuesdays and Thursdays.').length, 0);
});

test('conflicts: agreements, other scopes and complementary rules stay quiet', () => {
  assert.equal(run(['Production deploys are frozen from Dec 20 through Jan 3.'], 'Production deploys resume on Jan 4.').length, 0);
  assert.equal(run(['Customer data is stored only in the eu-central-1 region.'], 'Marketing data is stored in us-east-1.').length, 0, 'marketing is a different scope');
  assert.equal(run(['EU customer data is stored only in the eu-west-1 region.'], 'UK customer data will be stored in eu-west-2.').length, 0, 'UK is a different jurisdiction');
  assert.equal(run(['Expense claims over $500 require VP approval.'], 'Expense claims under $500 can be approved by the line manager.').length, 0);
  assert.equal(run(['The team agreed not to deploy on Fridays.'], 'The team agreed to deploy on Tuesdays and Thursdays.').length, 0, 'a ban and an allowed day are consistent');
  assert.equal(run(['The payments API is licensed under Apache-2.0.'], 'The payments SDK for Android is licensed under MIT.').length, 0, 'an SDK is not the API');
  assert.ok(run(['The payments API is licensed under Apache-2.0.'], 'The payments API is now under the GPL-3.0 license.').length > 0);
  assert.equal(run(['The free tier API rate limit is 60 requests per minute.'], 'Paid tier rate limit is set to 1,000 requests per minute.').length, 0, '"free tier" is one token');
});

test('identifiers and numbered labels are not quantities: P2, Sev1, "Line 3", "version 4"', () => {
  assert.deepEqual(quantities('P2 tickets get a first response within 4 hours').map((q) => q.unit), ['hour']);
  assert.deepEqual(quantities('Sev1 incidents page within 5 minutes').map((q) => q.unit), ['minute']);
  assert.deepEqual(quantities('Line 3 runs two shifts').map((q) => q.unit), ['shift']);
  assert.deepEqual(quantities('version 4 ships in 3 weeks').map((q) => q.unit), ['week']);
});

test('numbered labels name different things, so their numbers cannot clash', () => {
  assert.equal(run(['Customer support P1 tickets get a first human response within 30 minutes.'], 'P2 tickets get a first response within 4 hours.').length, 0);
  assert.equal(run(['Line 3 runs two shifts per day.'], 'Line 4 will run three shifts during peak season.').length, 0);
  assert.ok(run(['Customer support P1 tickets get a first human response within 30 minutes.'], 'P1 tickets get a first response within 4 hours.').length > 0, 'the same label still clashes');
});

test('different subsystems and different kinds of artifact are compared separately', () => {
  assert.equal(run(['We decided to use PostgreSQL over MongoDB for the billing service.'], 'We decided the analytics warehouse uses MySQL.').length, 0, 'analytics is not billing');
  assert.equal(run(['The payments API is licensed under Apache-2.0.'], 'The payments SDK for Android is licensed under MIT.').length, 0, 'same subsystem, different artifact');
  assert.ok(run(['We decided to use PostgreSQL over MongoDB for the billing service.'], 'We will use MySQL for the billing service.').length > 0, 'the same subsystem still clashes');
});

test('permitting what a restriction already names is not a flip: "allowed on Wednesdays and Fridays" against "only on Wednesdays and Fridays"', () => {
  assert.equal(run(['Remote work is allowed only on Wednesdays and Fridays.'], 'Remote work is allowed on Wednesdays and Fridays after a team lead agrees.').length, 0);
});
