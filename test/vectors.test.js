import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quantise, encode, decode, cosine, nearest } from '../src/semantic/vectors.js';

const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };

test('encode then decode returns the same bytes', () => {
  const q = quantise(unit([0.3, -0.5, 0.8, 0.1, -0.2]));
  assert.deepEqual([...decode(encode(q))], [...q]);
});

test('quantising keeps cosine similarity within 0.01', () => {
  let s = 12345;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
  for (let t = 0; t < 20; t++) {
    const a = unit(Array.from({ length: 384 }, rnd)), b = unit(a.map((x) => x + rnd() * 0.15));
    const exact = a.reduce((sum, x, i) => sum + x * b[i], 0);
    assert.ok(Math.abs(cosine(quantise(a), quantise(b)) - exact) < 0.01);
  }
});

test('a 384-dimension vector is 512 base64 characters', () => {
  assert.equal(encode(quantise(unit(Array.from({ length: 384 }, (_, i) => i + 1)))).length, 512);
});

test('nearest returns the closest items above the threshold, best first', () => {
  const q = quantise(unit([1, 0, 0]));
  const items = [
    { id: 'far', vec: quantise(unit([0, 1, 0])) },
    { id: 'near', vec: quantise(unit([0.9, 0.1, 0])) },
    { id: 'same', vec: quantise(unit([1, 0, 0])) },
  ];
  assert.deepEqual(nearest(q, items, { k: 5, minSim: 0.4 }).map((x) => x.id), ['same', 'near']);
});
