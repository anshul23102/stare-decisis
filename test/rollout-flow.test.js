// The whole "change a decision everywhere" flow against a fake Confluence and Jira: plan, start, apply, finish, undo.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const w = globalThis.__rollWorld = {};
const stub = (code) => `data:text/javascript,${encodeURIComponent(`const w = globalThis.__rollWorld; ${code}`)}`;
const STUBS = {
  '@forge/api': stub(`export const route = (s, ...v) => s.reduce((a, x, i) => a + x + (v[i] ?? ''), '');
    const as = (who) => () => ({ requestConfluence: (u, o) => w.http(who, u, o), requestJira: (u, o) => w.http(who, u, o) }); export default { asUser: as('user'), asApp: as('app') };`),
  '@forge/kvs': stub(`const m = w.kv = new Map(); export const kvs = { get: async (k) => structuredClone(m.get(k)), set: async (k, v) => { m.set(k, structuredClone(v)); }, delete: async (k) => { m.delete(k); } };`),
  './db/repo.js': stub(`export const getFinding = async () => null; export const getDecision = async (id) => w.decisions[id] || null; export const audit = async (a) => { w.audit.push(a); };
    export const candidateStatements = async () => w.statements(); export const findingsForDecision = async () => w.findings; export const containersWithFindingsFor = async () => [];
    export const setDecisionStatus = async (id, status) => { w.decisions[id] = { ...w.decisions[id], status }; return w.decisions[id]; };
    export const recordManualDecision = async (d) => { w.decisions.manual2 = { ...d, id: 'manual2', status: 'ACTIVE' }; return w.decisions.manual2; };`),
  './access.js': stub(`export const filterVisible = async (a, xs) => xs.filter((x) => !w.hidden.includes(x.containerKey || x.container_key));`),
  './ingest/pipeline.js': stub(`export const indexContainer = async (c) => { w.indexed.push(c.id); }; export const reverseCheck = async () => { w.rechecked++; return []; };`),
  './ingest/gate.js': stub(`export const refreshGateStatus = async () => {};`),
  './semantic/index.js': stub(`export const similarStatements = async () => []; export const invalidateDecisionVectors = async () => {}; export const ensureVectors = async () => null;`),
};
registerHooks({ resolve: (spec, ctx, next) => (STUBS[spec] && /src\/(?:rollout|fixes)\.js/.test(ctx.parentURL || '') ? { url: STUBS[spec], shortCircuit: true, format: 'module' } : next(spec, ctx)) });
const { planRollout, startRollout, applyRollout, finishRollout, undoRollout, rolloutFor } = await import('../src/rollout.js');
const { extractFromSentence } = await import('../src/engine/extract.js');

const OLD = 'Enterprise trials are capped at 14 days.', NEW = 'Enterprise trials are capped at 30 days.';
const doc = (...lines) => ({ type: 'doc', version: 1, content: lines.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const me = { accountId: 'me' };
const lines = (id) => w.pages[id].doc.content.map((p) => p.content[0].text);

beforeEach(() => {
  Object.assign(w, { audit: [], indexed: [], hidden: [], findings: [], rechecked: 0, writes: [], deny: [],
    decisions: { d1: { ...extractFromSentence(OLD, { native: true }), id: 'd1', status: 'ACTIVE', source: 'native', containerKey: 'confluence:page:1', containerTitle: 'SLAs', containerUrl: '/1' } },
    pages: { 1: { v: 1, doc: doc('Intro.', OLD) }, 2: { v: 5, doc: doc('Every Enterprise trial lasts 14 days.', 'Starter trials run for 14 days.', 'Acme will get a 14-day Enterprise trial.') },
      3: { v: 2, doc: doc('Enterprise trials end after 14 days.') }, 4: { v: 1, doc: doc('We gave Globex a 14-day Enterprise trial in March.') } } });
  w.statements = () => Object.entries(w.pages).flatMap(([id, p]) => p.doc.content.map((c) => ({ statement: c.content[0].text, containerKey: `confluence:page:${id}`, containerTitle: `Page ${id}`, containerUrl: `/${id}`, product: 'confluence' })));
  w.kv.clear();
  w.http = async (who, url, o) => {
    assert.equal(who, 'user', 'every read and write must run as the clicking person');
    const id = url.match(/pages\/(\d+)/)[1], p = w.pages[id];
    const reply = (status, data) => ({ ok: status < 300, status, json: async () => structuredClone(data) });
    if (o?.method !== 'PUT') return reply(200, { id, status: 'current', title: `Page ${id}`, version: { number: p.v }, body: { atlas_doc_format: { value: JSON.stringify(p.doc) } } });
    if (w.deny.includes(id)) return reply(403);
    const b = JSON.parse(o.body); if (b.version.number !== p.v + 1) return reply(409);
    w.pages[id] = { v: b.version.number, doc: JSON.parse(b.body.value) }; w.writes.push(id); return reply(200, {});
  };
});

const rowsOf = (plan, page) => plan.items.filter((x) => x.containerKey === `confluence:page:${page}` && x.status === 'ready').map((x) => x.i);
async function undoAll(id) { for (let n = 0; n < 20; n++) { const r = await undoRollout(id, me); if (r.error || !r.left) return r; } throw new Error('undo never ended'); }

test('plan writes nothing; the decision and every ticked page change; undo restores all of it', async () => {
  const before = structuredClone(w.pages);
  const plan = await planRollout('d1', NEW, me);
  assert.equal(plan.error, undefined); assert.deepEqual(w.writes, []);
  assert.deepEqual([rowsOf(plan, 2).length, rowsOf(plan, 3).length, plan.items.filter((x) => x.status === 'history').length], [2, 1, 1]);
  assert.deepEqual(await startRollout(plan.id, me), { ok: true });
  assert.equal(w.decisions.d1.status, 'SUPERSEDED'); assert.deepEqual(lines(1), ['Intro.', NEW]);
  assert.ok((await applyRollout(plan.id, rowsOf(plan, 2), me)).results.every((r) => r.ok));
  await applyRollout(plan.id, rowsOf(plan, 3), me);
  assert.deepEqual(w.writes, ['1', '2', '3'], 'one save per page');
  assert.deepEqual(lines(2), ['Every Enterprise trial lasts 30 days.', 'Starter trials run for 14 days.', 'Acme will get a 30-day Enterprise trial.']);
  assert.deepEqual(await finishRollout(plan.id, me), { ok: true, sentences: 3, pages: 2 });
  assert.ok(!JSON.stringify(w.audit).includes('Acme'), 'page text must not leak into the decision history');
  assert.equal((await rolloutFor(w.decisions.d1, 'me')).sentences, 3); assert.equal(await rolloutFor(w.decisions.d1, 'other'), null);
  const fresh = { id: 'new-id', containerKey: w.decisions.d1.containerKey, statement: 'Enterprise trials are capped at 30 days' };
  assert.deepEqual([(await rolloutFor(fresh, 'me')).id, (await rolloutFor(fresh, 'me')).replaced], [plan.id, false], 'undo is offered on the new decision too');
  assert.equal(await rolloutFor({ ...fresh, statement: 'Something else entirely' }, 'me'), null);
  assert.equal((await undoAll(plan.id)).left, 0);
  for (const id of [1, 2, 3, 4]) assert.deepEqual(w.pages[id].doc, before[id].doc);
  assert.equal(w.decisions.d1.status, 'ACTIVE'); assert.equal(await rolloutFor(w.decisions.d1, 'me'), null);
  assert.match((await undoRollout(plan.id, me)).error, /already undone/);
});

test('without permission on the decision’s page nothing at all changes', async () => {
  w.deny = ['1'];
  const plan = await planRollout('d1', NEW, me);
  assert.match((await startRollout(plan.id, me)).error, /permission/);
  assert.equal(w.decisions.d1.status, 'ACTIVE'); assert.deepEqual(w.writes, []);
  assert.match((await applyRollout(plan.id, rowsOf(plan, 2), me)).error, /does not fit/);
  w.deny = []; assert.equal((await startRollout(plan.id, me)).ok, true, 'and it can be tried again');
});

test('one page failing does not stop the others, and is not recorded as done', async () => {
  const plan = await planRollout('d1', NEW, me); await startRollout(plan.id, me);
  w.deny = ['2']; w.pages[3].doc = doc('Rewritten by a colleague.');
  assert.ok((await applyRollout(plan.id, rowsOf(plan, 2), me)).results.every((r) => !r.ok && /permission/.test(r.why)));
  assert.match((await applyRollout(plan.id, rowsOf(plan, 3), me)).results[0].why, /by hand/);
  assert.deepEqual(await finishRollout(plan.id, me), { ok: true, sentences: 0, pages: 0 });
  w.deny = []; assert.equal((await undoAll(plan.id)).left, 0); assert.deepEqual(lines(1), ['Intro.', OLD]);
});

test('undo keeps what others wrote in the meantime and says so', async () => {
  const plan = await planRollout('d1', NEW, me); await startRollout(plan.id, me);
  await applyRollout(plan.id, rowsOf(plan, 3), me); await finishRollout(plan.id, me);
  w.pages[3].doc = doc('Enterprise trials end after 30 days, or later for partners.', 'Enterprise trials end after 45 days.');
  const r = await undoAll(plan.id);
  assert.equal(r.left, 0); assert.deepEqual(r.kept, ['Page 3']); assert.equal(lines(3)[1], 'Enterprise trials end after 45 days.');
});

test('the browser cannot steer it: other people, other pages at once, unknown rows', async () => {
  const plan = await planRollout('d1', NEW, me);
  assert.match((await startRollout(plan.id, { accountId: 'other' })).error, /Only the person/);
  await startRollout(plan.id, me);
  assert.match((await applyRollout(plan.id, [...rowsOf(plan, 2), ...rowsOf(plan, 3)], me)).error, /One page/);
  const history = plan.items.find((x) => x.status === 'history').i;
  assert.deepEqual((await applyRollout(plan.id, [history, 999, 'x'], me)).results, []);
  assert.match((await startRollout(plan.id, me)).error, /does not fit/);
});

test('hidden pages are counted, never shown; pages that cannot be changed safely go to a person', async () => {
  w.hidden = ['confluence:page:3']; w.pages[2].doc = doc('Every Enterprise trial lasts 14 days.', 'Every Enterprise trial lasts 14 days.');
  const plan = await planRollout('d1', NEW, me);
  assert.equal(plan.hidden, 1); assert.ok(!JSON.stringify(plan).includes('Page 3'));
  assert.ok(plan.items.filter((x) => x.containerKey.endsWith(':2')).every((x) => x.status === 'person' && /more than once/.test(x.why)));
});

test('unusable input is refused in plain words', async () => {
  assert.match((await planRollout('d1', OLD, me)).error, /same as the current/);
  assert.match((await planRollout('d1', 'short', me)).error, /full sentence/);
  assert.match((await planRollout('nope', NEW, me)).error, /no longer exists/);
  w.hidden = ['confluence:page:1']; assert.match((await planRollout('d1', NEW, me)).error, /access/);
  w.hidden = []; w.decisions.d1.status = 'SUPERSEDED'; assert.match((await planRollout('d1', NEW, me)).error, /no longer in force/);
});

test('a decision recorded by hand has no page: the ledger entry is replaced and can be put back', async () => {
  w.decisions.d1.containerKey = 'manual:me'; w.pages[1].doc = doc('Unrelated.');
  const plan = await planRollout('d1', NEW, me); assert.equal(plan.source.manual, true);
  await startRollout(plan.id, me); assert.equal(w.decisions.manual2.statement, plan.after); assert.equal(w.rechecked, 1);
  await finishRollout(plan.id, me); await undoAll(plan.id);
  assert.deepEqual([w.decisions.manual2.status, w.decisions.d1.status], ['SUPERSEDED', 'ACTIVE']);
});
