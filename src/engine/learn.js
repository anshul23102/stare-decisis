// Per-site learning with a statistical guarantee on false alarms.
//
// Every "Both, keep them" (a real conflict) and "Not a conflict" (a false alarm) is a labelled example from the
// customer's own content. This module turns those labels into two things:
//
//   1. a small logistic model that estimates how likely a warning is to be real on THIS site, started from a prior
//      that reproduces the engine's own score, so it behaves sensibly with few labels and personalises as they grow;
//   2. a threshold chosen so that, among warnings the model rates at or above it, the false-alarm rate is at most
//      `alpha`, with confidence 1 - `delta`. It is chosen by fixed-sequence testing on held-out labels with an exact
//      (Clopper-Pearson) binomial bound, the "learn then test" recipe from conformal risk control.
//
// Honest limits: the guarantee holds for warnings that look like the ones people have judged (exchangeability), and
// people judge the warnings they were shown. It is a promise about the reviewed stream, not about every possible text.
// Pure, deterministic, no dependencies.

const sigmoid = (z) => 1 / (1 + Math.exp(-z));

// ---- features: only things already stored on a finding, so learning needs no schema change
export const FEATURES = ['bias', 'score', 'reversal', 'opposite', 'family', 'number', 'crossProduct', 'age', 'length'];
// Prior: p(real) ≈ sigmoid(-2.6 + 4.6 * score): a 0.7 score is about 0.66, a 0.9 score about 0.83.
const PRIOR = { bias: -2.6, score: 4.6, reversal: 0.3, opposite: 0.3, family: 0, number: 0, crossProduct: -0.2, age: 0, length: 0 };

export function featuresOf(f) {
  const reason = String(f.reason || '');
  const decided = Date.parse(String(f.decision?.decidedAt || '').replace(' ', 'T'));
  const ageDays = Number.isFinite(decided) ? Math.max(0, (Date.now() - decided) / 86400000) : 0;
  const product = (key) => String(key || '').split(':')[0];
  return {
    bias: 1,
    score: Number(f.score) || 0,
    reversal: f.relation === 'REVERSAL' ? 1 : 0,
    opposite: /opposite stance/i.test(reason) ? 1 : 0,
    family: /where an earlier decision picked/i.test(reason) ? 1 : 0,
    number: /^sets\s+\d/i.test(reason) ? 1 : 0,
    crossProduct: product(f.containerKey) && product(f.decision?.containerKey) && product(f.containerKey) !== product(f.decision?.containerKey) ? 1 : 0,
    age: Math.min(1, Math.log1p(ageDays) / 7),
    length: Math.min(1, String(f.statement || '').length / 400),
  };
}

const dot = (w, x) => FEATURES.reduce((s, k) => s + (w[k] || 0) * (x[k] || 0), 0);
export const predict = (model, f) => sigmoid(dot(model?.weights || PRIOR, featuresOf(f)));

// ---- exact binomial upper bound (Clopper-Pearson, one-sided)
function binomCdf(k, n, p) {
  if (k >= n) return 1;
  if (p <= 0) return 1;
  if (p >= 1) return 0;
  const lq = Math.log1p(-p), lp = Math.log(p);
  let logTerm = n * lq, sum = Math.exp(logTerm);
  for (let i = 0; i < k; i++) {
    logTerm += Math.log((n - i) / (i + 1)) + lp - lq;
    sum += Math.exp(logTerm);
  }
  return Math.min(1, sum);
}
/** Smallest rate p such that seeing k or fewer false alarms in n would be at most delta likely. */
export function upperBound(k, n, delta) {
  if (n <= 0) return 1;
  if (k >= n) return 1;
  let lo = k / n, hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (binomCdf(k, n, mid) > delta) lo = mid; else hi = mid;
  }
  return hi;
}

// ---- training: maximum a posteriori logistic regression, pulled toward the prior
function fit(rows, { lambda = 1.5, epochs = 300, lr = 0.6 } = {}) {
  const w = { ...PRIOR };
  const n = Math.max(1, rows.length);
  for (let e = 0; e < epochs; e++) {
    const g = Object.fromEntries(FEATURES.map((k) => [k, 0]));
    for (const { x, y } of rows) {
      const err = sigmoid(dot(w, x)) - y;
      for (const k of FEATURES) g[k] += err * x[k];
    }
    for (const k of FEATURES) w[k] -= (lr * (g[k] / n + (lambda / n) * (w[k] - PRIOR[k])));
  }
  return w;
}

// Deterministic train / calibration split from the example id, so the same data always gives the same model.
function bucket(id) {
  let h = 2166136261;
  for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h % 2;
}

/**
 * @param {{id:string, finding:object, real:boolean}[]} examples reviewed warnings (real = "Known", false alarm = "Not a conflict")
 * @param {{alpha?:number, delta?:number, minLabels?:number}} [opts]
 *   alpha: highest false-alarm rate to accept; delta: how unsure we may be about that promise
 */
export function fitSiteModel(examples, { alpha = 0.1, delta = 0.1, minLabels = 30 } = {}) {
  const labelled = examples.map((e) => ({ id: e.id, x: featuresOf(e.finding), y: e.real ? 1 : 0 }));
  const base = { labels: labelled.length, real: labelled.filter((r) => r.y).length, alpha, delta };
  if (labelled.length < minLabels) return { ...base, valid: false, weights: { ...PRIOR }, reason: `Needs ${minLabels - labelled.length} more reviewed warnings before it can learn.` };

  const train = labelled.filter((r) => bucket(r.id) === 0);
  const cal = labelled.filter((r) => bucket(r.id) === 1);
  const weights = fit(train.length >= 5 ? train : labelled);
  const scored = cal.map((r) => ({ p: sigmoid(dot(weights, r.x)), y: r.y })).sort((a, b) => b.p - a.p);

  // fixed-sequence testing from the most confident threshold downwards; stop at the first one that fails
  let best = null;
  const cuts = [...new Set(scored.map((s) => Math.round(s.p * 100) / 100))].sort((a, b) => b - a);
  for (const tau of cuts) {
    const sel = scored.filter((s) => s.p >= tau);
    if (sel.length < 10) continue;
    const falseAlarms = sel.filter((s) => !s.y).length;
    const upper = upperBound(falseAlarms, sel.length, delta);
    if (upper > alpha) break;
    best = { threshold: tau, selected: sel.length, falseAlarms, falseRateUpper: upper };
  }
  const realTotal = scored.filter((s) => s.y).length;
  if (!best) return { ...base, valid: false, weights, calibration: cal.length, reason: 'Not enough clear examples yet to promise a false-alarm rate.' };
  const kept = scored.filter((s) => s.p >= best.threshold && s.y).length;
  return { ...base, valid: true, weights, calibration: cal.length, ...best, recall: realTotal ? kept / realTotal : 1 };
}

/** Plain-language statement of what was learned. */
export function describe(model) {
  if (!model) return 'Nothing reviewed yet.';
  if (!model.valid) return model.reason || 'Still learning.';
  return `From ${model.labels} reviewed warnings: those the model rates at ${Math.round(model.threshold * 100)}% or higher are false alarms no more than ${Math.round(model.falseRateUpper * 100)}% of the time (${Math.round((1 - model.delta) * 100)}% confidence), and they keep ${Math.round(model.recall * 100)}% of the real conflicts.`;
}
