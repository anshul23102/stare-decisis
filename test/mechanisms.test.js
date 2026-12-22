import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chainHash, verifyRows, rowIntact } from '../src/audit.js';
import { analyse, fingerprint, MAX_DECISIONS_PER_CONTAINER, MAX_STATEMENTS_PER_CONTAINER } from '../src/ingest/pipeline.js';
import { seedSteps, pickSampleSpace } from '../src/demo.js';
import { JIRA_ENABLED } from '../src/jira.js';
import { adf } from '../src/engine/adf.js';
import { findConflicts, LedgerIndex } from '../src/engine/conflict.js';
import { extractFromSentence, checkableStatements } from '../src/engine/extract.js';
import { laneFor, INDEX_LANES } from '../src/lanes.js';

// ---- audit chain
function entry(i, target, prevRow, patch = {}) {
  const row = { id: `aud-${i}`, actor_account_id: 'acc-1', actor_kind: 'user', action: `ACTION_${i}`, target_id: target,
    detail: JSON.stringify({ i }), ts_ms: 1000 + i, ...patch };
  row.prev_hash = prevRow ? prevRow.row_hash : '';
  row.row_hash = chainHash(row.prev_hash, row);
  return row;
}
const chain = () => { const a = entry(1, 'dec-1'); const b = entry(2, 'dec-1', a); const c = entry(3, 'dec-1', b); return [a, b, c]; };

test('audit chain: untouched history verifies', () => {
  const r = verifyRows(chain());
  assert.equal(r.verified, 3);
  assert.equal(r.broken.length, 0);
});

test('audit chain: editing an entry is detected', () => {
  const [a, b, c] = chain();
  const r = verifyRows([a, { ...b, detail: JSON.stringify({ i: 'changed' }) }, c]);
  assert.equal(r.broken.length, 1);
  assert.equal(r.broken[0].id, 'aud-2');
  assert.match(r.broken[0].reason, /content/);
});

test('audit chain: deleting an entry breaks the link after it', () => {
  const [a, , c] = chain();
  const r = verifyRows([a, c]);
  assert.equal(r.broken.length, 1);
  assert.equal(r.broken[0].id, 'aud-3');
});

test('audit chain: separate targets are independent and rows may arrive in any order', () => {
  const x = chain();
  const y = [entry(10, 'dec-2'), entry(11, 'dec-2', entry(10, 'dec-2'))];
  const r = verifyRows([...y.reverse(), ...x.reverse()]);
  assert.equal(r.broken.length, 0);
  assert.equal(r.verified, 5);
});

test('audit chain: a truncated window does not flag the oldest entry of each target', () => {
  const [, b, c] = chain(); // the first entry is outside the window
  assert.equal(verifyRows([b, c]).broken.length, 1);
  assert.equal(verifyRows([b, c], { truncated: true }).broken.length, 0);
  assert.equal(verifyRows([c], { truncated: true }).broken.length, 0);
  // editing inside the window is still caught
  assert.equal(verifyRows([{ ...b, detail: 'x' }, c], { truncated: true }).broken.length, 1);
});

test('audit chain: rows written before signing are counted, not failed', () => {
  const r = verifyRows([{ id: 'old', target_id: 'dec-1', action: 'X', ts_ms: 1, row_hash: null }, ...chain()]);
  assert.equal(r.unchained, 1);
  assert.equal(r.broken.length, 0);
  assert.ok(!rowIntact({ row_hash: null }));
});

// ---- analysis: comments and caps
test('Confluence comments are analysed separately with their own author and date', () => {
  const src = {
    product: 'confluence',
    body: JSON.stringify(adf.doc(adf.p('Notes from the planning meeting.'))),
    comments: [{ id: 'f1', authorAccountId: 'acc-9', created: '2026-11-04 10:00:00',
      body: JSON.stringify(adf.doc(adf.p('We decided to use SQS over Kafka for order events.'))) }],
  };
  const { decisions } = analyse(src);
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].ownerAccountId, 'acc-9');
  assert.equal(decisions[0].commentId, 'f1');
});

test('one huge page cannot flood the ledger', () => {
  const items = Array.from({ length: 800 }, (_, i) => `We decided to use option${i} for service${i}.`);
  const body = JSON.stringify(adf.doc(...items.map((t) => adf.p(t))));
  const { decisions, statements } = analyse({ product: 'confluence', body, comments: [] });
  assert.ok(decisions.length <= MAX_DECISIONS_PER_CONTAINER);
  assert.ok(statements.length <= MAX_STATEMENTS_PER_CONTAINER);
});

// ---- sample content
test('sample content creates decisions before the content that contradicts them', () => {
  const steps = seedSteps();
  const firstConflict = steps.findIndex((s) => /Invoicing v2/.test(s.label));
  const lastDecision = steps.map((s, i) => (/ADR-012|discount policy|signing standard|Support SLAs/.test(s.label) ? i : -1)).reduce((a, b) => Math.max(a, b));
  assert.ok(lastDecision < firstConflict);
  assert.ok(steps.length >= 6);
});

/** Every pair of sample items the app would flag, with some sentences already changed. */
function sampleConflicts(changed = {}) {
  const swap = (x) => JSON.parse(Object.entries(changed).reduce((t, [from, to]) => t.replaceAll(from, to), JSON.stringify(x)));
  const items = seedSteps().map(swap).map((s) => ({ box: s.label, ...analyse(s.kind === 'page' ? { product: 'confluence', title: s.page.title, body: JSON.stringify(s.page.body) }
    : { product: 'jira', summary: s.issue.summary, description: adf.doc(adf.p(s.issue.description)) }) }));
  const formal = items.flatMap((it) => it.decisions.filter((d) => d.source === 'native').map((d, i) => ({ ...d, status: 'ACTIVE', box: it.box, id: `${it.box}#${i}` })));
  const found = [];
  for (const it of items) {
    const index = new LedgerIndex();
    for (const d of formal) if (d.box !== it.box) index.add(d.id, d);
    for (const f of findConflicts(it.statements, index, { limit: 25 })) if (f.flagged) found.push(`${it.box} <> ${f.existing.box}`);
  }
  return [...new Set(found)].sort();
}

test('the sample shows exactly five disagreements, most of them business rules', () => {
  const box = (issue) => (JIRA_ENABLED ? issue : 'New-year sales plan'); // the Confluence-only edition writes the same three on one page
  assert.deepEqual(sampleConflicts(), [
    `${box('Extend Enterprise trial length')} <> Support SLAs for Enterprise customers`,
    'Invoicing v2: technical design <> ADR-012: Datastore for the billing service',
    `${box('Launch the new-year welcome offer')} <> Pricing and discount policy (2026)`,
    `${box('Renew the Initech contract')} <> Contract signing standard`,
    'Support handbook: Enterprise customers <> Support SLAs for Enterprise customers',
  ].sort());
});

// ---- indexing lanes (bounded parallelism that never indexes one item twice at once)
test('an item always maps to the same lane, and items spread across a small fixed number of lanes', () => {
  assert.deepEqual(laneFor('confluence', '123'), laneFor('confluence', '123'));
  const lanes = new Set();
  for (let n = 0; n < 500; n++) lanes.add(laneFor('confluence', String(n)).key);
  assert.equal(lanes.size, INDEX_LANES);
  assert.equal(laneFor('jira', 'ABC-1').limit, 1);
});

test('sample tickets go to a sales or business project, and to a service desk only when there is nothing else', { skip: !JIRA_ENABLED }, async () => {
  const { pickSampleProject } = await import('../src/jira.js');
  const p = (name, projectTypeKey) => ({ name, projectTypeKey });
  const desk = p('Commercial Legal Service Desk', 'service_desk'), hr = p('Hiring', 'business'), sales = p('Sales', 'business'), dev = p('Platform', 'software'), ideas = p('Ideas', 'product_discovery');
  assert.equal(pickSampleProject([desk, ideas, dev, hr, sales]), sales);
  assert.equal(pickSampleProject([desk, dev, hr]), hr);
  assert.equal(pickSampleProject([desk, ideas, dev]), dev);
  assert.equal(pickSampleProject([desk]), desk);
  assert.equal(pickSampleProject([]), null);
});

test('one dated event in the past is not a new rule, but a lasting change is', () => {
  const flags = (decision, sentence) => {
    const idx = new LedgerIndex();
    idx.add('d', { ...extractFromSentence(decision, { native: true }), status: 'ACTIVE', source: 'native' });
    return findConflicts(checkableStatements(adf.doc(adf.p(sentence)), { title: '' }), idx).some((f) => f.flagged);
  };
  const trial = 'Every Enterprise trial lasts 30 days', sign = 'Customer contracts are signed only through DocuSign';
  for (const s of ['We gave Globex a 14-day Enterprise trial in March.', 'In March we ran a 14-day Enterprise trial for Globex.', 'We offered Globex a 14-day Enterprise trial last year.', 'We gave Globex a 14-day Enterprise trial in May.']) assert.equal(flags(trial, s), false, s);
  assert.equal(flags(sign, 'The Globex contract was signed in Adobe Sign in 2024.'), false);
  for (const s of ['We will give Globex a 14-day Enterprise trial in March.', 'Enterprise trials were set to 14 days in March.', 'We decided in March that Enterprise trials last 14 days.', 'We gave Globex a 14-day Enterprise trial.', 'Every Enterprise trial we offered since March is 14 days.']) assert.equal(flags(trial, s), true, s);
  assert.equal(flags(sign, 'The Globex contract will be signed in Adobe Sign in March.'), true);
  assert.equal(flags('We will use PostgreSQL over MongoDB for the billing service', 'We moved the billing service to MongoDB in March.'), true);
});

test('after the trial length is changed everywhere, the sample shows four disagreements and no new one', () => {
  const left = sampleConflicts({ 'Enterprise trials are capped at 14 days': 'Enterprise trials are capped at 30 days', 'Every Enterprise trial lasts 14 days': 'Every Enterprise trial lasts 30 days',
    'end after two weeks': 'end after 30 days', 'a 14-day Enterprise trial. Set up': 'a 30-day Enterprise trial. Set up' });
  assert.equal(left.length, 4);
  assert.ok(!left.some((x) => /trial/i.test(x)), left.join('; '));
});

test('a re-scan judges unchanged content again when the settings that decide a warning have changed', () => {
  const base = { sensitivity: 'balanced', crossScope: 'down-weight', comments: true, excludedScopes: [] };
  assert.equal(fingerprint('text', base), fingerprint('text', { ...base, comments: false, excludedScopes: ['space:1'] }));
  assert.notEqual(fingerprint('text', base), fingerprint('text', { ...base, sensitivity: 'strict' }));
  assert.notEqual(fingerprint('text', base), fingerprint('text', { ...base, crossScope: 'site-wide' }));
  assert.notEqual(fingerprint('text', base), fingerprint('other', base));
});

test('sample loader: a new site without a global space still gets one', () => {
  const s = (type) => ({ type, key: type });
  assert.equal(pickSampleSpace([s('personal'), s('onboarding'), s('collaboration')]).type, 'collaboration');
  assert.equal(pickSampleSpace([s('personal'), s('onboarding')]).type, 'onboarding');
  assert.equal(pickSampleSpace([s('system'), s('personal')]).type, 'personal');
  assert.equal(pickSampleSpace([s('system')]), null);
  assert.equal(pickSampleSpace([]), null);
});
