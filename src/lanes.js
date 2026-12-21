// Forge SQL gives each install 150 statements per second and 62.5 s of total query time per minute. Unbounded
// parallel indexing (a re-scan of thousands of pages) blows through that, so every index job runs in one of a
// small, fixed number of lanes. An item always maps to the same lane (a hash of its key), which means one page
// is never indexed twice at the same moment, and total parallelism stays bounded however many events arrive.

export const INDEX_LANES = 6;

export function laneFor(product, id) {
  let h = 5381;
  for (const ch of `${product}:${id}`) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0;
  return { key: `idx-lane-${h % INDEX_LANES}`, limit: 1 };
}
