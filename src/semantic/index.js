// Semantic search over decisions and statements, built on the bundled sentence-embedding model.
//
// Everything here is optional. Each function returns null (or an empty result) when the model is not available, and
// callers fall back to the keyword engine, so a problem with the model can never stop indexing or checking.
//
// What is embedded is the statement with product names masked (see mask.js), so vectors describe the topic.
// Vectors are stored once per distinct statement text (keyed by its hash), so repeated sentences cost nothing.

import { kvs } from '@forge/kvs';
import { sha, backfillDecisionHashes, missingVectorHashes, putVectors, vectorsByHashes, activeDecisionVectors, decisionsMissingVectors, statementVectorPage } from '../db/repo.js';
import { embedTexts } from './embedder.js';
import { maskOptions } from './mask.js';
import { decode, encode, nearest, cosine } from './vectors.js';
import { SEMANTIC_MIN_SIM } from '../engine/conflict.js';

/** Bump when the masking or the model changes: every stored vector of an older version is rebuilt on demand. */
export const VEC_VERSION = 'm1';
const CACHE_KEY = 'dvec:version';
const CACHE_TTL_MS = 60 * 1000;

/**
 * Make sure each text has a stored vector and return them.
 * @param {string[]} texts statements
 * @param {{budgetMs?:number}} [opts]
 * @returns {Promise<Map<string, Int8Array>|null>} text -> vector; null when the model is unavailable
 */
export async function ensureVectors(texts, { budgetMs = 12000 } = {}) {
  const unique = [...new Set(texts.map((t) => String(t).trim()).filter(Boolean))];
  if (!unique.length) return new Map();
  const hashOf = new Map(unique.map((t) => [t, sha(t)]));
  const missing = await missingVectorHashes([...hashOf.values()], VEC_VERSION);
  if (missing.length) {
    const todo = unique.filter((t) => missing.includes(hashOf.get(t)));
    const vecs = await embedTexts(todo.map(maskOptions), { budgetMs });
    if (!vecs) return null;
    const rows = [];
    todo.forEach((t, i) => { if (vecs[i]) rows.push({ hash: hashOf.get(t), vec: encode(vecs[i]) }); });
    if (rows.length) await putVectors(rows, VEC_VERSION);
  }
  const stored = await vectorsByHashes([...hashOf.values()], VEC_VERSION);
  const out = new Map();
  for (const [t, h] of hashOf) if (stored.has(h)) out.set(t, decode(stored.get(h)));
  return out;
}

// ---- the decision corpus, kept in memory between invocations of a warm function
let cache = { stamp: null, at: 0, items: [] };

/** Call after decisions are added, retracted or superseded so every warm function reloads its copy. */
export async function invalidateDecisionVectors() {
  await kvs.set(CACHE_KEY, { stamp: Date.now() }).catch(() => {});
  cache = { stamp: null, at: 0, items: [] };
}

async function decisionCorpus() {
  const now = Date.now();
  if (cache.items.length && now - cache.at < CACHE_TTL_MS) return cache.items;
  const stamp = (await kvs.get(CACHE_KEY).catch(() => null))?.stamp || 0;
  if (cache.items.length && cache.stamp === stamp) { cache.at = now; return cache.items; }
  const rows = await activeDecisionVectors(VEC_VERSION);
  cache = { stamp, at: now, items: rows.map((r) => ({ id: r.id, vec: decode(r.vec) })) };
  return cache.items;
}

/**
 * For each statement, the earlier decisions closest in meaning.
 * @returns {Promise<Map<string, Map<string, number>>|null>} statement -> (decisionId -> similarity)
 */
export async function semanticCandidates(statements, { k = 5, minSim = SEMANTIC_MIN_SIM } = {}) {
  const vecs = await ensureVectors(statements);
  if (!vecs) return null;
  const corpus = await decisionCorpus();
  const out = new Map();
  for (const s of new Set(statements)) {
    const q = vecs.get(String(s).trim());
    if (!q || !corpus.length) continue;
    const hits = nearest(q, corpus, { k, minSim });
    if (hits.length) out.set(s, new Map(hits.map((h) => [h.id, h.sim])));
  }
  return out;
}

/** Free-text search by meaning: "where do we keep invoices?" finds the billing database decision. */
export async function semanticSearch(query, { k = 8, minSim = 0.38 } = {}) {
  const vecs = await ensureVectors([query], { budgetMs: 8000 });
  const q = vecs?.get(String(query).trim());
  if (!q) return null;
  return nearest(q, await decisionCorpus(), { k, minSim });
}

/**
 * Stored statements elsewhere that are close in meaning to a new decision (reverse check). Scans vectors page by
 * page up to a cap: new decisions are rare events, so a bounded scan is cheap enough and needs no extra index.
 * @returns {Promise<{statement: object, sim: number}[]>}
 */
export async function similarStatements(decisionText, { excludeContainerKey = '', k = 25, pages = 12 } = {}) {
  const vecs = await ensureVectors([decisionText]);
  const q = vecs?.get(String(decisionText).trim());
  if (!q) return [];
  const best = [];
  let after = '';
  for (let p = 0; p < pages; p++) {
    const page = await statementVectorPage(VEC_VERSION, after, excludeContainerKey, 500);
    if (!page.length) break;
    for (const row of page) {
      const sim = cosine(q, decode(row.vec));
      if (sim >= SEMANTIC_MIN_SIM) best.push({ statement: row.statement, sim: Math.round(sim * 1000) / 1000 });
    }
    after = page[page.length - 1].id;
    if (page.length < 500) break;
  }
  return best.sort((a, b) => b.sim - a.sim).slice(0, k);
}

/** Embed decisions that have no vector yet (run from the hourly job; safe to call any time). */
export async function backfillDecisionVectors({ limit = 100, budgetMs = 20000 } = {}) {
  await backfillDecisionHashes(200);
  const rows = await decisionsMissingVectors(VEC_VERSION, limit);
  if (!rows.length) return { embedded: 0, remaining: 0 };
  const vecs = await ensureVectors(rows.map((r) => r.statement), { budgetMs });
  if (!vecs) return { embedded: 0, remaining: rows.length, unavailable: true };
  const done = rows.filter((r) => vecs.has(String(r.statement).trim())).length;
  if (done) await invalidateDecisionVectors();
  return { embedded: done, remaining: rows.length - done };
}
