import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestFix, applyEdits, applyToAdf, applyToText, reverseEdits, withArticle } from '../src/engine/fix.js';
import { extractFromSentence } from '../src/engine/extract.js';
import { adf } from '../src/engine/adf.js';

const D = (t) => extractFromSentence(t, { native: true });
const fix = (s, d) => suggestFix(s, D(d))?.after ?? null;
const TRIAL = 'Enterprise trials are capped at 14 days';
const SSO = 'The company standardizes on Okta for single sign-on; Azure AD was ruled out';

test('fixes swap only what the decision settles', () => {
  assert.equal(fix('Enterprise trials will be extended to 30 days starting next month', TRIAL), 'Enterprise trials will stay at 14 days');
  assert.equal(fix('Acme will get a 30-day Enterprise trial', TRIAL), 'Acme will get a 14-day Enterprise trial');
  assert.equal(fix('Offer Globex a two-month Enterprise trial', TRIAL), 'Offer Globex a 14-day Enterprise trial');
  assert.equal(fix('Partners will sign in with Azure AD', SSO), 'Partners will sign in with Okta');
  assert.equal(fix('For the billing service we will use MongoDB to store invoices', 'We will use PostgreSQL over MongoDB for the billing service'), 'For the billing service we will use PostgreSQL to store invoices');
  assert.equal(fix('The new supplier contract will be signed in Adobe Sign', 'Contracts are signed only through DocuSign'), 'The new supplier contract will be signed through DocuSign');
  assert.equal(fix('The sales team will track leads in Salesforce', 'The company uses HubSpot as its CRM; Salesforce was ruled out'), 'The sales team will track leads in HubSpot');
  assert.equal(fix('Webinars move to Tuesdays in the new year', 'Webinars are held on Thursdays'), 'Webinars stay on Thursdays');
  assert.equal(fix('Each employee gets a $3,000 training budget', 'Training budgets are capped at $1,500 per employee'), 'Each employee gets a $1,500 training budget');
});

test('a sentence that announces a change says that nothing changes', () => {
  const crm = 'The company uses HubSpot as its CRM; Salesforce was ruled out', desk = 'The help desk uses Zendesk; Freshdesk was rejected';
  assert.equal(fix('We are moving our CRM to Pipedrive.', crm), 'We are keeping our CRM on HubSpot.');
  assert.equal(fix('The help desk is moving to Freshdesk in March.', desk), 'The help desk is staying on Zendesk.');
  assert.equal(fix('We are cutting the onboarding course to one week', 'The onboarding course lasts 2 weeks'), 'We are keeping the onboarding course at 2 weeks');
});

test('an approval in front of the sentence does not hide the fix, but is pointed out', () => {
  const f = suggestFix('Sales leadership approved this: Enterprise trials will be extended to 30 days starting next month', D(TRIAL));
  assert.equal(f.after, 'Sales leadership approved this: Enterprise trials will stay at 14 days');
  assert.equal(f.checkApproval, true);
  assert.equal(suggestFix('Partners will sign in with Azure AD', D(SSO)).checkApproval, false);
});

test('facts about the past and destinations are left alone', () => {
  assert.equal(fix("We refunded Contoso's annual plan after 5 months", 'Annual plans are refundable only within 30 days of purchase'), null);
  assert.equal(fix('Orders to Spain are shipped with UPS', 'We ship orders only with DHL'), null);
  assert.equal(fix('We will send the job offer to Maria through Workday', 'Job offers are sent only through Greenhouse'), null);
});

test('no fix is offered when there is no single safe swap', () => {
  assert.equal(fix('Going forward we will deploy on Fridays after 4pm', 'No production deploys on Fridays'), null);
  assert.equal(fix('We will share customer emails with our marketing vendor', 'We do not share customer data with third-party marketing vendors'), null);
  assert.equal(fix('Sales managers can approve discounts up to 35% without the CFO', 'Discounts above 20% need CFO approval'), null);
  assert.equal(fix('We are moving single sign-on from Okta to Azure AD', SSO), null);
  assert.equal(fix('Enterprise trials stay at 14 days', TRIAL), null);
  assert.equal(suggestFix('', D(TRIAL)), null);
  assert.equal(suggestFix('x', null), null);
});

test('warns when the sentence gives a reason for the old choice', () => {
  const d = D('CI runs on GitHub Actions; Jenkins is retired');
  const f = suggestFix('The team agreed to keep Jenkins as the CI system for the monorepo because of existing plugins', d);
  assert.equal(f.after, 'The team agreed to keep GitHub Actions as the CI system for the monorepo because of existing plugins');
  assert.equal(f.checkReason, true);
});

test('applying changes one sentence, keeps formatting, and undo restores the document exactly', () => {
  const s = 'Enterprise trials will be extended to 30 days';
  const bold = { type: 'paragraph', content: [{ type: 'text', text: 'Note. ' }, { type: 'text', text: 'Enterprise trials', marks: [{ type: 'strong' }] }, { type: 'text', text: ' will be extended to 30 days. Starter stays at 30 days.' }] };
  const doc = adf.doc(adf.h(2, 'Commercial'), bold, adf.p('Refunds take 30 days.'));
  const before = JSON.stringify(doc);
  const f = suggestFix(s, D(TRIAL));
  const r = applyToAdf(doc, s, f.edits);
  assert.equal(r.count, 1);
  assert.equal(JSON.stringify(doc), before, 'the input is not mutated');
  assert.equal(r.doc.content[1].content[2].text, ' will stay at 14 days. Starter stays at 30 days.');
  assert.deepEqual(r.doc.content[1].content[1].marks, [{ type: 'strong' }]);
  assert.equal(r.doc.content[2].content[0].text, 'Refunds take 30 days.');
  const back = applyToAdf(r.doc, f.after, reverseEdits(f.before, f.edits));
  assert.equal(JSON.stringify(back.doc), before);
});

test('nothing changes when the sentence was edited, is in code, or the words are split by formatting', () => {
  const s = 'Enterprise trials will be extended to 30 days', { edits } = suggestFix(s, D(TRIAL));
  assert.equal(applyToAdf(adf.doc(adf.p('Enterprise trials will be extended to 45 days.')), s, edits).count, 0);
  assert.equal(applyToAdf(adf.doc({ type: 'codeBlock', content: [{ type: 'text', text: s }] }), s, edits).count, 0);
  const split = adf.doc({ type: 'paragraph', content: [{ type: 'text', text: 'Enterprise trials will be extended to 3' }, { type: 'text', text: '0 days', marks: [{ type: 'em' }] }] });
  assert.equal(applyToAdf(split, s, edits).count, 0);
  assert.equal(applyToAdf(null, s, edits).count, 0);
  assert.deepEqual(applyToText(`[Sales] ${s}`, s, edits), { text: '[Sales] Enterprise trials will stay at 14 days', count: 1 });
  assert.equal(applyToText('Other', s, edits).count, 0);
});

test('a fix names the two bare values, also when the sentence has to be reworded', () => {
  assert.deepEqual(suggestFix('Sales leadership approved this: Enterprise trials will be extended to 30 days starting next month', D(TRIAL)).values, { from: '30 days', to: '14 days' });
});

test('the article in front of a swapped value fits the new value', () => {
  const db = 'We will use PostgreSQL over MongoDB for the billing service';
  assert.equal(fix('Customer invoices will be stored in a document database', db), 'Customer invoices will be stored in PostgreSQL');
  assert.equal(withArticle('Set up an Azure AD tenant', { start: 10, end: 18, to: 'Okta' }).to, 'Okta');
  const swap = (t, from, to) => { const start = t.indexOf(from); return applyEdits(t, [withArticle(t, { start, end: start + from.length, to })]); };
  assert.equal(swap('Set up a MongoDB cluster for billing', 'MongoDB', 'Oracle'), 'Set up an Oracle cluster for billing');
  assert.equal(swap('Acme gets a 14-day trial', '14-day', '8-day'), 'Acme gets an 8-day trial');
  assert.equal(swap('Acme gets an 8-day trial', '8-day', '30-day'), 'Acme gets a 30-day trial');
  assert.equal(swap('Acme gets a 14-day trial', '14-day', '110-day'), 'Acme gets a 110-day trial');
  assert.equal(swap('An 11-day trial is offered', '11-day', '14-day'), 'A 14-day trial is offered');
  assert.equal(swap('Every trial lasts 14 days', '14 days', '8 days'), 'Every trial lasts 8 days');
});

test('a reworded article is put back exactly by undo', () => {
  const s = 'Customer invoices will be stored in a document database', f = suggestFix(s, D('We will use PostgreSQL over MongoDB for the billing service'));
  assert.equal(applyEdits(f.after, reverseEdits(s, f.edits)), s);
});
