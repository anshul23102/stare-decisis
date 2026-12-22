// The one comment the app writes by itself: when it appears, what it says, and when it must stay silent.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const w = globalThis.__notice = {};
const stub = (code) => `data:text/javascript,${encodeURIComponent(`const w = globalThis.__notice; ${code}`)}`;
const STUBS = {
  '@forge/kvs': stub(`export const kvs = { get: async (k) => structuredClone(w.kv.get(k)), delete: async (k) => { w.kv.delete(k); },
    set: async (k, v, o) => { if (o?.keyPolicy === 'FAIL_IF_EXISTS' && w.kv.has(k)) throw new Error('exists'); w.kv.set(k, structuredClone(v)); } };`),
  '../jira.js': stub(`export const JIRA_ENABLED = true; export const writeAppComment = async (key, body, id = null) => { if (w.refuse) return null; w.writes.push({ key, id, text: JSON.stringify(body) }); return id || 'c1'; };`),
  '../db/repo.js': stub(`export const findingsForContainer = async () => w.rows;`),
  '../settings.js': stub(`export const getSettings = async () => ({ comments: w.on });`),
};
registerHooks({ resolve: (s, c, n) => (STUBS[s] && /ingest\/notice\.js/.test(c.parentURL || '') ? { url: STUBS[s], shortCircuit: true, format: 'module' } : n(s, c)) });
const { headsUp, isNews, syncNotice, NEW_FOR_MS } = await import('../src/ingest/notice.js');

const ticket = { product: 'jira', issueKey: 'ABC-1', containerKey: 'jira:issue:ABC-1', ownerAccountId: 'ann' };
const firm = { state: 'OPEN', relation: 'CONFLICT', score: 0.7, came_first: 0, statement: 'Trials run 30 days', decision_statement: 'SECRET: trials are capped at 14 days', decision_title: 'SECRET page' };
beforeEach(() => Object.assign(w, { kv: new Map(), writes: [], rows: [firm], on: true, refuse: false }));

test('a ticket that contradicts a decision gets one comment, for its reporter, that quotes nothing', async () => {
  assert.equal(await headsUp(ticket), true);
  assert.equal(await headsUp(ticket), false, 'never a second one');
  assert.equal(w.writes.length, 1);
  assert.match(w.writes[0].text, /"id":"ann"/);
  assert.match(w.writes[0].text, /Which one is right\?/);
  assert.doesNotMatch(w.writes[0].text, /SECRET|14 days|30 days/, 'the reader may not be allowed to open the page with the decision');
});

test('two jobs looking at one new ticket at the same moment write one comment', async () => {
  await Promise.all([headsUp(ticket), headsUp(ticket), headsUp(ticket)]);
  assert.equal(w.writes.length, 1);
});

test('silent: opinions, weak hints, the earlier side, service desks and finished work, pages, and when switched off', async () => {
  for (const patch of [{ relation: 'POSSIBLE' }, { score: 0.5 }, { came_first: 1 }, { state: 'ACKNOWLEDGED' }]) { w.rows = [{ ...firm, ...patch }]; assert.equal(await headsUp(ticket), false, JSON.stringify(patch)); }
  w.rows = [firm];
  assert.equal(await headsUp({ ...ticket, quiet: true }), false);
  assert.equal(await headsUp({ ...ticket, product: 'confluence' }), false);
  w.on = false;
  assert.equal(await headsUp(ticket), false);
  assert.equal(w.writes.length, 0);
});

test('the comment follows the truth: settled, open again after an undo, and no write when nothing changed', async () => {
  await headsUp(ticket);
  await syncNotice('ABC-1', 1);
  assert.equal(w.writes.length, 1);
  await syncNotice('ABC-1', 0);
  await syncNotice('ABC-1', 0);
  assert.equal(w.writes.length, 2);
  assert.equal(w.writes[1].id, 'c1', 'the same comment, not a new one');
  assert.match(w.writes[1].text, /Settled/);
  await syncNotice('ABC-1', 1);
  assert.match(w.writes[2].text, /Which one is right/);
  await syncNotice('XYZ-9', 0);
  assert.equal(w.writes.length, 3, 'a ticket without a comment gets none');
});

test('when Jira refuses, nothing is remembered, so a later edit can try again', async () => {
  w.refuse = true;
  assert.equal(await headsUp(ticket), false);
  w.refuse = false;
  assert.equal(await headsUp(ticket), true);
});

test('a new ticket opened at once, so that the panel read it first, still gets its comment; an old one does not', () => {
  const now = 1_800_000_000_000, fresh = { ...ticket, createdMs: now - 5000 }, old = { ...ticket, createdMs: now - NEW_FOR_MS - 1 };
  assert.equal(isNews(fresh, { live: true, unchanged: true }, now), true, 'the panel stored it a moment ago');
  assert.equal(isNews(fresh, { live: true, knewAlready: true }, now), true, 'the panel is storing it right now');
  assert.equal(isNews(old, { live: true, unchanged: true }, now), false);
  assert.equal(isNews(old, { live: true, knewAlready: true }, now), false);
  assert.equal(isNews(old, { live: true }, now), true, 'an edit that brings a new conflict');
  assert.equal(isNews(fresh, { live: false }, now), false, 'never during a site scan');
  assert.equal(isNews({ ...fresh, product: 'confluence' }, { live: true }, now), false);
});
