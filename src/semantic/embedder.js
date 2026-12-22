// Loads the bundled sentence-embedding model (all-MiniLM-L6-v2, 8-bit) and turns text into vectors.
//
// The model, its vocabulary and the ONNX WASM runtime ship inside the app package (see build.mjs). Nothing is
// downloaded and nothing leaves Atlassian. If anything about loading goes wrong (missing files, too little memory,
// a runtime error) this module reports "not available" and the rest of the app carries on with keyword search only.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createTokenizer } from '../engine/wordpiece.js';
import { quantise } from './vectors.js';

const MAX_CHARS = 600; // 128 tokens is the model's working length; longer text is cut

// In the deployed bundle __dirname is the package folder. Tests and local scripts can point elsewhere.
const baseDir = () => process.env.STARE_DECISIS_ASSETS || (typeof __dirname !== 'undefined' ? __dirname : process.cwd());

const RETRY_AFTER_MS = 5 * 60 * 1000;

let runtime = null; // the WASM runtime and the vocabulary are shared by both models
function loadRuntime() {
  runtime ||= (async () => {
    const dir = baseDir();
    const ort = await import(pathToFileURL(path.join(dir, 'ort.wasm.min.mjs')).href);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = pathToFileURL(dir + path.sep).href;
    const vocab = JSON.parse(fs.readFileSync(path.join(dir, 'vocab.json'), 'utf8'));
    return { ort, tok: createTokenizer(vocab, { maxLength: 128 }) };
  })().catch((e) => { runtime = null; throw e; });
  return runtime;
}

/** A loader for one bundled model file. It answers null, and tries again later, when that model cannot be used. */
export function modelLoader(file, fallback) {
  let loading = null, failedAt = 0;
  return () => {
    if (loading) return loading;
    if (failedAt && Date.now() - failedAt < RETRY_AFTER_MS) return Promise.resolve(null);
    loading = loadRuntime().then(async ({ ort, tok }) => ({ ort, tok,
      session: await ort.InferenceSession.create(fs.readFileSync(path.join(baseDir(), file)), { executionProviders: ['wasm'] }) })).catch((e) => {
      console.warn(`${file} unavailable, ${fallback}:`, String(e?.message || e).slice(0, 200));
      failedAt = Date.now();
      loading = null;
      return null;
    });
    return loading;
  };
}

/** @returns {Promise<object|null>} the loaded model, or null when it is not available */
export const getModel = modelLoader('model_quantized.onnx', 'falling back to keyword search');

async function run(model, text) {
  const { ids, mask, types } = model.tok.encode(String(text).slice(0, MAX_CHARS));
  const n = ids.length;
  const { ort, session } = model;
  const out = await session.run({
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, n]),
    attention_mask: new ort.Tensor('int64', BigInt64Array.from(mask, BigInt), [1, n]),
    token_type_ids: new ort.Tensor('int64', BigInt64Array.from(types, BigInt), [1, n]),
  });
  const h = out[session.outputNames[0]].data;
  const v = new Float32Array(384);
  // Mean pooling for all-MiniLM-L6-v2. (Models trained with a [CLS] objective, such as bge, read the first token instead;
  // STARE_DECISIS_POOLING=cls exists only so offline experiments can compare models.)
  if (process.env.STARE_DECISIS_POOLING === 'cls') for (let j = 0; j < 384; j++) v[j] = h[j];
  else for (let i = 0; i < n; i++) for (let j = 0; j < 384; j++) v[j] += h[i * 384 + j] / n;
  const norm = Math.hypot(...v) || 1;
  return quantise(v.map((x) => x / norm));
}

/**
 * Embed texts one by one (a single session cannot run in parallel).
 * @param {string[]} texts
 * @param {{budgetMs?:number}} [opts] stop and return what is done when the time budget is spent
 * @returns {Promise<(Int8Array|null)[]|null>} null when the model is unavailable; entries are null for texts skipped by the budget
 */
export async function embedTexts(texts, { budgetMs = 15000 } = {}) {
  const model = await getModel();
  if (!model) return null;
  const started = Date.now();
  const out = [];
  for (const t of texts) {
    if (Date.now() - started > budgetMs) { out.push(null); continue; }
    try { out.push(await run(model, t)); } catch (e) { console.warn('embedding failed', String(e?.message || e).slice(0, 120)); out.push(null); }
  }
  return out;
}

export async function semanticAvailable() { return (await getModel()) !== null; }
