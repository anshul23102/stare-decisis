// "Change a decision everywhere".
//
// A person changes a decision once. The app finds every page and work item that still says the old thing, shows the exact edit for
// each, and applies the ones the person ticked. The rules of "Suggest a fix" hold here too (see fixes.js): nothing changes without
// a click, every edit is made AS THAT PERSON, content is read again right before writing, and everything can be undone.
//
// The order is deliberate. The decision's own page is edited first: if this person may not edit it, nothing else is touched. From
// then on the new decision is in force, so anything left unticked or unfixable shows up in "Needs attention" by itself.
//
// Resolvers have 25 seconds, so the browser drives it: plan, start, one call per page, finish. The plan lives on the server; the
// browser only sends the plan's id and the numbers of the ticked rows, never text to write.

import { createHash, randomUUID } from 'node:crypto';
import { kvs } from '@forge/kvs';
import * as repo from './db/repo.js';
import { filterVisible } from './access.js';
import { extractFromSentence } from './engine/extract.js';
import { LedgerIndex } from './engine/conflict.js';
import { reverseEdits } from './engine/fix.js';
import { changeOf, updateFor, wholeEdit } from './engine/change.js';
import { followsOldOnly } from './semantic/judge.js';
import { similarStatements, invalidateDecisionVectors, ensureVectors } from './semantic/index.js';
import { refreshGateStatus } from './ingest/gate.js';
import { reverseCheck } from './ingest/pipeline.js';
import { readContent, writeContent, changeSentence, whyNot, refresh, guarded } from './fixes.js';

const TTL = { value: 30, unit: 'DAYS' };
const planKey = (id) => `roll:${id}`;
const lastKey = (decisionId) => `rollof:${decisionId}`;
// The new decision gets its id when its page is read again, so it is found by where it stands and what it says.
const newKey = (containerKey, text) => `rollto:${createHash('sha256').update(`${containerKey}|${String(text).trim().replace(/[.\s]+$/, '').toLowerCase()}`).digest('hex')}`;
export const MAX_ITEMS = 100;
const PRECHECK_MS = 9000; // reading pages for an exact preview stops here; the rest is checked when applied
const tidy = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const isManual = (key) => String(key).startsWith('manual:');

/** The new wording as a decision, or a reason why it cannot be one. */
export function readNewDecision(oldD, text) {
  const statement = tidy(text).slice(0, 1000);
  if (statement.length < 8) return { error: 'Write the new decision as one full sentence.' };
  // The page's sentence may be stored without its full stop; keep the same shape so only the changed words change.
  const shaped = /[.!?]$/.test(oldD.statement) ? statement : statement.replace(/[.]+$/, '');
  if (shaped === oldD.statement) return { error: 'This is the same as the current decision. Change the wording first.' };
  const parsed = extractFromSentence(shaped, { native: true });
  if (!parsed) return { error: 'Could not read a decision from that sentence. Try “We will …” or “X is capped at …”.' };
  return { decision: { ...parsed, statement: shaped, source: oldD.source } };
}

async function loadDecision(id, context) {
  const d = await repo.getDecision(String(id || ''));
  if (!d) return { error: 'That decision no longer exists.' };
  const [ok] = await filterVisible(context.accountId, [d]);
  if (!ok) return { error: 'You do not have access to the source of this decision.' };
  if (d.status !== 'ACTIVE') return { error: 'This decision is no longer in force, so there is nothing to change.' };
  return { d };
}

/** Stored sentences anywhere on the site that this change may touch: same words, or same meaning. */
async function candidates(oldD, newD) {
  const terms = [...LedgerIndex.docTerms(oldD), ...LedgerIndex.docTerms(newD)];
  const [byWord, byMeaning] = await Promise.all([
    repo.candidateStatements(terms, { limit: 300 }),
    similarStatements(oldD.statement, { k: 60 }).catch(() => []),
  ]);
  const key = (s) => `${s.containerKey}|${s.statement}`;
  const all = new Map(byWord.map((s) => [key(s), { s, sim: 0 }]));
  for (const { statement: s, sim } of byMeaning) all.set(key(s), { s, sim });
  return [...all.values()];
}

/** Everything that would change, worked out without writing anything. Rows the person cannot open are only counted. */
export async function findUpdates(oldD, newD, accountId) {
  const change = changeOf(oldD.statement, newD.statement);
  const found = [], open = [];
  const row = (s, u) => ({ ...u, containerKey: s.containerKey, title: s.containerTitle || s.containerKey, url: s.containerUrl || '', product: s.product });
  for (const { s, sim } of await candidates(oldD, newD)) {
    // the decision's own sentence (or a clause of it) is changed as the decision itself
    if (s.containerKey === oldD.containerKey && (oldD.statement.includes(s.statement) || s.statement.includes(oldD.statement))) continue;
    const u = updateFor(s.statement, oldD, newD, { change, sim });
    if (u) found.push(row(s, u)); else if (sim) open.push({ s, sim });
  }
  // The rules found nothing to swap. The second reader asks whether the sentence fitted the old decision and no longer fits the new
  // one. It cannot propose an edit, so these are always left to a person.
  open.sort((a, b) => b.sim - a.sim);
  const follows = await followsOldOnly(open.map((x) => x.s.statement), oldD.statement, newD.statement).catch(() => []);
  for (const i of follows) found.push(row(open[i].s, { status: 'person', before: open[i].s.statement, why: 'Fits the old decision but not the new one. Read it and reword it if needed.' }));
  // A sentence is stored whole and clause by clause: keep the longest.
  const distinct = found.filter((a) => !found.some((b) => b !== a && b.containerKey === a.containerKey && b.before.length > a.before.length && b.before.includes(a.before)));
  const visible = await filterVisible(accountId, distinct);
  const rank = { ready: 0, person: 1, history: 2 };
  return { change, hidden: distinct.length - visible.length, items: visible.sort((a, b) => rank[a.status] - rank[b.status] || a.title.localeCompare(b.title)) };
}

/** Open the affected pages as this person, so the preview only promises edits that can really be made. */
async function precheck(items) {
  const keys = [...new Set(items.filter((i) => i.status === 'ready').map((i) => i.containerKey))];
  const until = Date.now() + PRECHECK_MS;
  const work = async () => {
    for (let key = keys.shift(); key && Date.now() < until; key = keys.shift()) {
      const mine = items.filter((i) => i.containerKey === key && i.status === 'ready');
      try {
        const content = await readContent(key);
        for (const it of mine) { const c = changeSentence(content, it.before, it.edits); if (c.count !== 1) Object.assign(it, { status: 'person', why: whyNot(c.count) }); }
      } catch (e) { for (const it of mine) Object.assign(it, { status: 'person', why: String(e?.message || e) }); }
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
}

const forBrowser = ({ status, before, after, why, title, url, product, containerKey, checkReason, checkApproval }, i) =>
  ({ i, status, before, after, why, title, url, product, containerKey, checkReason, checkApproval });

export const planRollout = (decisionId, text, context) => guarded(async () => {
  const got = await loadDecision(decisionId, context);
  if (got.error) return got;
  const { d } = got;
  const next = readNewDecision(d, text);
  if (next.error) return next;
  const edit = wholeEdit(d.statement, next.decision.statement);
  const own = isManual(d.containerKey) ? null : { containerKey: d.containerKey, title: d.containerTitle, url: d.containerUrl, before: d.statement, edits: [edit] };
  // The decision's page is read while the rest of the site is searched: a person is waiting for this preview.
  const reading = own ? readContent(own.containerKey).then((content) => ({ content }), (error) => ({ error })) : null;
  const { items: all, hidden } = await findUpdates(d, next.decision, context.accountId);
  const items = all.slice(0, MAX_ITEMS);
  if (own) {
    const read = await reading;
    if (read.error) throw read.error;
    const c = changeSentence(read.content, own.before, own.edits);
    if (c.count !== 1) return { error: `The decision itself could not be changed on “${own.title}”. ${whyNot(c.count)}`, url: own.url };
  }
  await precheck(items);
  // Warnings against the old decision that disappear because the content already says the new thing.
  const open = await filterVisible(context.accountId, await repo.findingsForDecision(d.id));
  const settled = open.filter((f) => !items.some((i) => i.containerKey === f.container_key && (i.before.includes(f.statement) || f.statement.includes(i.before))))
    .map((f) => ({ title: f.container_title, url: f.container_url, statement: f.statement }));
  const id = randomUUID();
  await kvs.set(planKey(id), { id, by: context.accountId, at: Date.now(), state: 'planned', decisionId: d.id, containerKey: d.containerKey, before: d.statement, after: next.decision.statement, own, items, done: [] }, { ttl: TTL });
  return { id, before: d.statement, after: next.decision.statement, source: { title: d.containerTitle, url: d.containerUrl, manual: !own },
    items: items.map(forBrowser), settled, hidden, more: all.length - items.length };
});

async function loadPlan(id, context, states) {
  const p = await kvs.get(planKey(String(id || '')));
  if (!p) throw new Error('This change has expired. Please start again.');
  if (p.by !== context.accountId) throw new Error('Only the person who started this change can continue it.');
  if (!states.includes(p.state)) throw new Error(p.state === 'undone' ? 'This change was already undone.' : 'This step does not fit where the change is now. Please start again.');
  return p;
}
const save = (p) => kvs.set(planKey(p.id), p, { ttl: TTL });

/** Step 1: change the decision itself. Nothing else is touched if this fails. */
export const startRollout = (id, context) => guarded(async () => {
  const p = await loadPlan(id, context, ['planned']);
  const got = await loadDecision(p.decisionId, context);
  if (got.error) return got;
  const affected = await repo.containersWithFindingsFor(p.decisionId);
  const supersede = () => repo.setDecisionStatus(p.decisionId, 'SUPERSEDED', { actorAccountId: context.accountId, note: `Changed to: ${p.after}` });
  if (p.own) {
    const content = await readContent(p.own.containerKey);
    const c = changeSentence(content, p.own.before, p.own.edits);
    if (c.count !== 1) return { error: `Nothing was changed. ${whyNot(c.count)}` };
    p.state = 'started'; await save(p); // saved before the write, so there is always a way back
    try { await writeContent(content, c, 'Decision changed (Stare Decisis)'); } catch (e) { p.state = 'planned'; await save(p); throw e; }
    await supersede();
    await refresh(content);
  } else {
    p.state = 'started'; await save(p);
    await supersede();
    const parsed = extractFromSentence(p.after, { native: true });
    const saved = await repo.recordManualDecision({ ...parsed, statement: p.after }, { actorAccountId: context.accountId, containerKey: p.containerKey, title: got.d.containerTitle, url: '' });
    if (saved) { p.newManualId = saved.id; await save(p); await ensureVectors([saved.statement]).catch(() => null); await reverseCheck([saved], { excludeContainerKey: p.containerKey }); }
  }
  await invalidateDecisionVectors();
  await refreshGateStatus(affected);
  await Promise.all([lastKey(p.decisionId), newKey(p.containerKey, p.after)].map((k) => kvs.set(k, p.id, { ttl: TTL })));
  return { ok: true };
});

/** Step 2, once per page or work item: apply the ticked rows of that page in one save. */
export const applyRollout = (id, rows, context) => guarded(async () => {
  const p = await loadPlan(id, context, ['started']);
  const picked = [...new Set((rows || []).map(Number))].filter((i) => p.items[i]?.status === 'ready' && !p.done.some((x) => x.i === i));
  if (!picked.length) return { results: [] };
  const key = p.items[picked[0]].containerKey;
  if (picked.some((i) => p.items[i].containerKey !== key)) return { error: 'One page at a time, please.' };
  let content;
  try { content = await readContent(key); } catch (e) { return { results: picked.map((i) => ({ i, ok: false, why: String(e?.message || e) })) }; }
  const results = [], total = { doc: null, summary: null };
  let now = content;
  for (const i of picked) {
    const c = changeSentence(now, p.items[i].before, p.items[i].edits);
    if (c.count !== 1) { results.push({ i, ok: false, why: whyNot(c.count) }); continue; }
    if (c.doc) total.doc = c.doc;
    if (c.summary) total.summary = c.summary;
    now = { ...now, doc: c.doc || now.doc, summary: c.summary || now.summary };
    results.push({ i, ok: true });
  }
  const ok = results.filter((r) => r.ok);
  if (ok.length) {
    p.done.push(...ok.map((r) => ({ i: r.i }))); await save(p);
    try { await writeContent(content, total, 'Updated to match a changed decision (Stare Decisis)'); } catch (e) {
      p.done = p.done.filter((x) => !ok.some((r) => r.i === x.i)); await save(p);
      return { results: results.map((r) => ({ i: r.i, ok: false, why: r.why || String(e?.message || e) })) };
    }
    await refresh(content);
  }
  return { results };
});

export const finishRollout = (id, context) => guarded(async () => {
  const p = await loadPlan(id, context, ['started']);
  p.state = 'finished'; p.corrected = p.done.length + (p.own ? 1 : 0); await save(p);
  const pages = new Set(p.done.map((x) => p.items[x.i].containerKey)).size;
  await repo.audit({ actorAccountId: context.accountId, actorKind: 'user', action: 'DECISION_CHANGED_EVERYWHERE', targetId: p.decisionId, detail: { rolloutId: p.id, sentences: p.done.length, pages, corrected: p.corrected } })
    .catch((e) => console.warn('rollout: audit entry failed', String(e?.message || e).slice(0, 120)));
  return { ok: true, sentences: p.done.length, pages };
});

/** The change that replaced this decision, or that made it, if this person can still undo it. */
export async function rolloutFor(d, accountId) {
  for (const key of [lastKey(d.id), newKey(d.containerKey, d.statement)]) {
    const id = await kvs.get(key).catch(() => null);
    const p = id ? await kvs.get(planKey(id)).catch(() => null) : null;
    if (p && p.by === accountId && ['started', 'finished', 'undoing'].includes(p.state)) return { id: p.id, before: p.before, after: p.after, sentences: p.done.length, replaced: p.decisionId === d.id };
  }
  return null;
}

/** Undo, one page per call. Returns { left } until nothing is left; then the old decision is back in force. */
export const undoRollout = (id, context) => guarded(async () => {
  const p = await loadPlan(id, context, ['started', 'finished', 'undoing']);
  if (p.state !== 'undoing') { p.state = 'undoing'; p.kept = []; await save(p); }
  const last = p.done[p.done.length - 1];
  if (last) {
    const key = p.items[last.i].containerKey;
    const mine = p.done.filter((x) => p.items[x.i].containerKey === key);
    try {
      const content = await readContent(key);
      const total = { doc: null, summary: null };
      let now = content;
      for (const { i } of mine) {
        const it = p.items[i], c = changeSentence(now, it.after, reverseEdits(it.before, it.edits));
        if (c.count !== 1) { p.kept.push(it.title); continue; }
        if (c.doc) total.doc = c.doc;
        if (c.summary) total.summary = c.summary;
        now = { ...now, doc: c.doc || now.doc, summary: c.summary || now.summary };
      }
      if (total.doc || total.summary) { await writeContent(content, total, 'Undid a decision change (Stare Decisis)'); await refresh(content); }
    } catch (e) { p.kept.push(p.items[last.i].title); console.warn('rollout undo:', String(e?.message || e).slice(0, 120)); }
    p.done = p.done.filter((x) => p.items[x.i].containerKey !== key);
    await save(p);
    return { left: new Set(p.done.map((x) => p.items[x.i].containerKey)).size + 1 };
  }
  if (p.own) {
    const content = await readContent(p.own.containerKey);
    const c = changeSentence(content, p.after, reverseEdits(p.own.before, p.own.edits));
    if (c.count !== 1) { p.state = 'finished'; await save(p); return { error: `The decision’s own page was edited since, so it was left as it is. ${whyNot(c.count)}` }; }
    await writeContent(content, c, 'Undid a decision change (Stare Decisis)');
    await refresh(content);
  } else if (p.newManualId) await repo.setDecisionStatus(p.newManualId, 'SUPERSEDED', { actorAccountId: context.accountId, note: 'Change undone' });
  const back = await repo.setDecisionStatus(p.decisionId, 'ACTIVE', { actorAccountId: context.accountId, note: 'Change undone' });
  await invalidateDecisionVectors();
  await refreshGateStatus(await reverseCheck([back], { excludeContainerKey: back.containerKey }));
  p.state = 'undone'; await save(p);
  if (p.corrected) {
    await repo.audit({ actorAccountId: context.accountId, actorKind: 'user', action: 'DECISION_CHANGE_UNDONE', targetId: p.decisionId,
      detail: { rolloutId: p.id, corrected: Math.max(0, p.corrected - p.kept.length) } }).catch((e) => console.warn('rollout: audit entry failed', String(e?.message || e).slice(0, 120)));
  }
  await kvs.delete(lastKey(p.decisionId)).catch(() => {});
  return { left: 0, kept: [...new Set(p.kept)] };
});
