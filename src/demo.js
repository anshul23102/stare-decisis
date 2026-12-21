// One-click demo content so a judge (or a new customer) sees Precedent working on a fresh site.
// Creates, AS THE CLICKING USER, a small set of realistic Confluence decision pages and Jira work
// items that contradict them, then indexes them in order (decisions first, conflicts second).

import api, { route } from '@forge/api';
import { adf } from './engine/adf.js';
import { indexContainer } from './ingest/pipeline.js';
import { JIRA_ENABLED } from './config.js';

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
    title: 'Engineering release policy (2026)',
    body: adf.doc(
      adf.h(2, 'Decisions'),
      adf.decisions(
        'No production deploys on Fridays.',
        'Release trains run on a fortnightly cadence.',
        'CI runs on GitHub Actions; Jenkins is retired.',
      ),
      adf.p('Agreed in the engineering leads sync. Exceptions need an incident commander.'),
    ),
  },
  {
    title: 'Identity and SSO standard',
    body: adf.doc(
      adf.h(2, 'Outcome'),
      adf.decisions('The company standardizes on Okta for single sign-on; Azure AD was ruled out.'),
      adf.p('Security reviewed both vendors. Okta won on SCIM support and existing contracts.'),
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

// Content written later by other teams that quietly contradicts the decisions above.
const CONFLICTING_PAGES = [
  {
    title: 'Invoicing v2: technical design',
    body: adf.doc(
      adf.h(2, 'Storage'),
      adf.p('For the billing service we will use MongoDB to store invoices, because the document model fits line items.'),
      adf.h(2, 'Rollout'),
      adf.p('Going forward we will deploy on Fridays after 4pm to avoid weekday traffic.'),
    ),
  },
];

// Confluence-only edition: the same three conflicts, written as a Confluence page.
const CONFLICTING_PAGE_FOR_ISSUES = {
  title: 'Partner portal launch plan',
  body: adf.doc(
    adf.h(2, 'Identity'),
    adf.p('We decided to roll out Azure AD for single sign-on in the partner portal so partners can use their own tenants.'),
    adf.h(2, 'Commercial'),
    adf.p('Sales leadership approved this: Enterprise trials will be extended to 30 days starting next month.'),
    adf.h(2, 'Delivery'),
    adf.p('The team agreed to keep Jenkins as the CI system for the monorepo because of existing plugins.'),
  ),
};

const CONFLICTING_ISSUES = [
  {
    summary: 'Set up Azure AD SSO for the partner portal',
    description: 'We decided to roll out Azure AD for single sign-on in the partner portal so partners can use their own tenants.',
  },
  {
    summary: 'Extend Enterprise trial length',
    description: 'Sales leadership approved this: Enterprise trials will be extended to 30 days starting next month.',
  },
  {
    summary: 'Move release pipeline back to Jenkins',
    description: 'The team agreed to keep Jenkins as the CI system for the monorepo because of existing plugins.',
  },
];

async function ok(res, what) {
  if (!res.ok) throw new Error(`${what}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function pickSpace(spaceKey) {
  const res = spaceKey
    ? await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}&limit=1`)
    : await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?type=global&status=current&limit=1`);
  const data = await ok(res, 'find space');
  const space = data.results?.[0];
  if (!space) throw new Error('No Confluence space found. Create a space first or pass its key.');
  return space;
}

async function pickProject(projectKey) {
  if (projectKey) return { key: projectKey };
  const data = await ok(await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=1&orderBy=-lastIssueUpdatedTime`), 'find project');
  if (!data.values?.[0]) throw new Error('No Jira project found.');
  return data.values[0];
}

async function issueTypeFor(projectKey) {
  const data = await ok(await api.asUser().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`), 'issue types');
  const types = data.issueTypes || data.values || [];
  return (types.find((t) => !t.subtask && /task/i.test(t.name)) || types.find((t) => !t.subtask))?.id;
}

async function createPage(spaceId, page) {
  const data = await ok(await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ spaceId, status: 'current', title: page.title, body: { representation: 'atlas_doc_format', value: JSON.stringify(page.body) } }),
  }), `create page ${page.title}`);
  return String(data.id);
}

async function createIssue(projectKey, issueTypeId, issue) {
  const data = await ok(await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ fields: { project: { key: projectKey }, issuetype: { id: issueTypeId }, summary: issue.summary, description: adf.doc(adf.p(issue.description)) } }),
  }), `create issue ${issue.summary}`);
  return data.key;
}

export async function seedDemoContent({ spaceKey, projectKey } = {}) {
  const space = await pickSpace(spaceKey);
  const created = { pages: [], issues: [], findings: 0 };
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');

  for (const p of DECISION_PAGES) {
    const id = await createPage(space.id, { ...p, title: `${p.title} (${stamp})` });
    await indexContainer({ product: 'confluence', id, force: true });
    created.pages.push(id);
  }
  for (const p of CONFLICTING_PAGES) {
    const id = await createPage(space.id, { ...p, title: `${p.title} (${stamp})` });
    const r = await indexContainer({ product: 'confluence', id, force: true });
    created.pages.push(id);
    created.findings += r.findings || 0;
  }

  if (!JIRA_ENABLED) {
    const id = await createPage(space.id, { ...CONFLICTING_PAGE_FOR_ISSUES, title: `${CONFLICTING_PAGE_FOR_ISSUES.title} (${stamp})` });
    const r = await indexContainer({ product: 'confluence', id, force: true });
    created.pages.push(id);
    created.findings += r.findings || 0;
  } else try {
    const project = await pickProject(projectKey);
    const typeId = await issueTypeFor(project.key);
    for (const i of CONFLICTING_ISSUES) {
      const key = await createIssue(project.key, typeId, i);
      const r = await indexContainer({ product: 'jira', id: key, force: true });
      created.issues.push(key);
      created.findings += r.findings || 0;
    }
  } catch (e) {
    created.jiraError = String(e.message || e);
  }
  created.space = space.key;
  return created;
}
