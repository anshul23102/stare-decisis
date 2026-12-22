// The conflict list must show the newer content against the EARLIER decision, whatever order the ids are in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const db = globalThis.__db = new DatabaseSync(':memory:');
const code = `const db = globalThis.__db;
  const run = (q, p = []) => ({ rows: db.prepare(q).all(...p) });
  const sql = { prepare: (q) => { let p = []; const s = { bindParams: (...x) => { p = x; return s; }, execute: async () => run(q, p) }; return s; }, executeRaw: async (q) => run(q) };
  export default sql; export { sql };`;
registerHooks({ resolve: (s, c, n) => (s === '@forge/sql' ? { url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true, format: 'module' } : n(s, c)) });
const repo = await import('../src/db/repo.js');
const { utcSql } = await import('../src/time.js');

db.exec(`CREATE TABLE decisions (id, statement, status, container_key, container_title, container_url, owner_account_id, decided_at, source);
  CREATE TABLE findings (id, decision_id, container_key, statement, state, score, updated_at, relation DEFAULT 'CONFLICT');
  INSERT INTO decisions VALUES ('dOld', 'Trials are capped at 14 days', 'ACTIVE', 'page:1', '', '', '', '2026-01-01 00:00:00', 'native'), ('dNew', 'Trials run 30 days', 'ACTIVE', 'page:2', '', '', '', '2026-02-01 00:00:00', 'pattern');`);

for (const [label, wrongId, rightId] of [['wrong side has the lower id', 'a', 'b'], ['wrong side has the higher id', 'b', 'a']]) {
  test(`mirrored conflict: ${label}`, async () => {
    db.exec(`DELETE FROM findings; INSERT INTO findings (id, decision_id, container_key, statement, state, score, updated_at) VALUES ('${wrongId}', 'dNew', 'page:1', 'Trials are capped at 14 days', 'OPEN', 0.9, ''), ('${rightId}', 'dOld', 'page:2', 'Trials run 30 days', 'OPEN', 0.8, '')`);
    const { rows } = await repo.listOpenFindings({});
    assert.deepEqual(rows.map((r) => [r.id, r.came_first]), [[rightId, 0]]);
    assert.equal(await repo.countDistinctOpenFindings(), 1);
    assert.equal((await repo.getFinding(wrongId)).came_first, 1);
    assert.equal((await repo.findingsForContainer('page:1'))[0].came_first, 1);
    assert.deepEqual(await repo.mirrorFindingIds(rightId), [wrongId]);
  });
}

test('decisions recorded in the same second still show exactly one row', async () => {
  db.exec(`UPDATE decisions SET decided_at = '2026-01-01 00:00:00'`);
  assert.equal((await repo.listOpenFindings({})).rows.length, 1);
});

test('a formal decision is marked, so no fix is offered on it because of a sentence in a ticket', async () => {
  const at = Object.fromEntries((await Promise.all(['a', 'b'].map((id) => repo.getFinding(id)))).map((f) => [f.decision_id, Number(f.formal_side)]));
  assert.deepEqual(at, { dNew: 1, dOld: 0 });
});

test('Jira and Confluence times are compared in UTC', () => {
  assert.equal(utcSql('2026-12-20T14:45:53.449-0500'), '2026-12-20 19:45:53');
  assert.equal(utcSql('2026-12-21T01:15:53.449+0530'), '2026-12-20 19:45:53');
  assert.equal(utcSql('2026-12-20T19:45:53.449Z'), '2026-12-20 19:45:53');
  assert.equal(utcSql(''), ''); assert.equal(utcSql('nonsense'), '');
});

const D = (id, st, key, at, src) => db.prepare('INSERT INTO decisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, st, 'ACTIVE', key, '', '', '', at, src);
const F = (id, dec, key, st) => db.prepare('INSERT INTO findings (id, decision_id, container_key, statement, state, score, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, dec, key, st, 'OPEN', 0.8, '');
const POLICY = 'CI runs on GitHub Actions; Jenkins is retired', TICKET = 'The team agreed to keep Jenkins';

test('halves of a decision sentence do not add rows or fixes, and judging the conflict settles them too', async () => {
  db.exec('DELETE FROM findings; DELETE FROM decisions');
  D('p', POLICY, 'page:1', '2026-01-01 00:00:00', 'native'); D('t', TICKET, 'issue:1', '2026-02-01 00:00:00', 'pattern');
  F('1', 't', 'page:1', 'Jenkins is retired'); F('2', 't', 'page:1', 'CI runs on GitHub Actions'); F('3', 't', 'page:1', POLICY); F('4', 'p', 'issue:1', TICKET);
  assert.deepEqual((await repo.listOpenFindings({})).rows.map((r) => r.id), ['4']);
  assert.equal(await repo.countDistinctOpenFindings(), 1);
  for (const id of ['1', '2', '3']) { const f = await repo.getFinding(id); assert.deepEqual([f.came_first, f.formal_side], [1, 1]); }
  assert.deepEqual((await repo.mirrorFindingIds('4')).sort(), ['1', '2', '3']);
  // Undo of an answer finds the same rows again, and the decisions in dispute are the ones with an open conflict.
  assert.deepEqual([...(await repo.disputedDecisions(['p', 't', 'x']))].sort(), ['p', 't']);
  db.exec("UPDATE findings SET state = 'DISMISSED'");
  assert.equal((await repo.disputedDecisions(['p', 't'])).size, 0);
  assert.deepEqual(await repo.mirrorFindingIds('4'), []);
  assert.deepEqual((await repo.mirrorFindingIds('4', 'DISMISSED')).sort(), ['1', '2', '3']);
  db.exec("UPDATE findings SET state = 'OPEN'");
  // the other way round: the ticket is older, so the policy's whole sentence is the single row
  db.exec("UPDATE decisions SET decided_at = '2025-01-01 00:00:00' WHERE id = 't'");
  assert.deepEqual((await repo.listOpenFindings({})).rows.map((r) => r.id), ['3']);
});

test('unrelated conflicts between the same two pages stay separate', async () => {
  D('p2', 'Trials are capped at 14 days', 'page:1', '2026-01-01 00:00:00', 'native'); F('5', 'p2', 'issue:1', 'Trials run 30 days');
  assert.deepEqual((await repo.listOpenFindings({})).rows.map((r) => r.id).sort(), ['3', '5']);
  assert.ok(!(await repo.mirrorFindingIds('3')).includes('5'));
});

test('stored statements keep their scope when a new decision is checked against them', async () => {
  db.exec("CREATE TABLE statements (id, container_key, product, container_title, container_url, scope_key, statement, payload); CREATE TABLE statement_terms (term, statement_id, weight)");
  const vpn = 'Azure AD authentication is supported only for OpenVPN connections';
  db.prepare('INSERT INTO statements VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('s', 'page:9', 'confluence', '', '', null, vpn, JSON.stringify({ statement: vpn }));
  db.exec("INSERT INTO statement_terms VALUES ('azure-ad', 's', 3)");
  assert.ok((await repo.candidateStatements(['azure-ad']))[0].facets.onlyFor.length);
});

test('a decision that is itself in dispute raises no warnings on pages that follow the earlier one', async () => {
  db.exec('DELETE FROM findings; DELETE FROM decisions');
  D('rule', 'Trials are capped at 14 days', 'page:1', '2026-01-01 00:00:00', 'native'); D('ask', 'Trials will be extended to 30 days', 'issue:1', '2026-02-01 00:00:00', 'pattern');
  F('main', 'rule', 'issue:1', 'Trials will be extended to 30 days'); F('ripple', 'ask', 'issue:2', 'Acme will get a 14-day trial'); F('own', 'ask', 'page:1', 'Trials are capped at 14 days');
  assert.deepEqual((await repo.listOpenFindings({})).rows.map((r) => r.id), ['main']);
  assert.equal(await repo.openFindingCount('issue:2'), 0, 'the Acme work item must not be blocked');
  assert.equal(await repo.openFindingCount('issue:1'), 1);
  assert.deepEqual((await repo.findingsForContainer('issue:2')).length, 0);
  assert.deepEqual((await repo.findingsForContainer('page:1')).map((r) => r.id), ['own'], 'the page of the rule still sees the challenge');
  db.exec("UPDATE findings SET state = 'DISMISSED' WHERE id = 'main'"); // both stand: now the second decision counts
  assert.deepEqual((await repo.listOpenFindings({})).rows.map((r) => r.id).sort(), ['own', 'ripple']);
});

test('an opinion of the second reader is listed for people but never holds a work item back', async () => {
  db.exec('DELETE FROM findings; DELETE FROM decisions');
  D('rule', 'Site plans are checked by the architect', 'page:1', '2026-01-01 00:00:00', 'native');
  F('maybe', 'rule', 'issue:1', 'The intern checks the site plans'); db.exec("UPDATE findings SET relation = 'POSSIBLE' WHERE id = 'maybe'");
  assert.equal(await repo.openFindingCount('issue:1'), 0, 'does not block the transition');
  assert.deepEqual((await repo.listOpenFindings({})).rows.map((r) => r.id), ['maybe'], 'but people see it');
});

test('two decisions that disagree are listed before a stray sentence, even a stronger one', async () => {
  db.exec(`DELETE FROM decisions; DELETE FROM findings;
    INSERT INTO decisions VALUES ('trial', 'Trials are capped at 14 days', 'ACTIVE', 'page:1', '', '', '', '2026-01-01 00:00:00', 'native'),
      ('sign', 'Contracts are signed only through DocuSign', 'ACTIVE', 'page:2', '', '', '', '2026-01-01 00:00:00', 'native'),
      ('longer', 'Leadership approved this: trials run 30 days', 'ACTIVE', 'issue:1', '', '', '', '2026-02-01 00:00:00', 'pattern');
    INSERT INTO findings (id, decision_id, container_key, statement, state, score, updated_at) VALUES
      ('stray', 'sign', 'issue:2', 'The renewal will be signed in Adobe Sign', 'OPEN', 0.9, ''),
      ('decided', 'trial', 'issue:1', 'Leadership approved this: trials run 30 days', 'OPEN', 0.6, '')`);
  assert.deepEqual((await repo.listOpenFindings({})).rows.map((r) => r.id), ['decided', 'stray']);
});

test('"Sentences corrected" counts what still stands: changes and fixes, less what was undone', async () => {
  db.exec(`CREATE TABLE audit_log (action, detail, created_at);
    INSERT INTO audit_log VALUES ('DECISION_CHANGED_EVERYWHERE', '{"rolloutId":"r1","sentences":3,"corrected":4}', '1'), ('FIX_APPLIED', '{}', '2'), ('FIX_APPLIED', '{}', '3'), ('FIX_UNDONE', '{}', '4'), ('RESCAN_STARTED', '{}', '5')`);
  assert.equal(await repo.countCorrected(), 5);
  db.exec(`INSERT INTO audit_log VALUES ('DECISION_CHANGE_UNDONE', '{"rolloutId":"r1","corrected":4}', '6')`);
  assert.equal(await repo.countCorrected(), 1);
});
