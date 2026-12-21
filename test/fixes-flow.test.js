// The whole "Suggest a fix" flow (preview, apply, undo) against a fake Confluence and Jira.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const w = globalThis.__fixWorld = {};
const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS = {
  '@forge/api': stub(`const w = globalThis.__fixWorld;
    export const route = (s, ...v) => s.reduce((a, x, i) => a + x + (v[i] ?? ''), '');
    const as = (who) => () => ({ requestConfluence: (u, o) => w.http(who, u, o), requestJira: (u, o) => w.http(who, u, o) });
    export default { asUser: as('user'), asApp: as('app') };`),
  '@forge/kvs': stub(`const m = globalThis.__fixWorld.kv = new Map(); export const kvs = { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } };`),
  './db/repo.js': stub(`const w = globalThis.__fixWorld; export const getFinding = async (id) => w.finding?.id === id ? w.finding : null; export const getDecision = async () => w.decision; export const audit = async (a) => { w.audit.push(a); };`),
  './access.js': stub(`export const filterVisible = async (a, xs) => xs.filter((x) => !globalThis.__fixWorld.hidden.includes(x.containerKey));`),
  './ingest/pipeline.js': stub(`export const indexContainer = async (c) => { globalThis.__fixWorld.indexed.push(c); };`),
};
registerHooks({ resolve: (spec, ctx, next) => (STUBS[spec] && !/node_modules/.test(ctx.parentURL || '') ? { url: STUBS[spec], shortCircuit: true, format: 'module' } : next(spec, ctx)) });
const { previewFix, applyFix, undoFix } = await import('../src/fixes.js');

const SAID = 'Enterprise trials will be extended to 30 days', FIXED = 'Enterprise trials will stay at 14 days';
const para = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
const page = (...lines) => ({ type: 'doc', version: 1, content: lines.map(para) });
const me = { accountId: 'me' };
const text = () => w.page.doc.content.map((p) => p.content[0].text);

beforeEach(() => {
  Object.assign(w, { audit: [], indexed: [], hidden: [], writes: 0, writeStatus: 200,
    finding: { id: 'f1', state: 'OPEN', statement: SAID, decision_id: 'd1', container_key: 'confluence:page:7' },
    decision: { id: 'd1', status: 'ACTIVE', statement: 'Enterprise trials are capped at 14 days', containerKey: 'confluence:page:1' },
    page: { title: 'Sales plan', version: 3, status: 'current', doc: page('Intro.', `${SAID}.`) }, issue: { summary: SAID, description: null } });
  w.kv.clear();
  w.http = async (who, url, o) => {
    assert.equal(who, 'user', 'every read and write must run as the clicking person');
    const reply = (status, data) => ({ ok: status < 300, status, json: async () => data });
    if (url.includes('/issue/')) {
      if (o?.method !== 'PUT') return reply(200, { fields: structuredClone(w.issue) });
      Object.assign(w.issue, JSON.parse(o.body).fields); w.writes++; return reply(204);
    }
    if (o?.method !== 'PUT') return reply(200, { id: '7', status: w.page.status, title: w.page.title, version: { number: w.page.version }, body: { atlas_doc_format: { value: JSON.stringify(w.page.doc) } } });
    if (w.writeStatus >= 300) return reply(w.writeStatus);
    const b = JSON.parse(o.body);
    if (b.version.number !== w.page.version + 1) return reply(409);
    Object.assign(w.page, { version: b.version.number, title: b.title, doc: JSON.parse(b.body.value) }); w.writes++;
    return reply(200, {});
  };
});

test('preview changes nothing; apply edits one sentence; undo keeps later edits by others', async () => {
  const p = await previewFix('f1', me);
  assert.equal(p.after, FIXED); assert.equal(w.writes, 0);
  assert.deepEqual(await applyFix('f1', p.after, me), { ok: true, after: FIXED });
  assert.deepEqual(text(), ['Intro.', `${FIXED}.`]); assert.equal(w.page.title, 'Sales plan');
  assert.equal(w.indexed.length, 1); assert.equal(w.audit[0].action, 'FIX_APPLIED');
  assert.ok(!JSON.stringify(w.audit).includes('Enterprise'), 'page text must not leak into the decision history');
  w.page.doc.content[0].content[0].text = 'New intro by a colleague.'; w.page.version++;
  assert.deepEqual(await undoFix('f1', me), { ok: true });
  assert.deepEqual(text(), ['New intro by a colleague.', `${SAID}.`]);
  assert.match((await undoFix('f1', me)).error, /nothing to undo/);
});

test('nothing is written when it should not be', async () => {
  const refuse = async (re, expected = FIXED) => { const r = await applyFix('f1', expected, me); assert.match(r.error, re); assert.equal(w.writes, 0); };
  await refuse(/changed since you saw it/, 'Something the person never saw');
  w.page.doc = page('Enterprise trials will be extended to 45 days.'); await refuse(/by hand/);
  w.page.doc = page(`${SAID}.`, `${SAID}.`); await refuse(/more than once/);
  w.page.doc = page(`${SAID}.`); w.writeStatus = 403; await refuse(/permission/);
  w.writeStatus = 409; await refuse(/just edited/);
  w.writeStatus = 200; w.hidden = ['confluence:page:1']; await refuse(/access to both sides/);
  w.hidden = []; w.decision.status = 'SUPERSEDED'; await refuse(/already settled/);
  w.decision.status = 'ACTIVE'; w.finding.state = 'DISMISSED'; await refuse(/already settled/);
  w.finding.state = 'OPEN'; w.finding.came_first = 1; await refuse(/recorded first/);
  w.finding.came_first = 0; w.finding.formal_side = 1; await refuse(/formal decision/);
  w.finding.formal_side = 0; w.page.status = 'draft'; await refuse(/not published/);
});

test('only the person who applied a change can undo it here', async () => {
  await applyFix('f1', FIXED, me);
  assert.match((await undoFix('f1', { accountId: 'other' })).error, /Only the person/);
  assert.deepEqual(text(), ['Intro.', `${FIXED}.`]);
});

test('work items: the summary is corrected and restored', async (t) => {
  if (!(await import('../src/jira.js')).JIRA_ENABLED) return t.skip('Confluence-only edition');
  w.finding.container_key = 'jira:issue:ABC-1';
  assert.equal((await previewFix('f1', me)).where, 'work item');
  assert.equal((await applyFix('f1', FIXED, me)).ok, true); assert.equal(w.issue.summary, FIXED);
  assert.equal((await undoFix('f1', me)).ok, true); assert.equal(w.issue.summary, SAID);
});
