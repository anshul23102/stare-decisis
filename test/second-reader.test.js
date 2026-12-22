import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findConflicts, openPairs, opinionCounts, LedgerIndex, OPINION_MIN } from '../src/engine/conflict.js';
import { extractFromSentence, checkableStatements } from '../src/engine/extract.js';
import { createTokenizer } from '../src/engine/wordpiece.js';
import { explainFinding } from '../src/engine/explain.js';
import { buildEvidence } from '../src/engine/evidence.js';

const D = (s) => ({ ...extractFromSentence(s, { native: true }), status: 'ACTIVE' });
const ledger = (...xs) => { const i = new LedgerIndex(); xs.forEach((x, k) => i.add(`d${k}`, D(x))); return i; };
const S = (t) => checkableStatements(t, { plain: true });
const near = (sts, sim, id = 'd0') => new Map(sts.map((s) => [s.statement, new Map([[id, sim]])]));

test('only pairs on the same topic that no rule settled are put to the second reader', () => {
  const idx = ledger('Site plans are checked by the architect.');
  const sts = S('The intern checks the site plans.');
  assert.equal(openPairs(sts, idx, { semantic: near(sts, 0.7) }).length, 1, 'same topic, no rule: open');
  assert.equal(openPairs(sts, idx, { semantic: near(sts, 0.3) }).length, 0, 'another topic: not asked');
  assert.equal(openPairs(sts, idx, {}).length, 0, 'without the meaning model nothing is asked');
});

test('a pair that a rule cleared is not reopened, however sure the model is', () => {
  const idx = ledger('Trials are capped at 14 days.');
  const sts = S('Acme gets a 7-day trial.');
  assert.equal(openPairs(sts, idx, { semantic: near(sts, 0.8) }).length, 0);
  const [f] = findConflicts(sts, idx, { semantic: near(sts, 0.8), opinions: near(sts, 0.99), threshold: 0 });
  assert.ok(f.settled && !opinionCounts(f), 'seven days respects a cap of fourteen');
});

test('an opinion counts only above the line, and never for tentative wording', () => {
  assert.equal(opinionCounts({ opinion: OPINION_MIN }), true);
  assert.equal(opinionCounts({ opinion: OPINION_MIN - 0.01 }), false);
  assert.equal(opinionCounts({ opinion: 0.99, hedged: true }), false);
  assert.equal(opinionCounts({ opinion: 0.99, settled: true }), false);
  assert.equal(opinionCounts({}), false);
});

test('the opinion travels with the finding and does not turn into a rule', () => {
  const idx = ledger('Site plans are checked by the architect.');
  const sts = S('The intern checks the site plans.');
  const [f] = findConflicts(sts, idx, { semantic: near(sts, 0.7), opinions: near(sts, 0.98) });
  assert.equal(f.opinion, 0.98);
  assert.equal(f.flagged, false, 'the engine itself still says: no rule');
});

test('an opinion is always explained as an opinion', () => {
  const f = { relation: 'POSSIBLE', score: 0.5, statement: 'The intern checks the site plans.', reason: 'x' };
  assert.match(explainFinding(f).headline, /may contradict/i);
  assert.equal(explainFinding(f).confidence.level, 'low');
  const e = buildEvidence(f, { ...D('Site plans are checked by the architect.') }, { sim: 0.7, opinion: 0.97 });
  assert.ok(e.steps.some((s) => s.title === 'What the second reader says' && /97% sure/.test(s.detail)));
  assert.ok(!e.steps.some((s) => s.title === 'The rule that fired'));
});

test('two sentences are encoded as one pair, and the longer one is cut first', () => {
  const vocab = Object.fromEntries(['[UNK]', '[CLS]', '[SEP]', 'a', 'b', 'c'].map((t, i) => [t, i]));
  const tok = createTokenizer(vocab, { maxLength: 16 });
  assert.deepEqual(tok.encodePair('a b', 'c'), { ids: [1, 3, 4, 2, 5, 2], mask: [1, 1, 1, 1, 1, 1], types: [0, 0, 0, 0, 1, 1] });
  const long = tok.encodePair(Array(40).fill('a').join(' '), 'c b');
  assert.equal(long.ids.length, 16);
  assert.deepEqual(long.ids.slice(-3), [5, 4, 2], 'the short side is whole');
});

test('weighing up an option that was ruled out is not using it', () => {
  const idx = ledger('The company uses Notion for its handbook; Coda was ruled out.');
  assert.ok(!findConflicts(S('The design team compared Notion and Coda last year.'), idx, {}).some((f) => f.flagged));
  assert.ok(findConflicts(S('The design team writes its guides in Coda.'), idx, {}).some((f) => f.flagged));
});

test('a suspicion is not a warning', async () => {
  const { isSuspicion, SUSPICION_MIN } = await import('../src/engine/conflict.js');
  assert.ok(isSuspicion({ flagged: false, opinion: SUSPICION_MIN }) && !opinionCounts({ flagged: false, opinion: SUSPICION_MIN }));
  assert.ok(!isSuspicion({ flagged: true, opinion: 0.99 }), 'already a warning');
  assert.ok(!isSuspicion({ flagged: false, opinion: 0.9, settled: true }), 'a rule cleared it');
});

test('a rule told to the reader is checked, a how-to step is not, and rules alone never raise a firm warning on it', () => {
  assert.equal(S('You have 30 days to hand in the timesheet.').length, 1);
  assert.equal(S('Click Save when you have entered the 30 days.').length, 0);
  assert.equal(S('If you want 30 days, open the settings page.').length, 0);
  const idx = ledger('Trials are capped at 14 days.');
  const sts = S('You get a 30-day trial.');
  const [f] = findConflicts(sts, idx, { semantic: near(sts, 0.8), opinions: near(sts, 0.6) });
  assert.equal(f.flagged, false);
  assert.ok(opinionCounts(f), 'a rule fired and the second reader leans the same way');
  assert.ok(!opinionCounts({ ...f, opinion: 0.2 }));
});

test('background scans stay with the rules unless an admin chose Broad; a person who asks gets the second reader', async () => {
  const { readerMaySpeak } = await import('../src/settings.js');
  const may = (sensitivity, background) => readerMaySpeak({ sensitivity }, { background });
  assert.deepEqual([may('strict', false), may('balanced', false), may('broad', false)], [false, true, true]);
  assert.deepEqual([may('strict', true), may('balanced', true), may('broad', true)], [false, false, true]);
});

test('steps of a guide are not read as contradictions', async () => {
  const { isStep } = await import('../src/engine/conflict.js');
  for (const t of ['Log in to your account', 'Sign up for a business account', 'Confirm the details and select Accept and pay', 'At the payment step, choose the balance', 'For any other currency you can hold:']) assert.ok(isStep(t), t);
  for (const t of ['Enterprise trials have no end date', 'Customers can order the honey online', 'We can return card payments', 'Selected partners get 20% off', 'Signed contracts are kept for 5 years']) assert.ok(!isStep(t), t);
});
