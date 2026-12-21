// Compact vectors. A normalised 384-number embedding is stored as 384 signed bytes (base64 text, 512 characters).
// Quantising to 8 bits changes cosine similarity by well under 0.01, and makes 5,000 decisions about 2.5 MB.

export const DIMS = 384;

/** @param {ArrayLike<number>} v unit-length vector */
export function quantise(v) {
  const q = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(v[i] * 127)));
  return q;
}

export function encode(q) {
  return Buffer.from(q.buffer, q.byteOffset, q.byteLength).toString('base64');
}

export function decode(b64) {
  const buf = Buffer.from(String(b64), 'base64');
  return new Int8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

/** Cosine similarity of two quantised unit vectors, in [-1, 1]. */
export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Nearest neighbours of a query among stored vectors.
 * @param {Int8Array} query
 * @param {{id:string, vec:Int8Array}[]} items
 * @returns {{id:string, sim:number}[]} best first
 */
export function nearest(query, items, { k = 5, minSim = 0.4 } = {}) {
  const out = [];
  for (const it of items) {
    const sim = cosine(query, it.vec);
    if (sim >= minSim) out.push({ id: it.id, sim: Math.round(sim * 1000) / 1000 });
  }
  out.sort((a, b) => b.sim - a.sim);
  return out.slice(0, k);
}
