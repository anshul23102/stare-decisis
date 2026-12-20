// Permission-aware reads.
//
// Indexing runs as the app, so the ledger contains decisions from every page and issue the app can
// see. Before anything is shown to a person (UI or Rovo/MCP), we keep only decisions whose source the
// CURRENT USER can open, checked as that user with batched product API calls:
//   Confluence: GET /wiki/api/v2/pages?id=a,b,c  (returns only pages the user can view)
//   Jira:       POST /rest/api/3/search/jql with key in (...)  (returns only issues the user can browse)
// Results are cached per user for 5 minutes in KVS to keep the UI fast.

import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { sha } from './db/repo.js';

const TTL = { value: 5, unit: 'MINUTES' };

async function visiblePages(ids) {
  const visible = new Set();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages?id=${chunk.join(',')}&limit=50`);
    if (!res.ok) continue;
    const data = await res.json();
    for (const p of data.results || []) visible.add(String(p.id));
  }
  return visible;
}

async function visibleIssues(keys) {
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

/**
 * Filter any list of objects that carry a container key (decisions, findings) down to what the user can see.
 * @param {string} accountId current user
 * @param {object[]} items
 * @param {(item)=>string} keyOf returns e.g. "confluence:page:123" | "jira:issue:ABC-1" | "manual:..."
 */
export async function filterVisible(accountId, items, keyOf = (x) => x.containerKey || x.container_key) {
  if (!items.length) return items;
  const keys = [...new Set(items.map(keyOf).filter(Boolean))];
  const cacheKey = `vis:${accountId}:${sha(keys.sort().join('|')).slice(0, 32)}`;
  let allowed = await kvs.get(cacheKey).catch(() => undefined);
  if (!allowed) {
    const pageIds = keys.filter((k) => k.startsWith('confluence:page:')).map((k) => k.split(':')[2]);
    const issueKeys = keys.filter((k) => k.startsWith('jira:issue:')).map((k) => k.split(':')[2]);
    const [pages, issues] = await Promise.all([
      pageIds.length ? visiblePages(pageIds).catch(() => new Set()) : new Set(),
      issueKeys.length ? visibleIssues(issueKeys).catch(() => new Set()) : new Set(),
    ]);
    allowed = keys.filter((k) => {
      if (k.startsWith('confluence:page:')) return pages.has(k.split(':')[2]);
      if (k.startsWith('jira:issue:')) return issues.has(k.split(':')[2]);
      return true; // manual decisions recorded in the app are visible to all app users
    });
    await kvs.set(cacheKey, allowed, { ttl: TTL }).catch(() => {});
  }
  const ok = new Set(allowed);
  return items.filter((x) => ok.has(keyOf(x)));
}
