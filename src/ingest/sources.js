// Fetch Confluence content as ADF, plus the metadata the ledger needs. Jira lives in jira.js.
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

/**
 * Footer and inline comments of a page as ADF, newest data first-class: decisions are often made in
 * comment threads. Missing scope or a permission error degrades to "no comments" instead of failing the page.
 */
async function fetchConfluenceComments(pageId, cap = 200) {
  const out = [];
  for (const kind of ['footer-comments', 'inline-comments']) {
    let cursor = null;
    for (let guard = 0; guard < 6 && out.length < cap; guard++) {
      const res = cursor
        ? await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/${kind}?body-format=atlas_doc_format&limit=100&cursor=${cursor}`)
        : await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/${kind}?body-format=atlas_doc_format&limit=100`);
      if (!res.ok) break;
      const data = await res.json();
      for (const c of data.results || []) {
        if (c.status && c.status !== 'current') continue;
        const value = c.body?.atlas_doc_format?.value;
        if (!value) continue;
        out.push({ id: `${kind[0]}${c.id}`, authorAccountId: c.version?.authorId || null,
          created: (c.version?.createdAt || '').slice(0, 19).replace('T', ' '), body: value });
      }
      cursor = data._links?.next ? new URLSearchParams(data._links.next.split('?')[1]).get('cursor') : null;
      if (!cursor) break;
    }
  }
  return out;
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
    comments: await fetchConfluenceComments(page.id),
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
