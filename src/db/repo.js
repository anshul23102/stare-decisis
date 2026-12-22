// Data access for the Decision Ledger. Every query is a prepared statement (no string-built SQL
// with user values), one statement per call as Forge SQL requires.

import { isCheckable } from '../ingest/select.js';
import { sql } from '@forge/sql';
import { createHash, randomUUID } from 'node:crypto';
import { LedgerIndex } from '../engine/conflict.js';
import { extractFacets } from '../engine/facets.js';
import { chainHash, verifyRows, rowIntact } from '../audit.js';

export const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
export const nowSql = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const newId = (prefix) => `${prefix}-${randomUUID()}`;

const j = (v, fallback = []) => {
  if (v == null) return fallback;
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return fallback; }
};

/** Convert a SQL row into the decision shape the engine and UI use. */
export function rowToDecision(r) {
  return {
    id: r.id,
    statement: r.statement,
    polarity: Number(r.polarity),
    chosen: j(r.chosen),
    rejected: j(r.rejected),
    subjectTerms: j(r.subject_terms),
    quantities: j(r.quantities),
    facets: j(r.facets, {}),
    statementHash: r.statement_hash,
    confidence: Number(r.confidence),
    source: r.source,
    status: r.status,
    product: r.product,
    containerId: r.container_id,
    containerKey: r.container_key,
    containerTitle: r.container_title,
    containerUrl: r.container_url,
    scopeKey: r.scope_key,
    localId: r.local_id,
    heading: r.heading,
    ownerAccountId: r.owner_account_id,
    decidedAt: r.decided_at,
    supersededBy: r.superseded_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ------------------------------------------------------------------ audit
export async function audit({ actorAccountId = null, actorKind = 'system', action, targetId = null, detail = {} }) {
  const row = {
    id: newId('aud'), actor_account_id: actorAccountId, actor_kind: actorKind, action, target_id: targetId,
    detail: JSON.stringify(detail).slice(0, 60000), ts_ms: Date.now(),
  };
  // Chain to the previous entry about the same target (see audit.js for why chains are per target).
  let prev = '';
  if (targetId) {
    const last = await sql
      .prepare(`SELECT row_hash FROM audit_log WHERE target_id = ? AND row_hash IS NOT NULL ORDER BY ts_ms DESC, id DESC LIMIT 1`)
      .bindParams(targetId).execute();
    prev = last.rows[0]?.row_hash || '';
  }
  const rowHash = chainHash(prev, row);
  await sql
    .prepare(`INSERT INTO audit_log (id, actor_account_id, actor_kind, action, target_id, detail, created_at, ts_ms, prev_hash, row_hash)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bindParams(row.id, row.actor_account_id, row.actor_kind, row.action, row.target_id, row.detail, nowSql(), row.ts_ms, prev, rowHash)
    .execute();
}

export async function auditFor(targetId, limit = 20) {
  const res = await sql
    .prepare(`SELECT * FROM audit_log WHERE target_id = ? ORDER BY COALESCE(ts_ms, 0) DESC, created_at DESC LIMIT ${Number(limit) | 0}`)
    .bindParams(targetId)
    .execute();
  return res.rows.map((r) => ({ ...r, detail: j(r.detail, {}), intact: rowIntact(r) }));
}

/** Verify the most recent audit entries (bounded so it stays fast on large sites). */
export async function verifyAuditTrail(limit = 2000) {
  const res = await sql
    .prepare(`SELECT id, actor_account_id, actor_kind, action, target_id, detail, ts_ms, prev_hash, row_hash FROM audit_log
              ORDER BY COALESCE(ts_ms, 0) DESC LIMIT ${Math.min(Number(limit) | 0, 5000)}`)
    .execute();
  const out = verifyRows(res.rows, { truncated: res.rows.length >= Math.min(Number(limit) | 0, 5000) });
  return { ...out, checked: res.rows.length };
}

// ------------------------------------------------------------------ term index
function indexTerms(d) {
  // Subject terms weight 1; option terms weight 3 so "postgres" outranks "service".
  const weights = new Map();
  for (const t of LedgerIndex.docTerms(d)) weights.set(t.slice(0, 64), 1);
  for (const o of [...(d.chosen || []), ...(d.rejected || [])]) for (const t of o.split(' ')) weights.set(t.slice(0, 64), 3);
  return weights;
}

async function writeTerms(decisionId, d) {
  // One multi-row insert per ~200 terms instead of one statement per term (the SQL budget counts statements).
  const rows = [...indexTerms(d)].map(([term, weight]) => [term, decisionId, weight]);
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    await sql
      .prepare(`INSERT INTO decision_terms (term, decision_id, weight) VALUES ${chunk.map(() => '(?, ?, ?)').join(', ')}
                ON DUPLICATE KEY UPDATE weight = VALUES(weight)`)
      .bindParams(...chunk.flat())
      .execute();
  }
}

async function deleteTerms(decisionId) {
  await sql.prepare(`DELETE FROM decision_terms WHERE decision_id = ?`).bindParams(decisionId).execute();
}

// ------------------------------------------------------------------ decisions
export async function decisionsForContainer(containerKey) {
  const res = await sql.prepare(`SELECT * FROM decisions WHERE container_key = ?`).bindParams(containerKey).execute();
  return res.rows.map(rowToDecision);
}

/**
 * Reconcile the decisions currently present in a page/issue with the ledger.
 * - unchanged statements keep their id (and therefore their findings and history)
 * - new statements are inserted as ACTIVE
 * - statements removed from the source are marked RETRACTED (never hard-deleted: audit trail)
 * @returns {{inserted:number, retracted:number, kept:number, decisions:object[]}}
 */
export async function reconcileContainerDecisions(meta, extracted) {
  const existing = await decisionsForContainer(meta.containerKey);
  const byHash = new Map(existing.map((d) => [sha(d.statement), d]));
  const seen = new Set();
  const result = { inserted: 0, retracted: 0, kept: 0, hashed: 0, decisions: [], insertedIds: [] };
  const ts = nowSql();

  for (const d of extracted) {
    const h = sha(d.statement);
    seen.add(h);
    const prev = byHash.get(h);
    if (prev) {
      result.kept++;
      // Keep source title and link current (pages get renamed; links can be corrected).
      if (prev.containerTitle !== meta.title || prev.containerUrl !== meta.url) {
        await sql.prepare(`UPDATE decisions SET container_title = ?, container_url = ?, updated_at = ? WHERE id = ?`)
          .bindParams((meta.title || '').slice(0, 500), (meta.url || '').slice(0, 1000), ts, prev.id).execute();
        prev.containerTitle = meta.title; prev.containerUrl = meta.url;
      }
      // Decisions stored before statement hashes existed get theirs now (semantic search joins on it).
      if (!prev.statementHash) {
        await sql.prepare(`UPDATE decisions SET statement_hash = ? WHERE id = ?`).bindParams(h, prev.id).execute();
        prev.statementHash = h;
        result.hashed++;
      }
      // A statement that reappears after being retracted becomes active again.
      if (prev.status === 'RETRACTED') {
        await sql.prepare(`UPDATE decisions SET status = 'ACTIVE', updated_at = ? WHERE id = ?`).bindParams(ts, prev.id).execute();
        await writeTerms(prev.id, prev);
        prev.status = 'ACTIVE';
      }
      result.decisions.push(prev);
      continue;
    }
    const id = newId('dec');
    await sql
      .prepare(`INSERT INTO decisions (id, statement, polarity, chosen, rejected, subject_terms, quantities, confidence, source,
                status, product, container_id, container_key, container_title, container_url, scope_key, local_id, heading,
                owner_account_id, decided_at, facets, statement_hash, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bindParams(
        id, d.statement.slice(0, 4000), d.polarity, JSON.stringify(d.chosen || []).slice(0, 500),
        JSON.stringify(d.rejected || []).slice(0, 500), JSON.stringify((d.subjectTerms || []).slice(0, 24)).slice(0, 1000),
        JSON.stringify(d.quantities || []).slice(0, 500), d.confidence ?? 0.7, d.source,
        meta.product, meta.containerId, meta.containerKey, (meta.title || '').slice(0, 500), (meta.url || '').slice(0, 1000),
        meta.scopeKey || null, d.localId || null, (d.evidence?.heading || '').slice(0, 500),
        d.ownerAccountId || meta.ownerAccountId || null, d.decidedAt || meta.decidedAt || ts, JSON.stringify(d.facets || {}).slice(0, 2000), h, ts, ts,
      )
      .execute();
    await writeTerms(id, d);
    await audit({ action: 'DECISION_RECORDED', targetId: id, detail: { source: d.source, container: meta.containerKey } });
    result.inserted++;
    result.insertedIds.push(id);
    result.decisions.push({ ...d, id, status: 'ACTIVE', containerKey: meta.containerKey, containerTitle: meta.title, containerUrl: meta.url, product: meta.product });
  }

  for (const [h, d] of byHash) {
    if (seen.has(h) || d.status !== 'ACTIVE') continue;
    await sql.prepare(`UPDATE decisions SET status = 'RETRACTED', updated_at = ? WHERE id = ?`).bindParams(ts, d.id).execute();
    await deleteTerms(d.id);
    await audit({ action: 'DECISION_RETRACTED', targetId: d.id, detail: { reason: 'removed from source', container: meta.containerKey } });
    result.retracted++;
  }
  return result;
}

/**
 * Candidate retrieval in SQL: decisions sharing the most weighted terms with the query,
 * excluding the container being checked. The engine then re-ranks these with BM25 and judges each pair.
 */
export async function candidateDecisions(queryTerms, { excludeContainerKey = '', limit = 200 } = {}) {
  const termsList = [...new Set(queryTerms.map((t) => String(t).slice(0, 64)))].slice(0, 60);
  if (!termsList.length) return [];
  const placeholders = termsList.map(() => '?').join(', ');
  const res = await sql
    .prepare(`SELECT d.* FROM decisions d
              JOIN (SELECT decision_id, SUM(weight) AS s FROM decision_terms
                    WHERE term IN (${placeholders}) GROUP BY decision_id ORDER BY s DESC LIMIT ${Number(limit) | 0}) c
                ON c.decision_id = d.id
              WHERE d.status = 'ACTIVE' AND d.container_key <> ?`)
    .bindParams(...termsList, excludeContainerKey)
    .execute();
  return res.rows.map(rowToDecision);
}

export async function getDecision(id) {
  const res = await sql.prepare(`SELECT * FROM decisions WHERE id = ?`).bindParams(id).execute();
  return res.rows[0] ? rowToDecision(res.rows[0]) : null;
}

export async function listDecisions({ status = 'ACTIVE', product = null, scopeKey = null, query = '', limit = 50, offset = 0 } = {}) {
  // Fetch one extra row so the caller can tell whether another page exists without a COUNT(*) on a large table.
  const where = [];
  const params = [];
  if (status && status !== 'ALL') { where.push('status = ?'); params.push(status); }
  if (product) { where.push('product = ?'); params.push(product); }
  if (scopeKey) { where.push('scope_key = ?'); params.push(scopeKey); }
  if (query) { where.push('(statement LIKE ? OR container_title LIKE ?)'); params.push(`%${query}%`, `%${query}%`); }
  const res = await sql
    .prepare(`SELECT * FROM decisions ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
              ORDER BY updated_at DESC LIMIT ${Math.min(Number(limit) | 0, 200) + 1} OFFSET ${Number(offset) | 0}`)
    .bindParams(...params)
    .execute();
  const rows = res.rows.map(rowToDecision);
  const cap = Math.min(Number(limit) | 0, 200);
  rows.more = rows.length > cap;
  return Object.assign(rows.slice(0, cap), { more: rows.more });
}

export async function setDecisionStatus(id, status, { supersededBy = null, actorAccountId = null, actorKind = 'user', note = '' } = {}) {
  const before = await getDecision(id);
  if (!before) throw new Error(`Decision ${id} not found`);
  await sql
    .prepare(`UPDATE decisions SET status = ?, superseded_by = ?, updated_at = ? WHERE id = ?`)
    .bindParams(status, supersededBy, nowSql(), id)
    .execute();
  if (status !== 'ACTIVE') await deleteTerms(id); else await writeTerms(id, before);
  // Findings against a decision that is no longer active are resolved.
  if (status !== 'ACTIVE') {
    await sql
      .prepare(`UPDATE findings SET state = 'RESOLVED', resolved_by = ?, updated_at = ? WHERE decision_id = ? AND state <> 'RESOLVED'`)
      .bindParams(actorAccountId, nowSql(), id)
      .execute();
  }
  await audit({ actorAccountId, actorKind, action: `DECISION_${status}`, targetId: id,
    detail: { from: before.status, to: status, supersededBy, note } });
  return getDecision(id);
}

/** Record a decision by hand (from Rovo or the UI), not tied to a page. */
export async function recordManualDecision(d, { actorAccountId, actorKind = 'user', product = 'manual', containerKey, title, url }) {
  const meta = { product, containerId: containerKey, containerKey, title, url, ownerAccountId: actorAccountId };
  const existing = await decisionsForContainer(containerKey);
  const r = await reconcileContainerDecisions(meta, [...existing.filter((x) => x.status === 'ACTIVE'), d]);
  const inserted = r.decisions.find((x) => x.statement === d.statement);
  await audit({ actorAccountId, actorKind, action: 'DECISION_RECORDED_MANUALLY', targetId: inserted?.id, detail: { statement: d.statement } });
  return inserted;
}

// ------------------------------------------------------------------ findings
/** Replace the OPEN findings for a container with the latest check (acknowledged ones are kept). */
/** Does this page or issue have any open finding stored (from its own check or from a reverse check of a new decision)? */
export async function hasOpenFindings(containerKey) {
  const res = await sql.prepare(`SELECT 1 AS x FROM findings WHERE container_key = ? AND state = 'OPEN' LIMIT 1`).bindParams(containerKey).execute();
  return res.rows.length > 0;
}

export async function replaceContainerFindings(meta, findings) {
  const ts = nowSql();
  const keep = new Set();
  for (const f of findings) {
    const h = sha(`${f.newStatement}`);
    keep.add(`${f.decisionId}|${h}`);
    await sql
      .prepare(`INSERT INTO findings (id, decision_id, product, container_key, container_title, container_url, statement,
                statement_hash, relation, score, reason, state, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)
                ON DUPLICATE KEY UPDATE relation = VALUES(relation), score = VALUES(score), reason = VALUES(reason),
                  container_title = VALUES(container_title), updated_at = VALUES(updated_at),
                  state = IF(state = 'RESOLVED', 'OPEN', state)`)
      .bindParams(newId('fnd'), f.decisionId, meta.product, meta.containerKey, (meta.title || '').slice(0, 500),
        (meta.url || '').slice(0, 1000), f.newStatement.slice(0, 4000), h, f.relation, f.score, (f.reason || '').slice(0, 500), ts, ts)
      .execute();
  }
  // Anything previously open for this container that no longer appears was fixed by editing the content.
  const open = await sql
    .prepare(`SELECT id, decision_id, statement_hash FROM findings WHERE container_key = ? AND state = 'OPEN'`)
    .bindParams(meta.containerKey)
    .execute();
  for (const r of open.rows) {
    if (keep.has(`${r.decision_id}|${r.statement_hash}`)) continue;
    await sql.prepare(`UPDATE findings SET state = 'RESOLVED', updated_at = ? WHERE id = ?`).bindParams(ts, r.id).execute();
  }
}

export async function findingsForContainer(containerKey, { includeResolved = false } = {}) {
  const res = await sql
    .prepare(`SELECT f.*, d.statement AS decision_statement, d.container_title AS decision_title, d.container_url AS decision_url,
                     d.container_key AS decision_container_key, d.owner_account_id AS decision_owner,
                     d.decided_at AS decision_decided_at, d.status AS decision_status, ${CAME_FIRST} AS came_first, ${FORMAL_SIDE} AS formal_side
              FROM findings f JOIN decisions d ON d.id = f.decision_id
              WHERE f.container_key = ? AND ${NOT_IN_DISPUTE} AND f.state <> 'DISMISSED' ${includeResolved ? '' : "AND f.state <> 'RESOLVED'"}
              ORDER BY f.score DESC LIMIT 50`)
    .bindParams(containerKey)
    .execute();
  return res.rows;
}

// The same disagreement is often found from both sides: page A's statement conflicts with the decision recorded on
// page B, and page B's statement conflicts with the decision recorded on page A. Those two findings are mirrors.
// Lists and counts show the one that measures the newer content against the EARLIER decision, and judging one judges both.
// decided_at is set once, when a decision is first recorded, so later edits to a page do not change which came first.
// Sentences are also checked clause by clause ("CI runs on GitHub Actions; Jenkins is retired" gives three statements), so the
// recorded decision behind a statement is the one that CONTAINS it, not only the one that equals it.
/** 1 when the content of this finding comes from a decision recorded BEFORE the one it is measured against: the other side is the newcomer. */
const CAME_FIRST = `EXISTS (
  SELECT 1 FROM decisions o WHERE o.container_key = f.container_key AND INSTR(o.statement, f.statement) > 0 AND o.decided_at < d.decided_at)`;

/** 1 when the content is a formal Confluence decision item and the other side was only detected in running text. */
const FORMAL_SIDE = `(d.source <> 'native' AND EXISTS (
  SELECT 1 FROM decisions o WHERE o.container_key = f.container_key AND INSTR(o.statement, f.statement) > 0 AND o.source = 'native'))`;

/** 1 when the content's side is itself a recorded decision: two decisions that disagree need an answer more than one stray sentence. */
const BOTH_DECIDED = `EXISTS (
  SELECT 1 FROM decisions o WHERE o.container_key = f.container_key AND o.status = 'ACTIVE' AND INSTR(o.statement, f.statement) > 0)`;

/**
 * A decision that itself contradicts an earlier one, and has not been settled, binds nobody yet. Without this, one ticket saying "trials
 * will be 30 days" would raise a warning on every page that correctly repeats the 14-day rule, and block their work items. The page of
 * the earlier decision still sees the challenge.
 */
const NOT_IN_DISPUTE = `NOT EXISTS (
  SELECT 1 FROM findings c JOIN decisions cd ON cd.id = c.decision_id
  WHERE c.container_key = d.container_key AND INSTR(d.statement, c.statement) > 0 AND c.state IN ('OPEN', 'ACKNOWLEDGED')
    AND cd.status = 'ACTIVE' AND cd.decided_at < d.decided_at AND cd.container_key <> f.container_key)`;

const NOT_MIRRORED_DUPLICATE = `NOT EXISTS (
  SELECT 1 FROM findings m JOIN decisions md ON md.id = m.decision_id
  WHERE m.state = f.state AND (md.decided_at < d.decided_at OR (md.decided_at = d.decided_at AND m.id < f.id))
    AND m.container_key = d.container_key AND m.statement = d.statement
    AND md.container_key = f.container_key AND INSTR(md.statement, f.statement) > 0)
  AND NOT EXISTS (
  SELECT 1 FROM findings w WHERE w.state = f.state AND w.decision_id = f.decision_id AND w.container_key = f.container_key
    AND w.statement <> f.statement AND INSTR(w.statement, f.statement) > 0)
  AND ${NOT_IN_DISPUTE}`;

/**
 * Site-wide conflicts inbox: open findings, two decisions that disagree first, then strongest first, one row per distinct disagreement.
 * Returns one extra row beyond `limit` so callers know whether another page exists.
 */
export async function listOpenFindings({ limit = 25, offset = 0, state = 'OPEN' } = {}) {
  const res = await sql
    .prepare(`SELECT f.*, d.statement AS decision_statement, d.container_title AS decision_title, d.container_url AS decision_url,
                     d.container_key AS decision_container_key, d.owner_account_id AS decision_owner, d.decided_at AS decision_decided_at, d.status AS decision_status, ${CAME_FIRST} AS came_first, ${FORMAL_SIDE} AS formal_side, ${BOTH_DECIDED} AS both_decided
              FROM findings f JOIN decisions d ON d.id = f.decision_id
              WHERE f.state = ? AND d.status = 'ACTIVE' AND ${NOT_MIRRORED_DUPLICATE}
              ORDER BY both_decided DESC, f.score DESC, f.updated_at DESC LIMIT ${(Number(limit) | 0) + 1} OFFSET ${Number(offset) | 0}`)
    .bindParams(state)
    .execute();
  return { rows: res.rows.slice(0, limit), more: res.rows.length > limit };
}

/** Reviewed warnings (judged real or false alarm), newest first, one per disagreement: the site's own training data. */
export async function labelledFindings(limit = 2000) {
  const res = await sql
    .prepare(`SELECT f.id, f.relation, f.score, f.reason, f.statement, f.state, f.container_key,
                     d.container_key AS decision_container_key, d.decided_at AS decision_decided_at
              FROM findings f JOIN decisions d ON d.id = f.decision_id
              WHERE f.state IN ('ACKNOWLEDGED', 'DISMISSED') AND ${NOT_MIRRORED_DUPLICATE}
              ORDER BY f.updated_at DESC LIMIT ${Number(limit) | 0}`)
    .execute();
  return res.rows.map((x) => ({
    id: x.id,
    real: x.state === 'ACKNOWLEDGED',
    finding: { relation: x.relation, score: Number(x.score), reason: x.reason, statement: x.statement, containerKey: x.container_key,
      decision: { containerKey: x.decision_container_key, decidedAt: x.decision_decided_at } },
  }));
}

/** Which of these decisions does something else currently contradict? */
export async function disputedDecisions(ids) {
  if (!ids.length) return new Set();
  const res = await sql
    .prepare(`SELECT DISTINCT decision_id FROM findings WHERE state = 'OPEN' AND decision_id IN (${ids.map(() => '?').join(', ')})`)
    .bindParams(...ids)
    .execute();
  return new Set(res.rows.map((r) => r.decision_id));
}

/** Number of distinct open disagreements (mirrored findings count once). */
export async function countDistinctOpenFindings() {
  const res = await sql
    .prepare(`SELECT COUNT(*) AS n FROM findings f JOIN decisions d ON d.id = f.decision_id
              WHERE f.state = 'OPEN' AND d.status = 'ACTIVE' AND ${NOT_MIRRORED_DUPLICATE}`)
    .execute();
  return Number(res.rows[0]?.n || 0);
}

/** Findings per state, counting a mirrored pair once (for the quality statistics on the Health tab). */
export async function countFindingsByStateDistinct() {
  const res = await sql
    .prepare(`SELECT f.state AS state, COUNT(*) AS n FROM findings f JOIN decisions d ON d.id = f.decision_id
              WHERE ${NOT_MIRRORED_DUPLICATE} GROUP BY f.state`)
    .execute();
  return Object.fromEntries(res.rows.map((x) => [x.state, Number(x.n)]));
}

/** Ids of the open findings that mirror this one (the same disagreement seen from the other page). */
export async function mirrorFindingIds(findingId, state = 'OPEN') {
  const res = await sql
    .prepare(`SELECT DISTINCT m.id FROM findings f
              JOIN decisions d ON d.id = f.decision_id
              JOIN findings m ON m.id <> f.id AND m.state = ?
              JOIN decisions md ON md.id = m.decision_id
              WHERE f.id = ? AND (
                (m.container_key = d.container_key AND INSTR(d.statement, m.statement) > 0
                  AND md.container_key = f.container_key AND (INSTR(md.statement, f.statement) > 0 OR INSTR(f.statement, md.statement) > 0))
                OR (m.decision_id = f.decision_id AND m.container_key = f.container_key
                  AND (INSTR(m.statement, f.statement) > 0 OR INSTR(f.statement, m.statement) > 0)))`)
    .bindParams(state, findingId)
    .execute();
  return res.rows.map((x) => x.id);
}

export async function findingsForDecision(decisionId) {
  const res = await sql
    .prepare(`SELECT * FROM findings WHERE decision_id = ? AND state NOT IN ('RESOLVED', 'DISMISSED') ORDER BY score DESC LIMIT 50`)
    .bindParams(decisionId)
    .execute();
  return res.rows;
}

export async function setFindingState(id, state, { actorAccountId, actorKind = 'user', note = '' } = {}) {
  await sql
    .prepare(`UPDATE findings SET state = ?, resolved_by = ?, updated_at = ? WHERE id = ?`)
    .bindParams(state, state === 'OPEN' ? null : actorAccountId, nowSql(), id)
    .execute();
  await audit({ actorAccountId, actorKind, action: `FINDING_${state}`, targetId: id, detail: { note } });
}

export async function getFinding(id) {
  const res = await sql.prepare(`SELECT f.*, ${CAME_FIRST} AS came_first, ${FORMAL_SIDE} AS formal_side FROM findings f LEFT JOIN decisions d ON d.id = f.decision_id WHERE f.id = ?`).bindParams(id).execute();
  return res.rows[0] || null;
}

// ------------------------------------------------------------------ sources + stats
export async function getSource(containerKey) {
  const res = await sql.prepare(`SELECT * FROM indexed_sources WHERE container_key = ?`).bindParams(containerKey).execute();
  return res.rows[0] || null;
}

export async function putSource(containerKey, { contentHash, versionNumber = null, decisionCount = 0, findingCount = 0 }) {
  await sql
    .prepare(`INSERT INTO indexed_sources (container_key, content_hash, version_number, decision_count, finding_count, indexed_at, state, last_error)
              VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', NULL)
              ON DUPLICATE KEY UPDATE content_hash = VALUES(content_hash), version_number = VALUES(version_number),
                decision_count = VALUES(decision_count), finding_count = VALUES(finding_count), indexed_at = VALUES(indexed_at),
                state = 'ACTIVE', last_error = NULL`)
    .bindParams(containerKey, contentHash, versionNumber, decisionCount, findingCount, nowSql())
    .execute();
}

/** Sentences brought in line by the app and still so: what was changed, less what was undone. Read from the audit trail. */
export async function countCorrected() {
  const res = await sql.executeRaw(`SELECT action, detail FROM audit_log
    WHERE action IN ('DECISION_CHANGED_EVERYWHERE', 'DECISION_CHANGE_UNDONE', 'FIX_APPLIED', 'FIX_UNDONE') ORDER BY created_at DESC LIMIT 5000`);
  let n = 0;
  for (const r of res.rows) {
    const many = Number((typeof r.detail === 'string' ? JSON.parse(r.detail || '{}') : r.detail || {}).corrected) || 0;
    n += { DECISION_CHANGED_EVERYWHERE: many, DECISION_CHANGE_UNDONE: -many, FIX_APPLIED: 1, FIX_UNDONE: -1 }[r.action];
  }
  return Math.max(0, n);
}

export async function stats() {
  const [d, f, s, corrected] = await Promise.all([
    sql.executeRaw(`SELECT status, COUNT(*) AS n FROM decisions GROUP BY status`),
    sql.executeRaw(`SELECT state, COUNT(*) AS n FROM findings GROUP BY state`),
    sql.executeRaw(`SELECT COUNT(*) AS n FROM indexed_sources WHERE state = 'ACTIVE'`),
    countCorrected().catch(() => 0),
  ]);
  const toMap = (rows, k) => Object.fromEntries(rows.map((r) => [r[k], Number(r.n)]));
  return { decisions: toMap(d.rows, 'status'), findings: toMap(f.rows, 'state'), sources: Number(s.rows[0]?.n || 0), corrected,
    openDistinct: await countDistinctOpenFindings() };
}

// ------------------------------------------------------------------ statements (two-way checking)
const STATEMENT_BATCH = 40;

export { isCheckable };

function statementTerms(s) {
  const weights = new Map();
  for (const t of (s.subjectTerms || []).slice(0, 10)) weights.set(String(t).slice(0, 64), 1);
  for (const o of [...(s.chosen || []), ...(s.rejected || [])]) for (const t of o.split(' ')) weights.set(t.slice(0, 64), 3);
  return weights;
}

/**
 * Replace the stored checkable statements of a page/issue. Multi-row inserts in batches keep this to a
 * handful of SQL calls per page even for long documents.
 */
export async function replaceContainerStatements(meta, statements) {
  await sql.prepare(`DELETE FROM statement_terms WHERE statement_id IN (SELECT id FROM statements WHERE container_key = ?)`)
    .bindParams(meta.containerKey).execute();
  await sql.prepare(`DELETE FROM statements WHERE container_key = ?`).bindParams(meta.containerKey).execute();
  const rows = [];
  const seen = new Set();
  for (const s of statements) {
    const h = sha(s.statement);
    if (seen.has(h)) continue;
    seen.add(h);
    rows.push({ id: newId('stm'), s, h });
  }
  const ts = nowSql();
  for (let i = 0; i < rows.length; i += STATEMENT_BATCH) {
    const chunk = rows.slice(i, i + STATEMENT_BATCH);
    const params = [];
    for (const { id, s, h } of chunk) {
      const payload = JSON.stringify({
        statement: s.statement, polarity: s.polarity, chosen: s.chosen, rejected: s.rejected,
        subjectTerms: (s.subjectTerms || []).slice(0, 20), quantities: s.quantities, confidence: s.confidence, source: s.source, toReader: s.toReader,
      });
      params.push(id, meta.containerKey, meta.product, (meta.title || '').slice(0, 500), (meta.url || '').slice(0, 1000),
        meta.scopeKey || null, s.statement.slice(0, 4000), h, payload.slice(0, 60000), ts);
    }
    await sql.prepare(`INSERT INTO statements (id, container_key, product, container_title, container_url, scope_key, statement,
      statement_hash, payload, created_at) VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`)
      .bindParams(...params).execute();
    const termRows = [];
    for (const { id, s } of chunk) for (const [term, w] of statementTerms(s)) termRows.push([term, id, w]);
    for (let j = 0; j < termRows.length; j += 200) {
      const tchunk = termRows.slice(j, j + 200);
      await sql.prepare(`INSERT INTO statement_terms (term, statement_id, weight) VALUES ${tchunk.map(() => '(?, ?, ?)').join(', ')}
        ON DUPLICATE KEY UPDATE weight = VALUES(weight)`).bindParams(...tchunk.flat()).execute();
    }
  }
  return rows.length;
}

/** Stored statements sharing the most weighted terms with a decision, outside the decision's own container. */
export async function candidateStatements(queryTerms, { excludeContainerKey = '', limit = 200 } = {}) {
  const termsList = [...new Set(queryTerms.map((t) => String(t).slice(0, 64)))].slice(0, 60);
  if (!termsList.length) return [];
  const res = await sql
    .prepare(`SELECT s.* FROM statements s
              JOIN (SELECT statement_id, SUM(weight) AS w FROM statement_terms
                    WHERE term IN (${termsList.map(() => '?').join(', ')}) GROUP BY statement_id
                    ORDER BY w DESC LIMIT ${Number(limit) | 0}) c ON c.statement_id = s.id
              WHERE s.container_key <> ?`)
    .bindParams(...termsList, excludeContainerKey)
    .execute();
  // Scope, exceptions and expiry are not in the stored payload. Without them the checks that clear a false alarm cannot run.
  return res.rows.map((r) => ({ r, s: j(r.payload, {}) })).map(({ r, s }) => ({ ...s, facets: extractFacets(r.statement), unprompted: !isCheckable(s), containerKey: r.container_key, product: r.product,
    containerTitle: r.container_title, containerUrl: r.container_url, scopeKey: r.scope_key }));
}

export async function deleteContainerStatements(containerKey) {
  await sql.prepare(`DELETE FROM statement_terms WHERE statement_id IN (SELECT id FROM statements WHERE container_key = ?)`)
    .bindParams(containerKey).execute();
  await sql.prepare(`DELETE FROM statements WHERE container_key = ?`).bindParams(containerKey).execute();
}

/** Add or refresh findings without resolving other findings of the same container (used by reverse checks). */
export async function upsertFindings(findings) {
  const ts = nowSql();
  for (const f of findings) {
    await sql
      .prepare(`INSERT INTO findings (id, decision_id, product, container_key, container_title, container_url, statement,
                statement_hash, relation, score, reason, state, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)
                ON DUPLICATE KEY UPDATE relation = VALUES(relation), score = VALUES(score), reason = VALUES(reason),
                  updated_at = VALUES(updated_at), state = IF(state = 'RESOLVED', 'OPEN', state)`)
      .bindParams(newId('fnd'), f.decisionId, f.product, f.containerKey, (f.containerTitle || '').slice(0, 500),
        (f.containerUrl || '').slice(0, 1000), f.newStatement.slice(0, 4000), sha(f.newStatement), f.relation, f.score,
        (f.reason || '').slice(0, 500), ts, ts)
      .execute();
  }
}

/** Conflicts that hold a work item back. The second reader's opinions (POSSIBLE) are shown to people but never block anything. */
export async function openFindingCount(containerKey) {
  const res = await sql.prepare(`SELECT COUNT(*) AS n FROM findings f JOIN decisions d ON d.id = f.decision_id
      WHERE f.container_key = ? AND f.state = 'OPEN' AND f.relation <> 'POSSIBLE' AND ${NOT_IN_DISPUTE}`)
    .bindParams(containerKey).execute();
  return Number(res.rows[0]?.n || 0);
}

/** Containers whose open findings point at a decision (to refresh Jira gate status after a supersede). */
export async function containersWithFindingsFor(decisionId) {
  const res = await sql.prepare(`SELECT DISTINCT container_key FROM findings WHERE decision_id = ?`).bindParams(decisionId).execute();
  return res.rows.map((r) => r.container_key);
}

// ------------------------------------------------------------------ content lifecycle
/** Page trashed/archived/deleted or issue deleted: retract its decisions, drop its statements, resolve its findings. */
export async function retractContainer(containerKey, reason) {
  const ts = nowSql();
  const decisions = await decisionsForContainer(containerKey);
  for (const d of decisions.filter((x) => x.status === 'ACTIVE')) {
    await sql.prepare(`UPDATE decisions SET status = 'RETRACTED', updated_at = ? WHERE id = ?`).bindParams(ts, d.id).execute();
    await deleteTerms(d.id);
    await sql.prepare(`UPDATE findings SET state = 'RESOLVED', updated_at = ? WHERE decision_id = ? AND state <> 'RESOLVED'`)
      .bindParams(ts, d.id).execute();
    await audit({ action: 'DECISION_RETRACTED', targetId: d.id, detail: { reason, container: containerKey } });
  }
  await sql.prepare(`UPDATE findings SET state = 'RESOLVED', updated_at = ? WHERE container_key = ? AND state <> 'RESOLVED'`)
    .bindParams(ts, containerKey).execute();
  await deleteContainerStatements(containerKey);
  await sql.prepare(`UPDATE indexed_sources SET state = ?, indexed_at = ? WHERE container_key = ?`)
    .bindParams(reason.toUpperCase().slice(0, 16), ts, containerKey).execute();
  return decisions.length;
}

export async function recordSourceError(containerKey, message) {
  await sql.prepare(`INSERT INTO indexed_sources (container_key, content_hash, decision_count, finding_count, indexed_at, state, last_error)
      VALUES (?, '', 0, 0, ?, 'ERROR', ?) ON DUPLICATE KEY UPDATE state = 'ERROR', last_error = VALUES(last_error), indexed_at = VALUES(indexed_at)`)
    .bindParams(containerKey, nowSql(), String(message).slice(0, 500)).execute();
}

/**
 * Housekeeping run hourly. Keeps tables from growing without bound on long-lived sites:
 *   - resolved findings older than 90 days (not dismissed ones, see below)
 *   - statements and index terms of sources that are no longer current
 * Audit entries are never pruned: they are the tamper-evident history.
 */
export async function prune() {
  const cutoff = new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 19).replace('T', ' ');
  // DISMISSED rows are kept: they are the suppression that stops a judged false alarm from coming back.
  const old = await sql.prepare(`DELETE FROM findings WHERE state = 'RESOLVED' AND updated_at < ?`).bindParams(cutoff).execute();
  const orphanTerms = await sql.executeRaw(`DELETE FROM statement_terms WHERE statement_id NOT IN (SELECT id FROM statements)`);
  const orphanDecisionTerms = await sql.executeRaw(
    `DELETE FROM decision_terms WHERE decision_id NOT IN (SELECT id FROM decisions WHERE status = 'ACTIVE')`);
  return { findings: old.rows.affectedRows || 0, statementTerms: orphanTerms.rows.affectedRows || 0,
    decisionTerms: orphanDecisionTerms.rows.affectedRows || 0 };
}

/** Container keys of pages or issues whose last indexing attempt failed, oldest failure first. */
export async function failedSources(limit = 50) {
  const res = await sql
    .prepare(`SELECT container_key FROM indexed_sources WHERE state = 'ERROR' ORDER BY indexed_at ASC LIMIT ${Number(limit) | 0}`)
    .execute();
  return res.rows.map((x) => x.container_key);
}

/** Active decisions nobody has touched for a long time: candidates for a review. Oldest first. */
export async function staleDecisions(days = 365, limit = 10) {
  const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
  const res = await sql
    .prepare(`SELECT * FROM decisions WHERE status = 'ACTIVE' AND updated_at < ? ORDER BY updated_at ASC LIMIT ${Math.min(Number(limit) | 0, 50)}`)
    .bindParams(cutoff)
    .execute();
  return res.rows.map(rowToDecision);
}

export async function health() {
  const [bySource, errors, statements, lastAudit] = await Promise.all([
    sql.executeRaw(`SELECT state, COUNT(*) AS n FROM indexed_sources GROUP BY state`),
    sql.executeRaw(`SELECT container_key, last_error, indexed_at FROM indexed_sources WHERE state = 'ERROR' ORDER BY indexed_at DESC LIMIT 10`),
    sql.executeRaw(`SELECT COUNT(*) AS n FROM statements`),
    sql.executeRaw(`SELECT action, created_at FROM audit_log WHERE action IN ('RESCAN_STARTED', 'DEMO_SEEDED') ORDER BY created_at DESC LIMIT 1`),
  ]);
  const fs = await countFindingsByStateDistinct();
  const reviewed = (fs.ACKNOWLEDGED || 0) + (fs.DISMISSED || 0);
  return {
    sources: Object.fromEntries(bySource.rows.map((r) => [r.state || 'ACTIVE', Number(r.n)])),
    errors: errors.rows,
    statements: Number(statements.rows[0]?.n || 0),
    lastRescan: lastAudit.rows[0] || null,
    // Feedback signal: of conflicts a person has judged, the share they said were NOT conflicts.
    review: { open: fs.OPEN || 0, acknowledged: fs.ACKNOWLEDGED || 0, dismissed: fs.DISMISSED || 0,
      dismissedShare: reviewed ? Math.round(((fs.DISMISSED || 0) / reviewed) * 100) : null },
    audit: await verifyAuditTrail(),
  };
}


// ------------------------------------------------------------------ vectors (semantic search)
/** Hashes (of the given list) that have no vector of this version yet. */
export async function missingVectorHashes(hashes, ver) {
  if (!hashes.length) return [];
  const have = new Set();
  for (let i = 0; i < hashes.length; i += 200) {
    const chunk = hashes.slice(i, i + 200);
    const res = await sql.prepare(`SELECT text_hash FROM vectors WHERE ver = ? AND text_hash IN (${chunk.map(() => '?').join(', ')})`)
      .bindParams(ver, ...chunk).execute();
    for (const x of res.rows) have.add(x.text_hash);
  }
  return hashes.filter((h) => !have.has(h));
}

export async function putVectors(rows, ver) {
  const ts = nowSql();
  for (let i = 0; i < rows.length; i += 50) {
    const chunk = rows.slice(i, i + 50);
    await sql
      .prepare(`INSERT INTO vectors (text_hash, ver, vec, created_at) VALUES ${chunk.map(() => '(?, ?, ?, ?)').join(', ')}
                ON DUPLICATE KEY UPDATE ver = VALUES(ver), vec = VALUES(vec)`)
      .bindParams(...chunk.flatMap((r) => [r.hash, ver, r.vec, ts]))
      .execute();
  }
}

/** Stored vectors for these hashes (base64), as a Map. */
export async function vectorsByHashes(hashes, ver) {
  const out = new Map();
  for (let i = 0; i < hashes.length; i += 200) {
    const chunk = hashes.slice(i, i + 200);
    const res = await sql.prepare(`SELECT text_hash, vec FROM vectors WHERE ver = ? AND text_hash IN (${chunk.map(() => '?').join(', ')})`)
      .bindParams(ver, ...chunk).execute();
    for (const x of res.rows) out.set(x.text_hash, x.vec);
  }
  return out;
}

/** Every active decision that has a vector: the corpus semantic search compares against. */
export async function activeDecisionVectors(ver, limit = 6000) {
  const res = await sql
    .prepare(`SELECT d.id, v.vec FROM decisions d JOIN vectors v ON v.text_hash = d.statement_hash AND v.ver = ?
              WHERE d.status = 'ACTIVE' LIMIT ${Number(limit) | 0}`)
    .bindParams(ver).execute();
  return res.rows.map((x) => ({ id: x.id, vec: x.vec }));
}

export async function decisionsByIds(ids) {
  if (!ids.length) return [];
  const res = await sql.prepare(`SELECT * FROM decisions WHERE status = 'ACTIVE' AND id IN (${ids.map(() => '?').join(', ')})`)
    .bindParams(...ids).execute();
  return res.rows.map(rowToDecision);
}

/** Active decisions that have no vector yet (inserted before the model was available, or before this feature). */
export async function decisionsMissingVectors(ver, limit = 100) {
  const res = await sql
    .prepare(`SELECT d.id, d.statement, d.statement_hash FROM decisions d
              LEFT JOIN vectors v ON v.text_hash = d.statement_hash AND v.ver = ?
              WHERE d.status = 'ACTIVE' AND v.text_hash IS NULL LIMIT ${Number(limit) | 0}`)
    .bindParams(ver).execute();
  return res.rows;
}

/** A page of stored statements with their vectors, for the reverse check. Keyset pagination on id. */
export async function statementVectorPage(ver, afterId = '', excludeContainerKey = '', limit = 500) {
  const res = await sql
    .prepare(`SELECT s.id, s.container_key, s.product, s.container_title, s.container_url, s.scope_key, s.payload, v.vec
              FROM statements s JOIN vectors v ON v.text_hash = s.statement_hash AND v.ver = ?
              WHERE s.id > ? AND s.container_key <> ? ORDER BY s.id LIMIT ${Number(limit) | 0}`)
    .bindParams(ver, afterId, excludeContainerKey).execute();
  // Scope, exceptions and expiry are worked out again, exactly as in candidateStatements.
  return res.rows.map((r) => ({ r, s: j(r.payload, {}) })).map(({ r, s }) => ({ id: r.id, vec: r.vec,
    statement: { ...s, facets: extractFacets(s.statement || ''), unprompted: !isCheckable(s), containerKey: r.container_key, product: r.product, containerTitle: r.container_title, containerUrl: r.container_url, scopeKey: r.scope_key } }));
}

/** Decisions stored before statement hashes existed get theirs (Forge SQL does not allow SHA2 in queries, so it is done here). */
export async function backfillDecisionHashes(limit = 200) {
  const res = await sql.prepare(`SELECT id, statement FROM decisions WHERE statement_hash IS NULL LIMIT ${Number(limit) | 0}`).execute();
  for (const r of res.rows) {
    await sql.prepare(`UPDATE decisions SET statement_hash = ? WHERE id = ?`).bindParams(sha(r.statement), r.id).execute();
  }
  return res.rows.length;
}
