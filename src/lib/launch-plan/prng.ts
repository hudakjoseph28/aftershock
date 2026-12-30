/**
 * Seeded PRNG. mulberry32, public domain.
 * Do not use Math.random() in the generator.
 *
 * Call order for each background event, pinned:
 * 1. arrival
 * 2. side
 * 3. size
 * 4. wallet
 * 5. jitter
 */

export function toUint32Seed(seed: number): number {
  if (!Number.isFinite(seed)) return 0;
  return seed >>> 0;
}

export function mulberry32(seed: number): () => number {
  let t = toUint32Seed(seed);
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function pickWeightedIndex(rand: () => number, weights: number[]): number {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (total <= 0) return 0;
  let ticket = rand() * total;
  for (let i = 0; i < weights.length; i += 1) {
    ticket -= Math.max(0, weights[i]);
    if (ticket <= 0) return i;
  }
  return weights.length - 1;
}

/** Exponential inter-arrival for a Poisson process with rate lambda per second. */
export function exponentialGap(rand: () => number, lambdaPerSecond: number): number {
  if (lambdaPerSecond <= 0) return Number.POSITIVE_INFINITY;
  const u = Math.min(1 - Number.EPSILON, Math.max(Number.EPSILON, rand()));
  return -Math.log(u) / lambdaPerSecond;
}
