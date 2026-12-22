import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relate, findConflicts, LedgerIndex } from '../src/engine/conflict.js';
import { extractFromSentence, checkableStatements } from '../src/engine/extract.js';
import { quantities } from '../src/engine/text.js';

const D = (t) => extractFromSentence(t, { native: true });
const clash = (nu, old, sim = 0.6) => ['CONFLICT', 'REVERSAL'].includes(relate(D(nu), D(old), { sim }).relation);
const yes = (nu, old) => assert.equal(clash(nu, old), true, `should conflict: ${nu} / ${old}`);
const no = (nu, old) => assert.equal(clash(nu, old), false, `should not conflict: ${nu} / ${old}`);

test('amounts written with a hyphen and data sizes are read', () => {
  assert.equal(quantities('a 30-day trial')[0].days, 30);
  assert.equal(quantities('a two-month trial')[0].days, 60);
  assert.equal(quantities('1 TB of storage')[0].value, 1000);
});
test('a limit is broken by more, not by less', () => {
  yes('Acme will get a 30-day Enterprise trial', 'Enterprise trials are capped at 14 days');
  no('Acme will get a 7-day Enterprise trial', 'Enterprise trials are capped at 14 days');
  no('Audit logs are kept for 10 years', 'Audit logs are kept for at least 7 years');
  no('Discounts of 10% are approved by the sales manager', 'Discounts above 20% need CFO approval');
  no('A 35% discount for Acme has CFO approval', 'Discounts above 20% need CFO approval');
});
test('numbers about different things do not clash', () => {
  no('Starter trials run for 30 days', 'Enterprise trials are capped at 14 days');
  no('Phones are replaced every 2 years', 'Laptops are replaced every 4 years');
  no('Monthly plans are refundable within 7 days', 'Annual plans are refundable only within 30 days of purchase');
  no('Customer accounts are created within 2 days', 'Customer accounts are deleted after 12 months of inactivity');
});
test('doing what was forbidden', () => {
  yes('We will share customer emails with our marketing vendor', 'We do not share customer data with third-party marketing vendors');
  no('Customer data is shared with the support team', 'We do not share customer data with third-party marketing vendors');
  yes('Give the design contractors access to the HR system', 'Contractors must not have access to the HR system');
  no('Contractors have access to the design system', 'Contractors must not have access to the HR system');
});
test('going around the only route, days, rhythm and permissions', () => {
  yes('The contract will be signed in Adobe Sign', 'Contracts are signed only through DocuSign');
  no('The supplier contract is reviewed by Legal', 'Contracts are signed only through DocuSign');
  yes('Customer support will also run on Saturdays', 'Customer support is available on weekdays only');
  yes('Marketing emails go out every day in December', 'Marketing emails are sent at most twice a week');
  no('One marketing email is sent every week', 'Marketing emails are sent at most twice a week');
  yes('Working from abroad is not allowed', 'Employees may work from abroad for up to 20 days a year');
  yes('We recorded the customer interview without consent', 'Customer interviews are never recorded without written consent');
  no('Employees may access the production database through the bastion host', 'Contractors are not allowed to access the production database');
});

test('ordinary prose that merely shares a word with a rule is not a conflict', () => {
  const prose = (t) => ({ ...D(t), source: 'statement', unprompted: true });
  const rel = (nu, old) => relate(prose(nu), D(old), { sim: 0.6 }).relation;
  assert.equal(rel('Users with higher performance needs can use a third-party library', 'The standard library must not depend on third-party packages'), 'RELATED');
  assert.equal(rel('It accepts a single argument and can be used as the return type of a function', 'Product returns are accepted only with a receipt'), 'RELATED');
});
test('the verb "go" is not the language Go', () => {
  assert.deepEqual(D('Newsletters go out once a month').chosen, []);
  assert.deepEqual(D('We will write the gateway in Go').chosen, ['go']);
});

test('a ban on one kind of thing does not cover the other kinds', () => {
  const joint = 'We do not offer joint accounts in Tally, so each user should have their own';
  no('Some countries have restrictions on the type of account we can offer Tally balances to', joint);
  no('Users can receive their payments in USD to their Tally account', joint);
  no('Tally offers account details for both domestic and international payments', joint);
  yes('We will offer joint accounts in Tally from March', joint);
});

test('a case below the line of a rule is not touched by it, a case above it is', async () => {
  const { relate } = await import('../src/engine/conflict.js'); const { extractFromSentence } = await import('../src/engine/extract.js');
  const d = (s) => extractFromSentence(s, { native: true });
  const rule = d('Invoices over $10,000 require two signatures');
  assert.equal(relate(d('One signature is enough for an invoice of $900'), rule, { sim: 0.8 }).relation, 'RELATED');
  assert.equal(relate(d('A $14,000 invoice needs one signature'), rule, { sim: 0.8 }).relation, 'CONFLICT');
});

test('opposites name two different things, the same word does not', async () => {
  const { relate } = await import('../src/engine/conflict.js'); const { extractFromSentence } = await import('../src/engine/extract.js');
  const d = (s) => extractFromSentence(s, { native: true });
  const rule = d('The summer course costs 60 euros');
  assert.equal(relate(d('The winter course costs 90 euros'), rule, { sim: 0.8 }).relation, 'RELATED');
  assert.equal(relate(d('The summer course costs 90 euros'), rule, { sim: 0.8 }).relation, 'CONFLICT');
});

test('removing a limit clashes with the limit, for the same thing only', async () => {
  const { liftsLimit, perWeek } = await import('../src/engine/commitments.js');
  const rule = 'Enterprise trials are capped at 14 days';
  assert.ok(liftsLimit(rule, 'Enterprise trials are unlimited.'));
  assert.ok(liftsLimit(rule, 'Enterprise trials have no end date.'));
  assert.equal(liftsLimit(rule, 'Starter trials are unlimited.'), null);
  assert.equal(liftsLimit(rule, 'Seats in Enterprise trials are unlimited.'), null);
  assert.equal(liftsLimit(rule, 'Enterprise trials are not unlimited.'), null);
  assert.equal(liftsLimit('Enterprise trials include all features', 'Enterprise trials are unlimited.'), null);
  assert.equal(perWeek('Release trains run on a fortnightly cadence'), 0.5);
  assert.equal(perWeek('every two weeks'), 0.5);
});

test('limits that are turned round, things that only look alike, and names ruled out in either order', async () => {
  const { extractFromSentence, checkableStatements } = await import('../src/engine/extract.js');
  const { relate } = await import('../src/engine/conflict.js');
  const rel = (d, s, sim = 0.6) => relate(checkableStatements(s, { plain: true })[0], { ...extractFromSentence(d, { native: true }), status: 'ACTIVE' }, { sim }).relation;
  const clash = [
    ['Warranty claims are accepted for up to 24 months after purchase.', 'Warranty claims are refused after 12 months.'],
    ['Gifts from suppliers above 50 euros must be declined.', 'Sofia accepted a 200 euro gift basket from a supplier.'],
    ['We chose Miro for whiteboarding and ruled out Mural.', 'The design sprint will run on a Mural board.'],
  ];
  const fine = [
    ['Warranty claims are accepted for up to 24 months after purchase.', 'Warranty claims are refused after 24 months.'],
    ['Gifts from suppliers above 50 euros must be declined.', 'Sofia declined a 200 euro gift basket from a supplier.'],
    ['Gifts from suppliers above 50 euros must be declined.', 'Sofia accepted a 20 euro gift basket from a supplier.'],
    ['The choir rehearses on Tuesday evenings.', 'The orchestra rehearses on Thursday evenings.'],
    ['Lost badges are replaced within 24 hours.', 'Lost keys are replaced within 3 days.'],
    ['The summer party budget is 6,000 euros.', 'Tickets for the summer party cost 10 euros.'],
    ['Temporary staff must not handle cash.', 'Permanent staff handle cash at the till.'],
    ['We chose Sonos for the lobby music and ruled out Bose.', 'The meeting rooms use Bose headphones.'],
  ];
  for (const [d, s] of clash) assert.ok(['CONFLICT', 'REVERSAL'].includes(rel(d, s)), `${d} / ${s}`);
  for (const [d, s] of fine) assert.ok(!['CONFLICT', 'REVERSAL'].includes(rel(d, s)), `${d} / ${s}`);
  assert.equal(rel('The choir rehearses on Tuesday evenings.', 'The choir rehearses on Thursday evenings.'), 'CONFLICT');
});

test('a sentence that stays inside a limit is settled by the rules, and one that breaks it is not', async () => {
  const { respectsLimit, otherThing } = await import('../src/engine/commitments.js');
  const inside = [
    ['Marketing emails are sent at most twice a week.', 'One marketing email is sent every week.'],
    ['Customer support is available on weekdays only.', 'Customer support is available from Monday to Friday.'],
    ['Deliveries over 50 kg need a second driver.', 'Deliveries of 20 kg need one driver.'],
  ];
  const outside = [
    ['Marketing emails are sent at most twice a week.', 'Marketing emails are sent five times a week.'],
    ['Customer support is available on weekdays only.', 'Customer support is available on Saturdays.'],
    ['Customer support is available on weekdays only.', 'Customer support is not available on Mondays.'],
    ['Deliveries over 50 kg need a second driver.', 'Deliveries of 80 kg need one driver.'],
    ['Customer support is available on weekdays only.', 'Customer support is available 24/7.'],
  ];
  for (const [d, s] of inside) assert.ok(respectsLimit(d, s), `${d} / ${s}`);
  for (const [d, s] of outside) assert.equal(respectsLimit(d, s), null, `${d} / ${s}`);
  assert.ok(otherThing('Exit interviews are run by the People team.', 'Job interviews are run by the hiring manager.'));
  assert.ok(!otherThing('Exit interviews are run by the People team.', 'Exit interviews are run by the line manager.'));
});

test('how often and how long are two measures, so different numbers are not a clash', () => {
  const flags = (rule, s) => { const idx = new LedgerIndex(); idx.add('0', { ...extractFromSentence(rule, { native: true }), status: 'ACTIVE' }); const sts = checkableStatements(s, { plain: true });
    return findConflicts(sts, idx, { semantic: new Map(sts.map((x) => [x.statement, new Map([['0', 0.75]])])) }).some((f) => f.flagged); };
  assert.equal(flags('Backups are kept for 30 days.', 'Backups run every 6 days.'), false);
  assert.equal(flags('Refurbished phones come with a one-year warranty.', 'Company phones are replaced every two years.'), false);
  assert.equal(flags('Refurbished phones come with a one-year warranty.', 'The refurbished phone broke after eight months, so we repair it for free.'), false);
  assert.equal(flags('Refurbished phones come with a one-year warranty.', 'Refurbished phones have a two-year warranty.'), true);
  assert.equal(flags('Laptops are replaced every four years.', 'Laptops are replaced after two years.'), true);
  assert.equal(flags('Backups are kept for 30 days.', 'Backups are kept for 6 days.'), true);
});

test('allowing one thing does not break a rule about another thing', () => {
  const flags = (rule, s) => { const idx = new LedgerIndex(); idx.add('0', { ...extractFromSentence(rule, { native: true }), status: 'ACTIVE' }); const sts = checkableStatements(s, { plain: true });
    return findConflicts(sts, idx, { semantic: new Map(sts.map((x) => [x.statement, new Map([['0', 0.75]])])) }).some((f) => f.flagged); };
  assert.equal(flags('Candles are not allowed in the hotel rooms.', 'Pets are allowed in the hotel rooms.'), false);
  assert.equal(flags('Tenants may not paint the walls.', 'Tenants can paint their garden fence.'), false);
  assert.equal(flags('Candles are not allowed in the hotel rooms.', 'Candles are allowed in the hotel rooms.'), true);
  assert.equal(flags('Tenants may not paint the walls.', 'Tenants can paint the walls in any colour they like.'), true);
  assert.equal(flags('Contractors may not access the production database.', 'Contractors can access the production database.'), true);
});

test('a repeated ordinary word is not the same choice, so the second reader may still speak', () => {
  const settled = (rule, s) => { const idx = new LedgerIndex(); idx.add('0', { ...extractFromSentence(rule, { native: true }), status: 'ACTIVE' }); const sts = checkableStatements(s, { plain: true });
    return !!findConflicts(sts, idx, { semantic: new Map(sts.map((x) => [x.statement, new Map([['0', 0.79]])])), threshold: 0 })[0]?.settled; };
  assert.equal(settled('Investors get the quarterly report by post.', 'Investors receive the quarterly report as a PDF by email.'), false);
  assert.equal(settled('We use Slack for team chat.', 'We use Slack for all team chat.'), true);
});

test('a clash of days names the new day first, in full', () => {
  const [o, n] = ['Webinars are held on Thursdays.', 'Webinars are held on Mondays.'].map((s) => extractFromSentence(s, { native: true }));
  assert.equal(relate(n, o, { sim: 0.9 }).reason, 'Says Monday where an earlier decision says Thursday.');
});

test('a tool ruled out for one team is not ruled out for another', () => {
  const flags = (s) => { const idx = new LedgerIndex(); idx.add('0', { ...extractFromSentence('We chose Trello for the event team and ruled out Asana.', { native: true }), status: 'ACTIVE' }); const sts = checkableStatements(s, { plain: true });
    return findConflicts(sts, idx, { semantic: new Map(sts.map((x) => [x.statement, new Map([['0', 0.7]])])) }).some((f) => f.flagged); };
  assert.equal(flags('The marketing team plans its work in Asana.'), false);
  assert.equal(flags('The event team plans its work in Asana.'), true);
});
