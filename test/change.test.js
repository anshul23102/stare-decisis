// "Change a decision everywhere", the engine: which sentences follow the decision, and what exactly changes in them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateFor, changeOf, proposeDecision, wholeEdit } from '../src/engine/change.js';
import { applyEdits, reverseEdits } from '../src/engine/fix.js';
import { extractFromSentence } from '../src/engine/extract.js';
import { relate } from '../src/engine/conflict.js';
import { createTokenizer } from '../src/engine/wordpiece.js';

const D = (t) => extractFromSentence(t, { native: true });
const judge = (o, n, t) => updateFor(t, D(o), D(n));
const TRIAL = ['Enterprise trials are capped at 14 days.', 'Enterprise trials are capped at 30 days.'];

test('sentences that follow the decision are updated, whatever their wording', () => {
  for (const [t, after] of [['Every Enterprise trial lasts 14 days.', 'Every Enterprise trial lasts 30 days.'], ['Acme will get a 14-day Enterprise trial.', 'Acme will get a 30-day Enterprise trial.'],
    ['Enterprise trials end after two weeks.', 'Enterprise trials end after 30 days.']]) {
    const r = judge(...TRIAL, t); assert.equal(r?.status, 'ready', t); assert.equal(r.after, after);
    assert.equal(applyEdits(r.after, reverseEdits(r.before, r.edits)), t);
  }
});
test('the same number about something else is not touched', () => {
  for (const t of ['Starter trials run for 14 days.', 'Refunds are issued within 14 days.', 'Audit logs are kept for 14 days.', 'Enterprise trials will be extended to 30 days.']) assert.equal(judge(...TRIAL, t), null, t);
});
test('history is left alone; a described change goes to a person', () => {
  assert.equal(judge(...TRIAL, 'We gave Globex a 14-day Enterprise trial in March.').status, 'history');
  assert.equal(judge(...TRIAL, 'Enterprise trials were extended from 7 to 14 days.').status, 'history');
  assert.notEqual(judge(...TRIAL, 'Extending Enterprise trials from 7 to 14 days helps sales.')?.status, 'ready');
});
test('tools, names and days are swapped too; other systems keep theirs', () => {
  const db = ['We will use PostgreSQL over MongoDB for the billing service.', 'We will use MySQL for the billing service.'];
  assert.equal(judge(...db, 'The billing service stores invoices in PostgreSQL.').after, 'The billing service stores invoices in MySQL.');
  assert.equal(judge(...db, 'The analytics warehouse runs on PostgreSQL.'), null);
  const sign = ['Contracts are signed only through DocuSign.', 'Contracts are signed only through Adobe Sign.'];
  assert.equal(changeOf(...sign).kind, 'name');
  assert.equal(judge(...sign, 'New contracts are signed in DocuSign.').after, 'New contracts are signed in Adobe Sign.');
  assert.equal(judge(...sign, 'Our DocuSign invoice is due on Friday.'), null);
  assert.equal(judge('No production deploys on Fridays.', 'No production deploys on Thursdays.', 'Production deploys are not allowed on Fridays.').after, 'Production deploys are not allowed on Thursdays.');
});
test('a decision that turns around leaves the rewording to people', () => {
  assert.equal(judge('No production deploys on Fridays.', 'Production deploys are allowed on Fridays.', 'We never deploy to production on Fridays.').status, 'person');
});
test('the newer sentence becomes a proposal in the words of the decision', () => {
  assert.deepEqual(proposeDecision('Enterprise trials are capped at 14 days', 'Enterprise trials will be extended to 30 days starting next month'), { text: 'Enterprise trials are capped at 30 days', exact: true });
  assert.equal(proposeDecision('We will use PostgreSQL over MongoDB for the billing service.', 'For the billing service we will use MongoDB to store invoices.').text, 'We will use MongoDB over PostgreSQL for the billing service.');
});
test('wholeEdit rebuilds the new text for any pair', () => {
  for (const [a, b] of [['a b c', 'a x c'], ['one', 'two three'], ['same start', 'same start and more'], ['drop this word', 'drop word'], ['a a a', 'a a']]) assert.equal(applyEdits(a, [wholeEdit(a, b)]), b);
});
test('the same ban in two grammatical shapes is not a conflict', () => {
  assert.notEqual(relate(D('Production deploys are not allowed on Fridays.'), D('No production deploys on Fridays.')).relation, 'REVERSAL');
});
test('words that are also built-in JavaScript names do not break the tokenizer', () => {
  const { ids } = createTokenizer({ '[UNK]': 1, '[CLS]': 2, '[SEP]': 3, the: 4 }).encode('the constructor');
  assert.ok(ids.every((x) => typeof x === 'number'));
});
