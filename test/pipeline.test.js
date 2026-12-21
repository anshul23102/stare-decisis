import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse, selectForCheck } from '../src/ingest/pipeline.js';
import { adf } from '../src/engine/adf.js';

test('Jira: decisions in comments are attributed to the comment author and date', () => {
  const src = {
    product: 'jira', summary: 'Pick a queue for order events', description: adf.doc(adf.p('Options: Kafka, RabbitMQ, SQS.')),
    comments: [
      { id: '1', authorAccountId: 'acc-1', created: '2026-11-02 10:00:00', body: adf.doc(adf.p('I think Kafka is overkill.')) },
      { id: '2', authorAccountId: 'acc-2', created: '2026-11-03 09:00:00', body: adf.doc(adf.p('We decided to use SQS over Kafka for order events.')) },
    ],
  };
  const { decisions, statements } = analyse(src);
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].ownerAccountId, 'acc-2');
  assert.equal(decisions[0].decidedAt, '2026-11-03 09:00:00');
  assert.deepEqual(decisions[0].chosen, ['sqs']);
  assert.ok(statements.length >= 1);
});

test('Confluence: decision section headings make plain statements decisions', () => {
  const body = JSON.stringify(adf.doc(adf.h(2, 'Decisions'), adf.p('Backups are retained for 35 days.'), adf.h(2, 'Notes'), adf.p('Backups are retained for 35 days in staging too.')));
  const { decisions } = analyse({ product: 'confluence', body });
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].statement, 'Backups are retained for 35 days');
});

test('page scanning also checks statements that name no option and no amount, within a cap', () => {
  const page = (...lines) => ({ product: 'confluence', body: JSON.stringify(adf.doc(...lines.map((l) => adf.p(l)))) });
  const got = selectForCheck(analyse(page('We will share customer emails with our marketing vendor.', 'We will use Kafka for events.')).statements).map((s) => s.statement);
  assert.ok(got.some((s) => /share customer emails/.test(s)) && got.some((s) => /Kafka/.test(s)));
  const many = selectForCheck(analyse(page(...Array.from({ length: 200 }, (_, i) => `Team x${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + (i / 26 | 0))}q shares customer emails with vendors.`))).statements);
  assert.ok(many.length > 0 && many.length <= 60);
});
