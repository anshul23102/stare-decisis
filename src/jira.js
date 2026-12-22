// Every Jira API call in the app lives in this file.
//
// Stare Decisis ships in two editions from one codebase:
//   - Confluence + Jira (this file), and
//   - Confluence only, for the Marketplace listing, where tools/build-confluence-edition.py swaps this
//     file for tools/editions/confluence/jira.js (same exports, no Jira calls) and removes the Jira modules
//     from the manifest. Forge lints API calls statically, so the calls cannot just be switched off at runtime.

import api, { route } from '@forge/api';
import { utcSql } from './time.js';

export const JIRA_ENABLED = true;
/** Project types where customers can read comments. */
const CUSTOMER_FACING = new Set(['service_desk', 'customer_service']);
export const GATE_PROPERTY = 'stare-decisis-status';

async function json(res, what) {
  if (res.status === 404) return null;
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`${what} failed: ${res.status} ${body.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

let jiraSite = null;
/**
 * Public site URL for Jira links. Issues fetched asApp carry an api.atlassian.com "self" URL,
 * which people cannot open, so ask Jira for its own base URL once per invocation.
 */
async function jiraBaseUrl() {
  if (jiraSite !== null) return jiraSite;
  try {
    const res = await api.asApp().requestJira(route`/rest/api/3/serverInfo`);
    jiraSite = res.ok ? ((await res.json()).baseUrl || '').replace(/\/$/, '') : '';
  } catch {
    jiraSite = '';
  }
  return jiraSite;
}


/**
 * A Jira issue: description plus every comment, each kept as a separate ADF document so a decision
 * made in comment #14 is attributed to that comment's author and date.
 */
export async function fetchJiraIssue(issueIdOrKey) {
  const issue = await json(
    await api.asApp().requestJira(
      route`/rest/api/3/issue/${issueIdOrKey}?fields=summary,description,project,reporter,created,updated,status`,
    ),
    `Jira issue ${issueIdOrKey}`,
  );
  if (!issue) return null;

  // Comments are paginated; walk all pages (50 per page) so long threads are fully indexed.
  const comments = [];
  let startAt = 0;
  for (let guard = 0; guard < 40; guard++) {
    const page = await json(
      await api.asApp().requestJira(
        route`/rest/api/3/issue/${issue.key}/comment?startAt=${startAt}&maxResults=50&orderBy=created`,
      ),
      `Jira comments ${issue.key}`,
    );
    if (!page) break;
    comments.push(...(page.comments || []));
    startAt += page.maxResults || 50;
    if (startAt >= (page.total ?? 0) || !(page.comments || []).length) break;
  }

  const base = await jiraBaseUrl();
  return {
    product: 'jira',
    containerId: String(issue.id),
    containerKey: `jira:issue:${issue.key}`,
    issueKey: issue.key,
    title: `${issue.key}: ${issue.fields?.summary || ''}`,
    url: base ? `${base}/browse/${issue.key}` : '',
    scopeKey: issue.fields?.project?.key ? `project:${issue.fields.project.key}` : null,
    ownerAccountId: issue.fields?.reporter?.accountId || null,
    decidedAt: utcSql(issue.fields?.updated) || null,
    versionNumber: null,
    createdMs: Date.parse(issue.fields?.created) || 0,
    // Never comment where a customer reads along (service desks), or on work that is finished.
    quiet: CUSTOMER_FACING.has(issue.fields?.project?.projectTypeKey) || issue.fields?.status?.statusCategory?.key === 'done',
    summary: issue.fields?.summary || '',
    description: issue.fields?.description || null,
    comments: comments.map((c) => ({
      id: String(c.id),
      authorAccountId: c.author?.accountId || null,
      created: utcSql(c.created),
      body: c.body,
    })),
  };
}

/** List recently updated Jira issues for backfill (enhanced JQL search with nextPageToken). */
export async function listJiraIssues(nextPageToken = null, maxResults = 50) {
  const body = { jql: 'updated >= -180d ORDER BY updated DESC', fields: ['summary'], maxResults };
  if (nextPageToken) body.nextPageToken = nextPageToken;
  const data = await json(
    await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    }),
    'search issues',
  );
  return { keys: (data?.issues || []).map((i) => i.key), next: data?.nextPageToken || null };
}

/** Issue keys, from the given ones, that the CURRENT USER can browse (checked as that user, in batches of 50). */
export async function visibleIssues(keys) {
  const visible = new Set();
  for (let i = 0; i < keys.length; i += 50) {
    const chunk = keys.slice(i, i + 50);
    const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jql: `key in (${chunk.map((k) => `"${k.replace(/"/g, '')}"`).join(',')})`, fields: ['summary'], maxResults: 50 }),
    });
    if (!res.ok) continue;
    const data = await res.json();
    for (const it of data.issues || []) visible.add(it.key);
  }
  return visible;
}

/** Keep the issue property the workflow validator reads in sync with the open-conflict count. */
export async function setGateProperty(issueKey, open) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/properties/${GATE_PROPERTY}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ open, updated: new Date().toISOString() }),
  });
  if (!res.ok && res.status !== 404) console.warn('gate property update failed', issueKey, res.status);
}

// ---- the one comment the app writes by itself (see ingest/notice.js)
/** Create the comment, or replace its text when an id is given. Returns the comment id, or null when Jira refused. */
export async function writeAppComment(issueKey, body, commentId = null) {
  const options = { method: commentId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ body }) };
  const res = commentId
    ? await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment/${commentId}?notifyUsers=false`, options)
    : await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, options);
  if (!res.ok) { console.warn('comment not written', issueKey, res.status); return null; }
  return String((await res.json()).id);
}

// ---- "Suggest a fix" (read and written as the clicking user, so Jira enforces their edit permission)
export async function readIssueForEdit(issueKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description`);
  if (!res.ok) return { ok: false, status: res.status };
  const { fields } = await res.json();
  return { ok: true, summary: fields?.summary || '', description: fields?.description || null };
}

/** Update fields of a work item; returns the HTTP status. */
export async function writeIssueFields(issueKey, fields) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ fields }),
  });
  return res.status;
}

// ---- sample content (created as the clicking user)
async function ok(res, what) {
  if (!res.ok) throw new Error(`${what}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

/**
 * Where sample tickets belong: a sales or other business project, else a software project. A service desk is the last choice, because
 * customers read along there (and the app never comments there). Within a kind, the most recently used project comes first.
 */
export function pickSampleProject(projects) {
  const rank = (p) => (p.projectTypeKey === 'business' ? (/\bsales\b/i.test(p.name) ? 0 : 1) : CUSTOMER_FACING.has(p.projectTypeKey) ? 4 : p.projectTypeKey === 'software' ? 2 : 3);
  return [...projects].sort((a, b) => rank(a) - rank(b))[0] || null;
}

/** Resolve the project and a work type for sample issues. */
export async function prepareSampleProject(projectKey) {
  const project = projectKey
    ? { key: projectKey }
    : pickSampleProject((await ok(await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=50&action=create&orderBy=-lastIssueUpdatedTime`), 'find project')).values || []);
  if (!project) throw new Error('No Jira project found.');
  const types = await ok(await api.asUser().requestJira(route`/rest/api/3/issue/createmeta/${project.key}/issuetypes`), 'issue types');
  const list = types.issueTypes || types.values || [];
  const type = list.find((t) => !t.subtask && /task/i.test(t.name)) || list.find((t) => !t.subtask);
  return { projectKey: project.key, issueTypeId: type?.id };
}

/** Key of an existing issue with exactly this summary in the project, or null (keeps the sample loader repeatable). */
export async function findIssueBySummary(projectKey, summary) {
  const phrase = String(summary).replace(/[\\"]/g, ' ');
  const jql = `project = "${projectKey}" AND summary ~ "\\"${phrase}\\""`;
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql?jql=${jql}&fields=summary&maxResults=20`);
  if (!res.ok) return null;
  const data = await res.json();
  return (data.issues || []).find((i) => i.fields?.summary === summary)?.key || null;
}

export async function createSampleIssue({ projectKey, issueTypeId }, issue, descriptionAdf) {
  const data = await ok(await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ fields: { project: { key: projectKey }, issuetype: { id: issueTypeId }, summary: issue.summary, description: descriptionAdf } }),
  }), `create issue ${issue.summary}`);
  return data.key;
}

/** Delete a work item the sample loader created. Returns false when it was already gone. */
export async function deleteIssue(key) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?deleteSubtasks=true`, { method: 'DELETE' });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`delete issue ${key}: ${res.status}`);
  return true;
}
