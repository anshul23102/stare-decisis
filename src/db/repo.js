// Data access for the Decision Ledger. Every query is a prepared statement (no string-built SQL
// with user values), one statement per call as Forge SQL requires.

import { sql } from '@forge/sql';
import { createHash, randomUUID } from 'node:crypto';
import { LedgerIndex } from '../engine/conflict.js';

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
  await sql
    .prepare(`INSERT INTO audit_log (id, actor_account_id, actor_kind, action, target_id, detail, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bindParams(newId('aud'), actorAccountId, actorKind, action, targetId, JSON.stringify(detail).slice(0, 60000), nowSql())
    .execute();
}

export async function auditFor(targetId, limit = 20) {
  const res = await sql
    .prepare(`SELECT * FROM audit_log WHERE target_id = ? ORDER BY created_at DESC LIMIT ${Number(limit) | 0}`)
    .bindParams(targetId)
    .execute();
  return res.rows.map((r) => ({ ...r, detail: j(r.detail, {}) }));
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
  for (const [term, weight] of indexTerms(d)) {
    await sql
      .prepare(`INSERT INTO decision_terms (term, decision_id, weight) VALUES (?, ?, ?)
                ON DUPLICATE KEY UPDATE weight = VALUES(weight)`)
      .bindParams(term, decisionId, weight)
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
  const result = { inserted: 0, retracted: 0, kept: 0, decisions: [], insertedIds: [] };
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
                owner_account_id, decided_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bindParams(
        id, d.statement.slice(0, 4000), d.polarity, JSON.stringify(d.chosen || []).slice(0, 500),
        JSON.stringify(d.rejected || []).slice(0, 500), JSON.stringify((d.subjectTerms || []).slice(0, 24)).slice(0, 1000),
        JSON.stringify(d.quantities || []).slice(0, 500), d.confidence ?? 0.7, d.source,
        meta.product, meta.containerId, meta.containerKey, (meta.title || '').slice(0, 500), (meta.url || '').slice(0, 1000),
        meta.scopeKey || null, d.localId || null, (d.evidence?.heading || '').slice(0, 500),
        d.ownerAccountId || meta.ownerAccountId || null, d.decidedAt || meta.decidedAt || ts, ts, ts,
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
  const where = [];
  const params = [];
  if (status && status !== 'ALL') { where.push('status = ?'); params.push(status); }
  if (product) { where.push('product = ?'); params.push(product); }
  if (scopeKey) { where.push('scope_key = ?'); params.push(scopeKey); }
  if (query) { where.push('(statement LIKE ? OR container_title LIKE ?)'); params.push(`%${query}%`, `%${query}%`); }
  const res = await sql
    .prepare(`SELECT * FROM decisions ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
              ORDER BY updated_at DESC LIMIT ${Math.min(Number(limit) | 0, 200)} OFFSET ${Number(offset) | 0}`)
    .bindParams(...params)
    .execute();
  return res.rows.map(rowToDecision);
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
                     d.owner_account_id AS decision_owner, d.decided_at AS decision_decided_at, d.status AS decision_status
              FROM findings f JOIN decisions d ON d.id = f.decision_id
              WHERE f.container_key = ? ${includeResolved ? '' : "AND f.state <> 'RESOLVED'"}
              ORDER BY f.score DESC LIMIT 50`)
    .bindParams(containerKey)
    .execute();
  return res.rows;
}

export async function findingsForDecision(decisionId) {
  const res = await sql
    .prepare(`SELECT * FROM findings WHERE decision_id = ? AND state <> 'RESOLVED' ORDER BY score DESC LIMIT 50`)
    .bindParams(decisionId)
    .execute();
  return res.rows;
}

export async function setFindingState(id, state, { actorAccountId, actorKind = 'user', note = '' } = {}) {
  await sql
    .prepare(`UPDATE findings SET state = ?, resolved_by = ?, updated_at = ? WHERE id = ?`)
    .bindParams(state, actorAccountId, nowSql(), id)
    .execute();
  await audit({ actorAccountId, actorKind, action: `FINDING_${state}`, targetId: id, detail: { note } });
}

export async function getFinding(id) {
  const res = await sql.prepare(`SELECT * FROM findings WHERE id = ?`).bindParams(id).execute();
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

export async function stats() {
  const [d, f, s] = await Promise.all([
    sql.executeRaw(`SELECT status, COUNT(*) AS n FROM decisions GROUP BY status`),
    sql.executeRaw(`SELECT state, COUNT(*) AS n FROM findings GROUP BY state`),
    sql.executeRaw(`SELECT COUNT(*) AS n FROM indexed_sources`),
  ]);
  const toMap = (rows, k) => Object.fromEntries(rows.map((r) => [r[k], Number(r.n)]));
  return { decisions: toMap(d.rows, 'status'), findings: toMap(f.rows, 'state'), sources: Number(s.rows[0]?.n || 0) };
}

// ------------------------------------------------------------------ statements (two-way checking)
const STATEMENT_BATCH = 40;

/** Only statements naming an option or a number can contradict a decision, so only those are stored. */
export function isCheckable(s) {
  return (s.chosen?.length || s.rejected?.length || s.quantities?.length) > 0;
}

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
    if (!isCheckable(s)) continue;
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
        subjectTerms: (s.subjectTerms || []).slice(0, 20), quantities: s.quantities, confidence: s.confidence, source: s.source,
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
  return res.rows.map((r) => ({ ...j(r.payload, {}), containerKey: r.container_key, product: r.product,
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

export async function openFindingCount(containerKey) {
  const res = await sql.prepare(`SELECT COUNT(*) AS n FROM findings WHERE container_key = ? AND state = 'OPEN'`)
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

export async function health() {
  const [bySource, errors, statements, lastAudit] = await Promise.all([
    sql.executeRaw(`SELECT state, COUNT(*) AS n FROM indexed_sources GROUP BY state`),
    sql.executeRaw(`SELECT container_key, last_error, indexed_at FROM indexed_sources WHERE state = 'ERROR' ORDER BY indexed_at DESC LIMIT 10`),
    sql.executeRaw(`SELECT COUNT(*) AS n FROM statements`),
    sql.executeRaw(`SELECT action, created_at FROM audit_log WHERE action IN ('RESCAN_STARTED', 'DEMO_SEEDED') ORDER BY created_at DESC LIMIT 1`),
  ]);
  return {
    sources: Object.fromEntries(bySource.rows.map((r) => [r.state || 'ACTIVE', Number(r.n)])),
    errors: errors.rows,
    statements: Number(statements.rows[0]?.n || 0),
    lastRescan: lastAudit.rows[0] || null,
  };
}
