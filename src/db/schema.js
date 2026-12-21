// Forge SQL schema for Stare Decisis.
//
// Tables
//   decisions       - the Decision Ledger: one row per decision found in a page, issue or comment
//   decision_terms  - inverted index (term -> decision) used to fetch conflict candidates in SQL,
//                     so we never load the whole ledger into memory on large sites
//   findings        - detected conflicts between a statement somewhere and an active decision
//   audit_log       - every state change (supersede, acknowledge, record), who did it and when
//   indexed_sources - content hash per page/issue so re-indexing unchanged content is skipped
//
// Forge SQL is MySQL-compatible (TiDB). It has no foreign keys, so relationships are kept by the app.
// Each DDL statement is applied once per installation by migrationRunner, in order, and recorded.

import { migrationRunner } from '@forge/sql';
import { kvs } from '@forge/kvs';
import { Queue } from '@forge/events';

const CREATE_DECISIONS = `CREATE TABLE IF NOT EXISTS decisions (
  id VARCHAR(40) PRIMARY KEY,
  statement TEXT NOT NULL,
  polarity TINYINT NOT NULL DEFAULT 1,
  chosen VARCHAR(512) NOT NULL DEFAULT '[]',
  rejected VARCHAR(512) NOT NULL DEFAULT '[]',
  subject_terms VARCHAR(1024) NOT NULL DEFAULT '[]',
  quantities VARCHAR(512) NOT NULL DEFAULT '[]',
  confidence DOUBLE NOT NULL DEFAULT 0.7,
  source VARCHAR(16) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  product VARCHAR(16) NOT NULL,
  container_id VARCHAR(64) NOT NULL,
  container_key VARCHAR(80) NOT NULL,
  container_title VARCHAR(512),
  container_url VARCHAR(1024),
  scope_key VARCHAR(64),
  local_id VARCHAR(64),
  heading VARCHAR(512),
  owner_account_id VARCHAR(128),
  decided_at DATETIME,
  superseded_by VARCHAR(40),
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
)`;

const IDX_DECISIONS_CONTAINER = `CREATE INDEX IF NOT EXISTS idx_decisions_container ON decisions (container_key)`;
const IDX_DECISIONS_STATUS = `CREATE INDEX IF NOT EXISTS idx_decisions_status ON decisions (status, updated_at)`;

const CREATE_TERMS = `CREATE TABLE IF NOT EXISTS decision_terms (
  term VARCHAR(64) NOT NULL,
  decision_id VARCHAR(40) NOT NULL,
  weight TINYINT NOT NULL DEFAULT 1,
  PRIMARY KEY (term, decision_id)
)`;
const IDX_TERMS_DECISION = `CREATE INDEX IF NOT EXISTS idx_terms_decision ON decision_terms (decision_id)`;

const CREATE_FINDINGS = `CREATE TABLE IF NOT EXISTS findings (
  id VARCHAR(40) PRIMARY KEY,
  decision_id VARCHAR(40) NOT NULL,
  product VARCHAR(16) NOT NULL,
  container_key VARCHAR(80) NOT NULL,
  container_title VARCHAR(512),
  container_url VARCHAR(1024),
  statement TEXT NOT NULL,
  statement_hash VARCHAR(64) NOT NULL,
  relation VARCHAR(16) NOT NULL,
  score DOUBLE NOT NULL,
  reason VARCHAR(512),
  state VARCHAR(16) NOT NULL DEFAULT 'OPEN',
  resolved_by VARCHAR(128),
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_finding (decision_id, container_key, statement_hash)
)`;
const IDX_FINDINGS_CONTAINER = `CREATE INDEX IF NOT EXISTS idx_findings_container ON findings (container_key, state)`;
const IDX_FINDINGS_DECISION = `CREATE INDEX IF NOT EXISTS idx_findings_decision ON findings (decision_id, state)`;

const CREATE_AUDIT = `CREATE TABLE IF NOT EXISTS audit_log (
  id VARCHAR(40) PRIMARY KEY,
  actor_account_id VARCHAR(128),
  actor_kind VARCHAR(16) NOT NULL,
  action VARCHAR(32) NOT NULL,
  target_id VARCHAR(40),
  detail TEXT,
  created_at DATETIME NOT NULL
)`;
const IDX_AUDIT_TARGET = `CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_log (target_id, created_at)`;

const CREATE_SOURCES = `CREATE TABLE IF NOT EXISTS indexed_sources (
  container_key VARCHAR(80) PRIMARY KEY,
  content_hash VARCHAR(64) NOT NULL,
  version_number INT,
  decision_count INT NOT NULL DEFAULT 0,
  finding_count INT NOT NULL DEFAULT 0,
  indexed_at DATETIME NOT NULL
)`;

// Statements that could contradict a decision (they name an option or a number), kept per page/issue so a
// NEW decision can be checked against EXISTING content (two-way checking). Only checkable statements are
// stored, which keeps the table small even on large sites.
const CREATE_STATEMENTS = `CREATE TABLE IF NOT EXISTS statements (
  id VARCHAR(40) PRIMARY KEY,
  container_key VARCHAR(80) NOT NULL,
  product VARCHAR(16) NOT NULL,
  container_title VARCHAR(512),
  container_url VARCHAR(1024),
  scope_key VARCHAR(64),
  statement TEXT NOT NULL,
  statement_hash VARCHAR(64) NOT NULL,
  payload TEXT NOT NULL,
  created_at DATETIME NOT NULL
)`;
const IDX_STATEMENTS_CONTAINER = `CREATE INDEX IF NOT EXISTS idx_statements_container ON statements (container_key)`;
const CREATE_STATEMENT_TERMS = `CREATE TABLE IF NOT EXISTS statement_terms (
  term VARCHAR(64) NOT NULL,
  statement_id VARCHAR(40) NOT NULL,
  weight TINYINT NOT NULL DEFAULT 1,
  PRIMARY KEY (term, statement_id)
)`;
const IDX_STATEMENT_TERMS = `CREATE INDEX IF NOT EXISTS idx_statement_terms_statement ON statement_terms (statement_id)`;
const ADD_SOURCE_STATE = `ALTER TABLE indexed_sources ADD COLUMN IF NOT EXISTS state VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'`;
const ADD_SOURCE_ERROR = `ALTER TABLE indexed_sources ADD COLUMN IF NOT EXISTS last_error VARCHAR(512)`;

// Tamper-evident audit trail (see audit.js) and a small index for the site-wide conflicts inbox.
const ADD_AUDIT_TS = `ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS ts_ms BIGINT`;
const ADD_AUDIT_PREV = `ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS prev_hash VARCHAR(64)`;
const ADD_AUDIT_HASH = `ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS row_hash VARCHAR(64)`;
const ADD_DECISION_FACETS = `ALTER TABLE decisions ADD COLUMN IF NOT EXISTS facets TEXT`;
const CREATE_VECTORS = `CREATE TABLE IF NOT EXISTS vectors (
  text_hash VARCHAR(64) PRIMARY KEY,
  ver VARCHAR(8) NOT NULL,
  vec VARCHAR(600) NOT NULL,
  created_at DATETIME NOT NULL
)`;
const ADD_DECISION_HASH = `ALTER TABLE decisions ADD COLUMN IF NOT EXISTS statement_hash VARCHAR(64)`;
const IDX_DECISION_HASH = `CREATE INDEX IF NOT EXISTS idx_decisions_hash ON decisions (statement_hash)`;
const IDX_STATEMENTS_HASH = `CREATE INDEX IF NOT EXISTS idx_statements_hash ON statements (statement_hash)`;
const IDX_FINDINGS_STATE = `CREATE INDEX IF NOT EXISTS idx_findings_state ON findings (state, score)`;

export const migrations = migrationRunner
  .enqueue('v001_create_decisions', CREATE_DECISIONS)
  .enqueue('v002_idx_decisions_container', IDX_DECISIONS_CONTAINER)
  .enqueue('v003_idx_decisions_status', IDX_DECISIONS_STATUS)
  .enqueue('v004_create_decision_terms', CREATE_TERMS)
  .enqueue('v005_idx_terms_decision', IDX_TERMS_DECISION)
  .enqueue('v006_create_findings', CREATE_FINDINGS)
  .enqueue('v007_idx_findings_container', IDX_FINDINGS_CONTAINER)
  .enqueue('v008_idx_findings_decision', IDX_FINDINGS_DECISION)
  .enqueue('v009_create_audit_log', CREATE_AUDIT)
  .enqueue('v010_idx_audit_target', IDX_AUDIT_TARGET)
  .enqueue('v011_create_indexed_sources', CREATE_SOURCES)
  .enqueue('v012_create_statements', CREATE_STATEMENTS)
  .enqueue('v013_idx_statements_container', IDX_STATEMENTS_CONTAINER)
  .enqueue('v014_create_statement_terms', CREATE_STATEMENT_TERMS)
  .enqueue('v015_idx_statement_terms', IDX_STATEMENT_TERMS)
  .enqueue('v016_sources_state', ADD_SOURCE_STATE)
  .enqueue('v017_sources_last_error', ADD_SOURCE_ERROR)
  .enqueue('v018_audit_ts', ADD_AUDIT_TS)
  .enqueue('v019_audit_prev_hash', ADD_AUDIT_PREV)
  .enqueue('v020_audit_row_hash', ADD_AUDIT_HASH)
  .enqueue('v021_idx_findings_state', IDX_FINDINGS_STATE)
  .enqueue('v022_decision_facets', ADD_DECISION_FACETS)
  .enqueue('v023_vectors', CREATE_VECTORS)
  .enqueue('v024_decision_hash', ADD_DECISION_HASH)
  .enqueue('v025_idx_decision_hash', IDX_DECISION_HASH)
  .enqueue('v026_idx_statements_hash', IDX_STATEMENTS_HASH);

/**
 * Apply pending migrations. Retries for up to 60 s to ride out the per-install DDL rate limit;
 * if it still fails the error is rethrown so the async events API retries the whole event.
 */
export async function runMigrations() {
  const deadline = Date.now() + 60_000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const applied = await migrations.run();
      console.log('Stare Decisis migrations applied:', applied);
      return applied;
    } catch (error) {
      lastError = error;
      console.warn('Migration attempt failed, retrying in 2 s:', error?.message || error, '|', error?.cause?.message || error?.debug || '');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw lastError;
}

const SCHEMA_FLAG = 'schema:applied:v026';
const migrationQueue = new Queue({ key: 'precedent-migrations' });

/** Thrown to user-facing code while the database is still being brought up to date in the background. */
export class SchemaNotReady extends Error {
  constructor() { super('Stare Decisis is finishing a database update.'); this.name = 'SchemaNotReady'; }
}

/**
 * Make sure the schema is current.
 *  - Background code (queue consumers, scheduled jobs: up to 15 minutes) passes { inline: true } and runs the migrations itself.
 *  - User-facing code (resolvers, Rovo actions: 25 s hard limit) must NEVER run migrations: DDL can take longer than
 *    the limit, and a call killed mid-DDL leaves a half-applied migration. It asks the background consumer to do it
 *    (at most once every 45 s) and throws SchemaNotReady, which callers turn into "setting up, retrying".
 */
export async function ensureSchema({ inline = false } = {}) {
  if (await kvs.get(SCHEMA_FLAG).catch(() => null)) return;
  if (inline) {
    await runMigrations();
    await kvs.set(SCHEMA_FLAG, { at: new Date().toISOString() });
    return;
  }
  const nudged = await kvs.get('schema:nudged').catch(() => null);
  if (!nudged || Date.now() - Number(nudged) > 45_000) {
    await kvs.set('schema:nudged', Date.now(), { ttl: { unit: 'MINUTES', value: 10 } }).catch(() => {});
    await migrationQueue.push({ body: { reason: 'needed-by-request' } });
  }
  throw new SchemaNotReady();
}
