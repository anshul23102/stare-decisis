import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTokenizer } from '../src/engine/wordpiece.js';

// A tiny vocabulary is enough to pin down the algorithm (ids follow the real model's special tokens).
const vocab = { '[PAD]': 0, '[UNK]': 100, '[CLS]': 101, '[SEP]': 102, we: 1, will: 2, use: 3, post: 4, '##gres': 5, '##ql': 6, '.': 7, ',': 8, cafe: 9, for: 10, billing: 11 };
const tk = createTokenizer(vocab, { maxLength: 8 });

test('wraps in [CLS] ... [SEP], lowercases and splits punctuation', () => {
  assert.deepEqual(tk.encode('We will use billing.').ids, [101, 1, 2, 3, 11, 7, 102]);
});
test('greedy longest-match word pieces', () => {
  assert.deepEqual(tk.encode('Postgresql').ids, [101, 4, 5, 6, 102]);
});
test('unknown words become [UNK] as a whole word', () => {
  assert.deepEqual(tk.encode('mongo').ids, [101, 100, 102]);
  assert.deepEqual(tk.encode('postgrex').ids, [101, 100, 102]);
});
test('accents are stripped', () => {
  assert.deepEqual(tk.encode('café').ids, [101, 9, 102]);
});
test('truncates to the maximum length, keeping [CLS] and [SEP]', () => {
  const ids = tk.encode('we will use we will use we will use we will use').ids;
  assert.equal(ids.length, 8);
  assert.equal(ids[0], 101);
  assert.equal(ids.at(-1), 102);
});
test('empty and odd input does not throw', () => {
  assert.deepEqual(tk.encode('').ids, [101, 102]);
  assert.ok(tk.encode('\u0000 \t\n  ').ids.length === 2);
});
