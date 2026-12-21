import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upperBound, fitSiteModel, predict, describe, featuresOf } from '../src/engine/learn.js';

test('exact binomial upper bound matches the closed form for zero failures', () => {
  assert.ok(Math.abs(upperBound(0, 10, 0.05) - (1 - 0.05 ** (1 / 10))) < 1e-6);
  assert.ok(Math.abs(upperBound(0, 30, 0.1) - (1 - 0.1 ** (1 / 30))) < 1e-6);
  assert.equal(upperBound(5, 5, 0.1), 1);
  assert.ok(upperBound(3, 50, 0.1) > 3 / 50, 'the bound is always above the observed rate');
  assert.ok(upperBound(3, 500, 0.1) < upperBound(3, 50, 0.1), 'more data, tighter bound');
});

// Deterministic pseudo-random numbers, so the simulation is reproducible.
function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

function world(seed, n) {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const score = 0.4 + r() * 0.55;
    const reversal = r() < 0.5;
    // truth: real conflicts get likelier as the score rises, and reversals are likelier to be real
    const pReal = 1 / (1 + Math.exp(-(-6 + 9 * score + (reversal ? 1.2 : 0))));
    return { id: `f${seed}-${i}`, finding: { relation: reversal ? 'REVERSAL' : 'CONFLICT', score, reason: reversal ? 'Chooses "x", which an earlier decision ruled out.' : 'Picks "a" where an earlier decision picked "b" for a similar scope.', statement: 'x'.repeat(80) }, real: r() < pReal };
  });
}

test('too few labels: it says so instead of guessing', () => {
  const m = fitSiteModel(world(1, 10));
  assert.equal(m.valid, false);
  assert.match(describe(m), /more reviewed warnings/);
});

test('learned model ranks real conflicts above false alarms better than chance', () => {
  const data = world(7, 600);
  const m = fitSiteModel(data);
  const real = data.filter((d) => d.real).map((d) => predict(m, d.finding));
  const fake = data.filter((d) => !d.real).map((d) => predict(m, d.finding));
  let wins = 0, pairs = 0;
  for (const a of real.slice(0, 80)) for (const b of fake.slice(0, 80)) { pairs++; if (a > b) wins++; }
  assert.ok(wins / pairs > 0.7, `AUC ${wins / pairs}`);
});

test('the false-alarm promise holds on fresh data (simulation of the guarantee)', () => {
  const alpha = 0.2, delta = 0.1;
  let valid = 0, violated = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const m = fitSiteModel(world(seed, 400), { alpha, delta });
    if (!m.valid) continue;
    valid++;
    const fresh = world(10_000 + seed, 4000).filter((d) => predict(m, d.finding) >= m.threshold);
    const rate = fresh.filter((d) => !d.real).length / Math.max(1, fresh.length);
    if (rate > alpha) violated++;
  }
  assert.ok(valid >= 30, `the model should be able to make a promise on most sites, got ${valid}/60`);
  assert.ok(violated / valid <= delta + 0.1, `promise broken on ${violated}/${valid} sites`);
});

test('a site where nothing is clearly real cannot make a promise', () => {
  const noisy = world(3, 300).map((d) => ({ ...d, real: (d.id.charCodeAt(2) + d.id.length) % 2 === 0 }));
  const m = fitSiteModel(noisy, { alpha: 0.05 });
  assert.equal(m.valid, false);
});

test('features come only from stored finding fields', () => {
  const f = featuresOf({ relation: 'CONFLICT', score: 0.6, reason: 'Sets 14 day where an earlier decision set 30 day.', containerKey: 'jira:issue:A-1', decision: { containerKey: 'confluence:page:1', decidedAt: '2026-01-01' }, statement: 'abc' });
  assert.equal(f.number, 1);
  assert.equal(f.crossProduct, 1);
});
