// Fetch content from Confluence and Jira as ADF, plus the metadata the ledger needs.
// Runs as the app (asApp) because indexing happens in background consumers with no user present.
// What users SEE is always re-filtered as the user in the resolvers (see src/index.js).

import api, { route } from '@forge/api';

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

/** A Confluence page (or blog post) with its body in ADF. */
export async function fetchConfluencePage(pageId) {
  const page = await json(
    await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`),
    `Confluence page ${pageId}`,
  );
  if (!page) return null;
  // v2 responses carry the site base URL in _links.base (e.g. https://site.atlassian.net/wiki).
  const base = (page._links?.base || '').replace(/\/wiki\/?$/, '');
  return {
    product: 'confluence',
    containerId: String(page.id),
    containerKey: `confluence:page:${page.id}`,
    title: page.title,
    url: page._links?.webui ? `${base}/wiki${page._links.webui}` : '',
    scopeKey: page.spaceId ? `space:${page.spaceId}` : null,
    ownerAccountId: page.ownerId || page.authorId || null,
    decidedAt: (page.version?.createdAt || page.createdAt || '').slice(0, 19).replace('T', ' ') || null,
    versionNumber: page.version?.number ?? null,
    status: page.status,
    body: page.body?.atlas_doc_format?.value || '{"type":"doc","content":[]}',
  };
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
    decidedAt: (issue.fields?.updated || '').slice(0, 19).replace('T', ' ') || null,
    versionNumber: null,
    summary: issue.fields?.summary || '',
    description: issue.fields?.description || null,
    comments: comments.map((c) => ({
      id: String(c.id),
      authorAccountId: c.author?.accountId || null,
      created: (c.created || '').slice(0, 19).replace('T', ' '),
      body: c.body,
    })),
  };
}

/** List page ids in a space or site for backfill (cursor pagination, 50 at a time). */
export async function listConfluencePages(cursor = null, limit = 50) {
  const res = cursor
    ? await api.asApp().requestConfluence(route`/wiki/api/v2/pages?limit=${limit}&cursor=${cursor}&status=current`)
    : await api.asApp().requestConfluence(route`/wiki/api/v2/pages?limit=${limit}&status=current`);
  const data = await json(res, 'list pages');
  const next = data?._links?.next ? new URLSearchParams(data._links.next.split('?')[1]).get('cursor') : null;
  return { ids: (data?.results || []).map((p) => String(p.id)), next };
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
