// "Suggest a fix": preview, apply and undo a one-sentence correction on a Confluence page or a work item.
//
// The rules that keep this safe:
//   - Nothing is ever changed on its own. A person sees the exact before and after, and clicks.
//   - The edit is made AS THAT PERSON, so Confluence and Jira enforce their edit permission and record them as the author.
//   - The browser only sends the finding's id and the text it was shown. The edit itself is worked out again on the server.
//   - The content is read again right before writing. If the sentence has changed, nothing is written.
//   - Undo puts back only that sentence, so edits other people made in the meantime are kept.

import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import * as repo from './db/repo.js';
import { filterVisible } from './access.js';
import { indexContainer } from './ingest/pipeline.js';
import { extractFromSentence } from './engine/extract.js';
import { suggestFix, applyToAdf, applyToText, reverseEdits } from './engine/fix.js';
import { readIssueForEdit, writeIssueFields } from './jira.js';

const UNDO_TTL = { value: 7, unit: 'DAYS' };
const undoKey = (findingId) => `fix:${findingId}`;

/** The suggested correction for a finding, or null. Pure, so lists can show the button without extra reads. */
export function fixFor(statement, decisionStatement) {
  const decision = extractFromSentence(String(decisionStatement || ''), { native: true });
  return decision ? suggestFix(statement, decision) : null;
}

/** Change one sentence in fetched content. Exactly one place must match; anything else is left to a person. */
export function changeSentence(content, statement, edits) {
  const body = content.doc ? applyToAdf(content.doc, statement, edits) : { doc: null, count: 0 };
  const line = content.summary ? applyToText(content.summary, statement, edits) : { text: content.summary, count: 0 };
  const total = body.count + line.count;
  if (total !== 1) return { count: total };
  return { count: 1, doc: body.count ? body.doc : null, summary: line.count ? line.text : null };
}

function fail(status, what) {
  if (status === 403 || status === 404 || status === 401) return new Error(`You do not have permission to edit this ${what}.`);
  if (status === 409) return new Error(`Someone else just edited this ${what}. Nothing was changed; please try again.`);
  return new Error(`The ${what} could not be updated (error ${status}). Nothing was changed.`);
}

export async function readContent(containerKey) {
  const [product, , id] = String(containerKey).split(':');
  if (product === 'jira') {
    const issue = await readIssueForEdit(id);
    if (!issue.ok) throw fail(issue.status, 'work item');
    return { product, id, doc: issue.description, summary: issue.summary };
  }
  if (product !== 'confluence') throw new Error('This entry was recorded by hand, so there is no page to change.');
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`);
  if (!res.ok) throw fail(res.status, 'page');
  const page = await res.json();
  if (page.status !== 'current') throw new Error('This page is not published, so it was left alone.');
  return { product, id, doc: JSON.parse(page.body?.atlas_doc_format?.value || 'null'), title: page.title, version: page.version?.number };
}

export async function writeContent(content, changed, message) {
  if (content.product === 'jira') {
    const status = await writeIssueFields(content.id, { ...(changed.doc ? { description: changed.doc } : {}), ...(changed.summary ? { summary: changed.summary } : {}) });
    if (status >= 300) throw fail(status, 'work item');
    return;
  }
  // The version number makes Confluence reject the write if anyone saved the page since it was read.
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${content.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ id: content.id, status: 'current', title: content.title,
      body: { representation: 'atlas_doc_format', value: JSON.stringify(changed.doc) },
      version: { number: content.version + 1, message } }),
  });
  if (!res.ok) throw fail(res.status, 'page');
}

export const whyNot = (count) => (count > 1
  ? 'This sentence appears more than once, so please change it by hand.'
  : 'The sentence was edited, is in a comment, or is split by formatting, so please change it by hand.');

async function load(id, context) {
  const f = await repo.getFinding(String(id || ''));
  if (!f) return { error: 'That conflict no longer exists.' };
  const d = await repo.getDecision(f.decision_id);
  if (!d) return { error: 'The earlier decision no longer exists.' };
  const seen = await filterVisible(context.accountId, [{ containerKey: f.container_key }, { containerKey: d.containerKey }]);
  if (seen.length < 2) return { error: 'You do not have access to both sides of this conflict.' };
  return { f, d };
}

async function plan(id, context) {
  const got = await load(id, context);
  if (got.error) return got;
  const { f, d } = got;
  if (!['OPEN', 'ACKNOWLEDGED'].includes(f.state) || d.status !== 'ACTIVE') return { error: 'This conflict is already settled.' };
  if (Number(f.came_first)) return { error: 'This decision was recorded first. The newer page or work item is the one to change.' };
  if (Number(f.formal_side)) return { error: 'This is a formal decision, and the other side was only mentioned in text. Please settle this one by hand.' };
  const fix = fixFor(f.statement, d.statement);
  if (!fix) return { error: 'There is no single safe change to suggest here.' };
  const content = await readContent(f.container_key);
  const changed = changeSentence(content, fix.before, fix.edits);
  if (changed.count !== 1) return { error: whyNot(changed.count) };
  return { f, d, fix, content, changed };
}

/** Re-index so the warning, the byline and the Jira gate catch up now. The product event does the same a little later. */
export async function refresh(content) {
  try { await indexContainer({ product: content.product, id: content.id, force: true }); } catch (e) { console.warn('fix: re-check left to the page event', String(e?.message || e).slice(0, 120)); }
}

export const guarded = async (fn) => { try { return await fn(); } catch (e) { return { error: String(e?.message || e) }; } };

export const previewFix = (id, context) => guarded(async () => {
  const p = await plan(id, context);
  if (p.error) return { error: p.error };
  return { before: p.fix.before, after: p.fix.after, changes: p.fix.changes, checkReason: p.fix.checkReason, checkApproval: p.fix.checkApproval, where: p.content.product === 'jira' ? 'work item' : 'page', decision: p.d.statement };
});

export const applyFix = (id, expected, context) => guarded(async () => {
  const p = await plan(id, context);
  if (p.error) return { error: p.error };
  if (p.fix.after !== expected) return { error: 'The suggestion changed since you saw it. Please open it again.' };
  // Saved before the write, so a change is never made without a way back.
  await kvs.set(undoKey(p.f.id), { containerKey: p.f.container_key, decisionId: p.d.id, after: p.fix.after, edits: reverseEdits(p.fix.before, p.fix.edits), by: context.accountId }, { ttl: UNDO_TTL });
  await writeContent(p.content, p.changed, 'Aligned with an earlier decision (Stare Decisis)');
  // The decision's history is visible to everyone who can see the decision, so the changed text itself is not stored there.
  await repo.audit({ actorAccountId: context.accountId, actorKind: 'user', action: 'FIX_APPLIED', targetId: p.d.id, detail: { findingId: p.f.id } })
    .catch((e) => console.warn('fix: audit entry failed', String(e?.message || e).slice(0, 120)));
  await refresh(p.content);
  return { ok: true, after: p.fix.after };
});

export const undoFix = (id, context) => guarded(async () => {
  const saved = await kvs.get(undoKey(String(id || '')));
  if (!saved) return { error: 'There is nothing to undo.' };
  if (saved.by !== context.accountId) return { error: 'Only the person who applied this change can undo it here.' };
  const content = await readContent(saved.containerKey);
  const changed = changeSentence(content, saved.after, saved.edits);
  if (changed.count !== 1) return { error: whyNot(changed.count) };
  await writeContent(content, changed, 'Undid a change made with Stare Decisis');
  await kvs.delete(undoKey(String(id))).catch(() => {});
  await repo.audit({ actorAccountId: context.accountId, actorKind: 'user', action: 'FIX_UNDONE', targetId: saved.decisionId, detail: { findingId: String(id) } })
    .catch((e) => console.warn('fix: audit entry failed', String(e?.message || e).slice(0, 120)));
  await refresh(content);
  return { ok: true };
});
