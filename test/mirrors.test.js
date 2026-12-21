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

db.exec(`CREATE TABLE decisions (id, statement, status, container_key, container_title, container_url, owner_account_id, decided_at);
  CREATE TABLE findings (id, decision_id, container_key, statement, state, score, updated_at);
  INSERT INTO decisions VALUES ('dOld', 'Trials are capped at 14 days', 'ACTIVE', 'page:1', '', '', '', '2026-01-01 00:00:00'), ('dNew', 'Trials run 30 days', 'ACTIVE', 'page:2', '', '', '', '2026-02-01 00:00:00');`);

for (const [label, wrongId, rightId] of [['wrong side has the lower id', 'a', 'b'], ['wrong side has the higher id', 'b', 'a']]) {
  test(`mirrored conflict: ${label}`, async () => {
    db.exec(`DELETE FROM findings; INSERT INTO findings VALUES ('${wrongId}', 'dNew', 'page:1', 'Trials are capped at 14 days', 'OPEN', 0.9, ''), ('${rightId}', 'dOld', 'page:2', 'Trials run 30 days', 'OPEN', 0.8, '')`);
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
