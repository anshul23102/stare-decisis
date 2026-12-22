import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findConflicts, openPairs, opinionCounts, LedgerIndex, OPINION_MIN } from '../src/engine/conflict.js';
import { extractFromSentence, checkableStatements } from '../src/engine/extract.js';
import { createTokenizer } from '../src/engine/wordpiece.js';
import { explainFinding } from '../src/engine/explain.js';
import { buildEvidence } from '../src/engine/evidence.js';
import { withoutMisreadings } from '../src/semantic/judge.js';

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

test('the reader is shown decisions a little further away, but the rules ignore them', () => {
  const idx = new LedgerIndex();
  idx.add('0', D('Enterprise trials are capped at 14 days.'));
  const sts = checkableStatements('Customers may keep testing for as long as they like.', { plain: true, includeHedged: true });
  const far = new Map(sts.map((s) => [s.statement, new Map([['0', 0.41]])]));
  assert.equal(openPairs(sts, idx, { semantic: far }).length, 1);
  assert.equal(findConflicts(sts, idx, { semantic: far }).filter((f) => f.flagged).length, 0);
});

test('a sentence that only resembles an instruction is read when somebody asks, and never in a scan', () => {
  const text = 'All tips go to the restaurant owner.';
  assert.equal(checkableStatements(text, { plain: true }).length, 0);
  const asked = checkableStatements(text, { plain: true, includeHedged: true });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].toReader, true, 'so no rule can raise a firm warning on it');
});

test('two groups that exclude each other are two rules, so the reader is not asked', () => {
  const open = (rule, s) => { const idx = new LedgerIndex(); idx.add('d0', D(rule)); const sts = S(s); return openPairs(sts, idx, { semantic: near(sts, 0.74) }).length; };
  assert.equal(open('Visiting researchers get their own desk for up to six months.', 'Permanent researchers share desks in the open area.'), 0);
  assert.equal(open('Night nurses get a free meal.', 'Day nurses pay for their meal.'), 0);
  assert.equal(open('Visiting researchers get their own desk for up to six months.', 'Visiting researchers share desks in the open area.'), 1);
  assert.equal(open('Night nurses get a free meal.', 'All nurses pay for their meal.'), 1, 'everyone includes the night nurses');
});

test('a finding built on matching wording is dropped when the second reader is certain there is no conflict', async () => {
  const flagged = (rule, s, sim = 0.75) => { const sts = S(s); return findConflicts(sts, ledger(rule), { semantic: near(sts, sim) }).filter((f) => f.flagged); };
  const sure = (p) => async (pairs) => pairs.map(() => p);
  const films = flagged('The library lends laptops for three days.', 'The library lends films for one week.');
  assert.equal(films.length, 1, 'the rule sees two different periods');
  assert.equal((await withoutMisreadings(films, sure(0.015)))[0].flagged, false);
  assert.equal((await withoutMisreadings(films, sure(0.2)))[0].flagged, true, 'a doubt is not enough');
  assert.equal((await withoutMisreadings(films, async () => null))[0].flagged, true, 'without the model the rules decide');
  assert.equal((await withoutMisreadings(films, async () => { throw new Error('x'); }))[0].flagged, true);
  const lifts = flagged('Bicycles are not allowed in the lifts.', 'Bicycles are allowed in the courtyard.');
  assert.equal((await withoutMisreadings(lifts, sure(0.013)))[0].flagged, false);
});

test('the second reader has no say over named tools and days: it does not know that one excludes the other', async () => {
  let asked = 0; const no = async (pairs) => { asked += pairs.length; return pairs.map(() => 0.001); };
  for (const [rule, s] of [['CI runs on GitHub Actions; Jenkins is retired.', 'The team agreed to keep Jenkins as the CI system.'], ['Webinars are held on Thursdays.', 'Webinars are held on Mondays.']]) {
    const sts = S(s), f = findConflicts(sts, ledger(rule), { semantic: near(sts, 0.8) }).filter((x) => x.flagged);
    assert.equal(f.length, 1, s);
    assert.equal((await withoutMisreadings(f, no))[0].flagged, true, s);
  }
  assert.equal(asked, 0);
});
