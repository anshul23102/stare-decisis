// Confluence stores decisions in many shapes. These tests build the real ADF shapes (decision items, tables, status
// lozenges, strikethrough, mentions, date chips) and check that each one is read the way a person would read it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractDecisions, checkableStatements } from '../src/engine/extract.js';
import { readDocument, classifyStatus } from '../src/engine/structure.js';
import { analyse } from '../src/ingest/pipeline.js';

const t = (text, marks) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const strike = [{ type: 'strike' }];
const para = (...inl) => ({ type: 'paragraph', content: inl.map((x) => (typeof x === 'string' ? t(x) : x)) });
const heading = (text) => ({ type: 'heading', attrs: { level: 2 }, content: [t(text)] });
const status = (text) => ({ type: 'status', attrs: { text, color: 'green', localId: 'x' } });
const mention = (id, text) => ({ type: 'mention', attrs: { id, text } });
const date = (iso) => ({ type: 'date', attrs: { timestamp: String(Date.parse(iso)) } });
const cell = (...inl) => ({ type: 'tableCell', content: [para(...inl)] });
const hcell = (text) => ({ type: 'tableHeader', content: [para(text)] });
const row = (...cells) => ({ type: 'tableRow', content: cells });
const table = (...rows) => ({ type: 'table', content: rows });
const decisionItem = (inl, state = 'DECIDED') => ({ type: 'decisionItem', attrs: { localId: `d-${Math.random()}`, state }, content: inl.map((x) => (typeof x === 'string' ? t(x) : x)) });
const doc = (...content) => ({ type: 'doc', version: 1, content });

test('status words map to in force, not decided yet, or no longer in force', () => {
  assert.equal(classifyStatus('Accepted'), 'ACTIVE');
  assert.equal(classifyStatus('DECIDED'), 'ACTIVE');
  assert.equal(classifyStatus('Proposed'), 'PROPOSED');
  assert.equal(classifyStatus('In review'), 'PROPOSED');
  assert.equal(classifyStatus('Superseded by ADR-007'), 'INACTIVE');
  assert.equal(classifyStatus('Rejected'), 'INACTIVE');
  assert.equal(classifyStatus('lunch'), null);
  // statuses seen on real Python PEPs (see eval/backtest-peps.mjs)
  assert.equal(classifyStatus('Deferred'), 'PROPOSED');
  assert.equal(classifyStatus('Provisional'), 'ACTIVE');
  assert.equal(classifyStatus('Withdrawn'), 'INACTIVE');
  assert.equal(classifyStatus('Final'), 'ACTIVE');
});

test('a struck-through decision item was replaced by its author and is not a decision', () => {
  const d = doc({ type: 'decisionList', attrs: { localId: 'l' }, content: [
    decisionItem([t('We will use Jenkins for CI', strike)]),
    decisionItem([t('CI runs on GitHub Actions; Jenkins is retired')]),
  ] });
  const out = extractDecisions(d);
  assert.equal(out.length, 1);
  assert.match(out[0].statement, /GitHub Actions/);
});

test('struck words inside a sentence are ignored but the rest of the sentence still counts', () => {
  const d = doc({ type: 'decisionList', attrs: { localId: 'l' }, content: [
    decisionItem([t('We will use '), t('MongoDB', strike), t(' PostgreSQL for the billing service')]),
  ] });
  const out = extractDecisions(d);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].chosen, ['postgres']);
});

test('Decision-blueprint / DACI key-value page: status lozenge, driver, due date and outcome', () => {
  const d = doc(table(
    row(hcell('Status'), cell(status('DECIDED'))),
    row(hcell('Driver'), cell(mention('acc-driver', '@Priya'))),
    row(hcell('Approver'), cell(mention('acc-appr', '@Sam'))),
    row(hcell('Due date'), cell(date('2026-12-01'))),
    row(hcell('Outcome'), cell('Use PostgreSQL for the billing service')),
  ));
  const out = extractDecisions(d);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].chosen, ['postgres']);
  assert.equal(out[0].ownerAccountId, 'acc-driver');
});

test('a proposal is checked but never recorded as a decision', () => {
  const d = doc(table(
    row(hcell('Status'), cell(status('PROPOSED'))),
    row(hcell('Outcome'), cell('We will use MongoDB for the billing service')),
  ));
  assert.equal(extractDecisions(d).length, 0);
  assert.ok(checkableStatements(d).length >= 1, 'the draft statement is still checkable against decisions');
});

test('a superseded or deprecated page states nothing in force and raises no warnings', () => {
  const adr = doc(para('Status: Superseded by ADR-007'), heading('Decision'), para('We will use Jenkins for CI'));
  assert.equal(extractDecisions(adr).length, 0);
  assert.equal(checkableStatements(adr).length, 0);
  const titled = doc(heading('Decision'), para('We will use Jenkins for CI'));
  assert.equal(extractDecisions(titled, { title: 'ADR-004 (Deprecated)' }).length, 0);
  assert.equal(readDocument(adr).page.supersededBy, 'ADR-007');
});

test('decision-log table: each row is a decision with its own owner, date and status', () => {
  const d = doc(table(
    row(hcell('Date'), hcell('Decision'), hcell('Owner'), hcell('Status')),
    row(cell(date('2026-11-02')), cell('We will use Okta for single sign-on'), cell(mention('acc-1', '@Ana')), cell(status('DECIDED'))),
    row(cell(date('2026-11-09')), cell('We will use Azure AD for single sign-on'), cell(mention('acc-2', '@Raj')), cell(status('REJECTED'))),
    row(cell(date('2026-11-16')), cell('We will deploy on Fridays after 4pm'), cell(mention('acc-3', '@Lee')), cell(status('PROPOSED'))),
  ));
  const out = extractDecisions(d);
  assert.equal(out.length, 1, 'rejected and proposed rows are not decisions in force');
  assert.deepEqual(out[0].chosen, ['okta']);
  assert.equal(out[0].ownerAccountId, 'acc-1');
  assert.equal(out[0].decidedAt, '2026-11-02');
});

test('options table with one row marked chosen becomes "chose X over the others"', () => {
  const d = doc(table(
    row(hcell('Option'), hcell('Pros'), hcell('Cons'), hcell('Verdict')),
    row(cell('PostgreSQL'), cell('Mature, relational'), cell('Ops overhead'), cell('✅ Chosen')),
    row(cell('MongoDB'), cell('Flexible schema'), cell('Weak joins'), cell('Rejected')),
    row(cell('DynamoDB'), cell('Managed'), cell('Cost'), cell('Rejected')),
  ));
  const out = extractDecisions(d);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].chosen, ['postgres']);
  assert.ok(out[0].rejected.includes('mongo'));
});

test('an options table with no verdict is a comparison, not a decision', () => {
  const d = doc(table(
    row(hcell('Option'), hcell('Pros'), hcell('Verdict')),
    row(cell('PostgreSQL'), cell('Mature'), cell('TBD')),
    row(cell('MongoDB'), cell('Flexible'), cell('TBD')),
  ));
  assert.equal(extractDecisions(d).length, 0);
});

test('short imperative under an Outcome heading counts, same words elsewhere do not', () => {
  const under = doc(heading('Outcome'), para('Use PostgreSQL for billing'));
  assert.equal(extractDecisions(under).length, 1);
  const elsewhere = doc(heading('Background'), para('Use PostgreSQL for billing'));
  assert.equal(extractDecisions(elsewhere).length, 0);
});

test('analyse passes the page title so lifecycle tags in titles apply end to end', () => {
  const body = JSON.stringify(doc(decisionList('We will use Jenkins for CI')));
  assert.equal(analyse({ product: 'confluence', title: 'Release policy', body }).decisions.length, 1);
  assert.equal(analyse({ product: 'confluence', title: '[Superseded] Release policy', body }).decisions.length, 0);
});

test('real-data regressions: narrative headings are not decision sections', () => {
  // seen on a live site: an article ending with "Conclusion", and a postmortem with "Mitigation and resolution"
  const article = doc(heading('Conclusion'), para("Our typography journey reflects the company's adaptability and commitment to innovation."));
  assert.equal(extractDecisions(article).length, 0);
  const postmortem = doc(heading('Mitigation and resolution'), para('Need to roll back the deployment'));
  assert.equal(extractDecisions(postmortem).length, 0);
});

test('real-data regression: paragraphs in one table cell stay separate words', () => {
  const d = doc(table(
    row(hcell('Status'), cell(status('DECIDED'))),
    row(hcell('Outcome'), { type: 'tableCell', content: [para('We will use Kafka for order events'), para('Quick and effective for the team')] }),
  ));
  const out = extractDecisions(d);
  assert.equal(out.length, 1);
  assert.doesNotMatch(out[0].statement, /eventsQuick/);
});

function decisionList(text) {
  return { type: 'decisionList', attrs: { localId: 'l' }, content: [decisionItem([text])] };
}
