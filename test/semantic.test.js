// The concept layer: people describe options by kind ("a NoSQL store"), not only by name ("MongoDB").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFromSentence } from '../src/engine/extract.js';
import { relate } from '../src/engine/conflict.js';
import { compatibleOptions, classesOf } from '../src/engine/concepts.js';

const d = (s) => extractFromSentence(s, { native: true });
const rel = (a, b) => relate(d(a), d(b)).relation;

test('is-a: a product is compatible with its kind, and kinds nest', () => {
  assert.ok(compatibleOptions('mongo', 'nosql'));
  assert.ok(compatibleOptions('mongo', 'document-db'));
  assert.ok(compatibleOptions('postgres', 'relational-db'));
  assert.ok(!compatibleOptions('postgres', 'nosql'));
  assert.deepEqual(new Set(classesOf('mongo')), new Set(['document-db', 'nosql']));
});

test('a general description conflicts with a different kind of product', () => {
  assert.equal(rel('We will store invoices in a document database for the billing service', 'We will use PostgreSQL for the billing service'), 'CONFLICT');
  assert.equal(rel('We will use a relational database for the billing service', 'We will use DynamoDB for the billing service'), 'CONFLICT');
});

test('a general description that fits the existing decision is not a conflict', () => {
  assert.notEqual(rel('We will use a NoSQL store for the billing service', 'We will use MongoDB for the billing service'), 'CONFLICT');
  assert.notEqual(rel('We will use a relational database for the billing service', 'We will use PostgreSQL for the billing service'), 'CONFLICT');
});

test('ruling out a kind rules out its members', () => {
  assert.equal(rel('We will not use a message queue for order events', 'We will use Kafka for order events'), 'REVERSAL');
});
