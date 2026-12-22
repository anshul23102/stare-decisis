// One-click demo content so a judge (or a new customer) sees Stare Decisis working on a fresh site.
// Creates, AS THE CLICKING USER, a small set of realistic Confluence decision pages and Jira work
// items that contradict them, then indexes them in order (decisions first, conflicts second).
// Work is split into steps that the UI runs one at a time: each call stays far below the 25 s resolver
// limit, and the person sees real progress instead of a long spinner.

import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { adf } from './engine/adf.js';
import { indexContainer } from './ingest/pipeline.js';
import { JIRA_ENABLED, prepareSampleProject, createSampleIssue, findIssueBySummary, deleteIssue } from './jira.js';

const DECISION_PAGES = [
  {
    title: 'ADR-012: Datastore for the billing service',
    body: adf.doc(
      adf.h(2, 'Context'),
      adf.p('Billing needs multi-row transactions for invoices, credits and refunds. We compared PostgreSQL, MongoDB and DynamoDB in a two-week spike.'),
      adf.h(2, 'Decision'),
      adf.decisions('We will use PostgreSQL over MongoDB for the billing service.', 'Invoices are retained for 7 years in the primary database.'),
      adf.h(2, 'Consequences'),
      adf.p('The platform team owns backups. Read replicas serve reporting queries.'),
    ),
  },
  {
    title: 'Pricing and discount policy (2026)',
    body: adf.doc(
      adf.h(2, 'Decisions'),
      adf.decisions(
        'Discounts for new customers are capped at 15%.',
        'Price lists are published in US dollars and euros.',
      ),
      adf.p('Agreed by sales and finance. Larger discounts go to the pricing committee.'),
    ),
  },
  {
    title: 'Contract signing standard',
    body: adf.doc(
      adf.h(2, 'Outcome'),
      adf.decisions('Customer contracts are signed only through DocuSign.'),
      adf.h(2, 'Why'),
      adf.p('One signing tool keeps every signed contract in one archive.'),
    ),
  },
  {
    title: 'Support SLAs for Enterprise customers',
    body: adf.doc(
      adf.h(2, 'Decision'),
      adf.decisions('Enterprise P1 tickets get a first human response within 30 minutes.', 'Enterprise trials are capped at 14 days.'),
    ),
  },
];

// Ordinary pages that repeat a decision. They agree with it today; when the decision changes, these are what has to follow.
const REPEATING_PAGES = [
  {
    title: 'Sales playbook: Enterprise deals',
    body: adf.doc(
      adf.h(2, 'Before the first call'),
      adf.p('Every Enterprise trial lasts 14 days. Starter trials run for 14 days as well, but they are set by the growth team.'),
      adf.h(2, 'References'),
      adf.p('We gave Globex a 14-day Enterprise trial in March. They signed a week later.'),
    ),
  },
  {
    title: 'Customer onboarding checklist',
    body: adf.doc(
      adf.p('Create the workspace, invite the admins and book the kick-off call.'),
      adf.p('Remind the customer that Enterprise trials end after two weeks.'),
    ),
  },
];

// Content written later by other teams that quietly contradicts the decisions above.
const CONFLICTING_PAGES = [
  {
    title: 'Invoicing v2: technical design',
    body: adf.doc(
      adf.h(2, 'Storage'),
      adf.p('The billing service stores invoices in MongoDB, because the document model fits line items.'),
    ),
  },
  {
    title: 'Support handbook: Enterprise customers',
    body: adf.doc(
      adf.h(2, 'Response times'),
      adf.p('Enterprise P1 tickets get a first human response within 2 hours.'),
      adf.h(2, 'Escalation'),
      adf.p('The support lead joins the call when the customer asks for an update.'),
    ),
  },
];

// Confluence-only edition: the same three conflicts, written as a Confluence page.
const CONFLICTING_PAGE_FOR_ISSUES = {
  title: 'New-year sales plan',
  body: adf.doc(
    adf.h(2, 'Trials'),
    adf.p('Sales leadership approved this: Enterprise trials will be extended to 30 days starting next month.'),
    adf.h(2, 'Welcome offer'),
    adf.p('New customers will get a 25% discount until the end of the quarter.'),
    adf.h(2, 'Renewals'),
    adf.p('The renewal contract for Initech will be signed in Adobe Sign.'),
  ),
};

const CONFLICTING_ISSUES = [
  {
    summary: 'Prepare the trial for Acme',
    description: 'Acme will get a 14-day Enterprise trial. Set up the workspace and invite their admins.',
  },
  {
    summary: 'Renew the Initech contract',
    description: 'The renewal contract for Initech will be signed in Adobe Sign.',
  },
  {
    summary: 'Launch the new-year welcome offer',
    description: 'New customers will get a 25% discount until the end of the quarter.',
  },
  {
    summary: 'Extend Enterprise trial length',
    description: 'Sales leadership approved this: Enterprise trials will be extended to 30 days starting next month.',
  },
];

async function ok(res, what) {
  if (!res.ok) throw new Error(`${what}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

/** The space for the sample pages when there is no global one: a shared space first, a personal one last, never a system one. */
export function pickSampleSpace(spaces) {
  const usable = spaces.filter((s) => s.type !== 'system');
  return usable.find((s) => s.type === 'collaboration') || usable.find((s) => s.type !== 'personal') || usable[0] || null;
}

async function pickSpace(spaceKey) {
  const res = spaceKey
    ? await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}&limit=1`)
    : await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?type=global&status=current&limit=1`);
  let space = (await ok(res, 'find space')).results?.[0];
  // A new site may have no "global" space at all: Confluence also makes collaboration, onboarding and personal spaces.
  if (!space && !spaceKey) {
    const all = await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?status=current&limit=250`);
    space = pickSampleSpace((await ok(all, 'find space')).results || []);
  }
  if (!space) throw new Error('No Confluence space found. Create a space first or pass its key.');
  return space;
}

/** Id of a current page in the space with exactly this title, or null. */
async function findPage(spaceId, title) {
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/spaces/${spaceId}/pages?title=${title}&status=current&limit=1`);
  if (!res.ok) return null;
  return (await res.json()).results?.[0]?.id || null;
}

async function createPage(spaceId, page) {
  const data = await ok(await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ spaceId, status: 'current', title: page.title, body: { representation: 'atlas_doc_format', value: JSON.stringify(page.body) } }),
  }), `create page ${page.title}`);
  return String(data.id);
}

// What the loader created is remembered, so "Remove sample content" removes exactly that and never anything else.
const TRACK_KEY = 'seed:items';
async function track(item) {
  const items = (await kvs.get(TRACK_KEY).catch(() => null)) || [];
  if (!items.some((x) => x.type === item.type && x.id === item.id)) items.push(item);
  await kvs.set(TRACK_KEY, items);
}

/** Sample items created by the loader and not yet removed. */
export async function sampleItems() {
  return (await kvs.get(TRACK_KEY).catch(() => null)) || [];
}

/**
 * Remove the sample content: pages go to the Confluence trash (recoverable), sample work items are deleted. Each item is
 * re-indexed afterwards so its decisions and conflicts leave the ledger. Runs as the clicking user.
 */
export async function removeSample() {
  const items = await sampleItems();
  const result = { removed: 0, alreadyGone: 0, failed: [] };
  const remaining = [];
  for (const it of items) {
    try {
      let existed = true;
      if (it.type === 'page') {
        const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${it.id}`, { method: 'DELETE' });
        if (res.status === 404) existed = false; else if (!res.ok) throw new Error(`delete page ${it.id}: ${res.status}`);
      } else {
        existed = await deleteIssue(it.id);
      }
      if (existed) result.removed += 1; else result.alreadyGone += 1;
      await indexContainer({ product: it.type === 'page' ? 'confluence' : 'jira', id: it.id, force: true }).catch(() => null);
    } catch (e) {
      result.failed.push(`${it.title || it.id}: ${String(e?.message || e).slice(0, 120)}`);
      remaining.push(it);
    }
  }
  await kvs.set(TRACK_KEY, remaining);
  return result;
}

/** The ordered steps. Decisions are created and indexed first so the later content has something to contradict. */
export function seedSteps() {
  return [
    ...DECISION_PAGES.map((p, i) => ({ kind: 'page', page: p, label: p.title, i })),
    ...REPEATING_PAGES.map((p, i) => ({ kind: 'page', page: p, label: p.title, i })),
    ...CONFLICTING_PAGES.map((p, i) => ({ kind: 'page', page: p, label: p.title, i })),
    ...(JIRA_ENABLED
      ? CONFLICTING_ISSUES.map((issue, i) => ({ kind: 'issue', issue, label: issue.summary, i }))
      : [{ kind: 'page', page: CONFLICTING_PAGE_FOR_ISSUES, label: CONFLICTING_PAGE_FOR_ISSUES.title, i: 0 }]),
  ];
}

/** Resolve the space (and Jira project) once; the UI passes the result back with every step. */
export async function seedPrepare({ spaceKey, projectKey } = {}) {
  const space = await pickSpace(spaceKey);
  const ctx = { spaceId: space.id, spaceKey: space.key };
  if (JIRA_ENABLED) {
    try { ctx.project = await prepareSampleProject(projectKey); } catch (e) { ctx.jiraError = String(e.message || e); }
  }
  return { ctx, total: seedSteps().length };
}

/** Run one step: create the content as the user (unless it already exists), index it, report conflicts found. */
export async function seedStep(index, ctx) {
  const step = seedSteps()[index];
  if (!step) return { done: true };
  if (step.kind === 'issue') {
    if (!ctx.project) return { label: step.label, skipped: ctx.jiraError || 'No Jira project available', findings: 0 };
    const existing = await findIssueBySummary(ctx.project.projectKey, step.issue.summary);
    if (existing) return { label: `${existing}: ${step.label}`, findings: 0, existed: true };
    let key;
    // A project that asks for extra fields refuses the ticket: skip it, so the rest of the sample still loads.
    try { key = await createSampleIssue(ctx.project, step.issue, adf.doc(adf.p(step.issue.description))); } catch (e) {
      return { label: step.label, skipped: String(e?.message || e).slice(0, 200), findings: 0 };
    }
    await track({ type: 'issue', id: key, title: step.issue.summary });
    const r = await indexContainer({ product: 'jira', id: key, force: true, live: true });
    return { label: `${key}: ${step.label}`, findings: r.findings || 0 };
  }
  // Loading the samples twice must not double the content (and with it every conflict), so existing pages are kept.
  if (await findPage(ctx.spaceId, step.page.title)) return { label: step.label, findings: 0, existed: true };
  const id = await createPage(ctx.spaceId, step.page);
  await track({ type: 'page', id, title: step.page.title });
  const r = await indexContainer({ product: 'confluence', id, force: true });
  return { label: step.label, findings: r.findings || 0 };
}
