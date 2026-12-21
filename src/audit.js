// Tamper-evident audit trail.
//
// Every audit entry carries `row_hash = SHA-256(prev_hash | id | actor | kind | action | target | detail | ts_ms)`,
// where `prev_hash` is the hash of the previous entry about the same target (a decision, a finding or a
// setting). Editing, deleting or re-ordering history after the fact breaks the hashes of everything after it.
//
// Chains are per target rather than global so two consumers writing at the same moment cannot fork one
// global chain. Verification therefore checks two things:
//   1. each entry's hash matches its own content, and
//   2. its prev_hash is empty (first entry) or equals the hash of an EARLIER entry for the same target.
// Pure functions only: the database access lives in db/repo.js.

import { createHash } from 'node:crypto';

export const GENESIS = '';

export function chainHash(prevHash, row) {
  const parts = [prevHash || GENESIS, row.id, row.actor_account_id || '', row.actor_kind || '', row.action,
    row.target_id || '', row.detail || '', String(row.ts_ms)];
  return createHash('sha256').update(parts.join('\u241f')).digest('hex');
}

/**
 * @param {object[]} rows audit rows for ANY targets, each with prev_hash, row_hash, ts_ms, id, target_id, ...
 * @param {{truncated?: boolean}} opts truncated: rows are only the most recent window, so the OLDEST entry of
 *   each target may legitimately point at an entry outside it; its link is not checked (its content hash still is)
 * @returns {{verified:number, broken:{id:string, reason:string}[], unchained:number}}
 */
export function verifyRows(rows, { truncated = false } = {}) {
  const byTarget = new Map();
  let unchained = 0;
  for (const r of rows) {
    if (!r.row_hash) { unchained++; continue; } // written before hashing existed
    const key = r.target_id || '';
    if (!byTarget.has(key)) byTarget.set(key, []);
    byTarget.get(key).push(r);
  }
  let verified = 0;
  const broken = [];
  for (const list of byTarget.values()) {
    list.sort((a, b) => Number(a.ts_ms) - Number(b.ts_ms) || a.id.localeCompare(b.id));
    const seen = new Set();
    for (const [index, r] of list.entries()) {
      const hashOk = chainHash(r.prev_hash, r) === r.row_hash;
      const linkOk = !r.prev_hash || seen.has(r.prev_hash) || (truncated && index === 0);
      if (hashOk && linkOk) verified++;
      else broken.push({ id: r.id, reason: hashOk ? 'broken link to earlier entry' : 'content does not match its hash' });
      seen.add(r.row_hash);
    }
  }
  return { verified, broken, unchained };
}

/** True when a single row's own hash matches its content (used to badge history entries). */
export function rowIntact(row) {
  return !!row.row_hash && chainHash(row.prev_hash, row) === row.row_hash;
}
