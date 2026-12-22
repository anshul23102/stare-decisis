// The one thing Stare Decisis writes without a click: a single comment on a Jira ticket that starts to contradict a decision.
// People should not have to open a panel to find out. The rules that keep it from becoming noise, or a leak:
//   - only firm conflicts found by rules, never the second reader's opinions;
//   - only when somebody has just created or edited the ticket, never while a whole site is being scanned;
//   - one comment per ticket, ever. Its text changes to "Settled" and back, and changing it notifies nobody;
//   - it quotes nothing: a person who can read the ticket may not be allowed to read the page with the decision;
//   - not on service desks, where customers read comments, and not on finished work;
//   - an admin can turn it off.

import { kvs } from '@forge/kvs';
import { JIRA_ENABLED, writeAppComment } from '../jira.js';
import { findingsForContainer } from '../db/repo.js';
import { getSettings } from '../settings.js';

const keyFor = (issueKey) => `notice:${issueKey}`;
/** "Probably a real conflict" or better. */
export const MIN_SCORE = 0.55;

/** How long a ticket counts as just written. */
export const NEW_FOR_MS = 10 * 60 * 1000;
/**
 * Is this the moment to tell somebody? Only while a person is working on the ticket (`live`), and only when the conflict is new.
 * A ticket opened right after it was created is read by the panel first, so the background job finds the conflict already
 * stored, or the text unchanged. On a ticket that is minutes old that is still news; on an older one it is not.
 */
export const isNews = (src, { live, unchanged = false, knewAlready = false }, now = Date.now()) => {
  if (!live || src.product !== 'jira') return false;
  const age = now - (src.createdMs || 0);
  return age < NEW_FOR_MS || (!unchanged && !knewAlready);
};

const text = (t, strong) => ({ type: 'text', text: t, ...(strong ? { marks: [{ type: 'strong' }] } : {}) });
const doc = (...content) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content }] });
const mention = (accountId) => (accountId ? [{ type: 'mention', attrs: { id: accountId } }, text(' ')] : []);

export const openText = (accountId) => doc(...mention(accountId), text('This ticket says something different from a decision that was already made. '),
  text('Which one is right?', true), text(' Open '), text('Stare Decisis', true), text(' in the right-hand sidebar to see both sides and settle it.'));
export const settledText = () => doc(text('Settled.', true), text(' This ticket and the earlier decision no longer disagree, or somebody said that both can stand.'));

export const readNotice = (issueKey) => (JIRA_ENABLED ? kvs.get(keyFor(issueKey)).catch(() => null) : Promise.resolve(null));

/** A ticket somebody just wrote contradicts a decision: say so on the ticket, once. */
export async function headsUp(src) {
  if (!JIRA_ENABLED || src.product !== 'jira' || src.quiet) return false;
  if ((await getSettings()).comments === false) return false;
  const rows = await findingsForContainer(src.containerKey);
  const firm = rows.some((f) => f.state === 'OPEN' && f.relation !== 'POSSIBLE' && !Number(f.came_first) && Number(f.score) >= MIN_SCORE);
  if (!firm) return false;
  // Claim first: the sample loader and the Jira event can look at a new ticket at the same moment, and only one may write.
  try { await kvs.set(keyFor(src.issueKey), { state: 'claimed' }, { keyPolicy: 'FAIL_IF_EXISTS' }); } catch { return false; }
  const commentId = await writeAppComment(src.issueKey, openText(src.ownerAccountId)).catch(() => null);
  if (!commentId) { await kvs.delete(keyFor(src.issueKey)).catch(() => null); return false; }
  await kvs.set(keyFor(src.issueKey), { state: 'open', commentId, who: src.ownerAccountId || null });
  return true;
}

/** Keep the comment true: "Settled" when no conflict is left, the question again when one comes back (after an undo). */
export async function syncNotice(issueKey, openCount) {
  const n = await readNotice(issueKey);
  const want = openCount > 0 ? 'open' : 'settled';
  if (!n?.commentId || n.state === want) return;
  const id = await writeAppComment(issueKey, want === 'open' ? openText(n.who) : settledText(), n.commentId).catch(() => null);
  if (id) await kvs.set(keyFor(issueKey), { ...n, state: want });
}
