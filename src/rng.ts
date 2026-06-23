// Deterministic random number generation and survival samplers, local to
// BayesPredicts with zero dependencies. A seeded generator makes posterior
// predictive forecasts and simulated failure histories reproducible, which
// matters for auditing a production prediction.

// Mulberry32: a fast, seedable, 32-bit generator returning a uniform in [0, 1).
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A standard-normal draw via the Box-Muller transform.
export function standardNormal(rnd: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rnd();
  while (v === 0) v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// A Gamma(shape, 1) draw via the Marsaglia and Tsang method; shapes below one
// are boosted and rescaled so the sampler stays valid across the whole range.
// The conjugate posterior over a failure rate is a Gamma, so this is how a rate
// is drawn from its posterior for predictive sampling.
export function sampleGamma(rnd: () => number, shape: number): number {
  if (shape < 1) {
    const u = rnd();
    return sampleGamma(rnd, shape + 1) * u ** (1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x = 0;
    let v = 0;
    do {
      x = standardNormal(rnd);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rnd();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

// A Beta(a, b) draw via two Gamma draws.
export function sampleBeta(rnd: () => number, a: number, b: number): number {
  const x = sampleGamma(rnd, a);
  const y = sampleGamma(rnd, b);
  const sum = x + y;
  return sum > 0 ? x / sum : 0.5;
}

// An Exponential(rate) draw via inverse transform, the lifetime of a memoryless
// component once its rate is fixed.
export function sampleExponential(rnd: () => number, rate: number): number {
  if (!(rate > 0)) return Number.POSITIVE_INFINITY;
  let u = rnd();
  while (u <= 0) u = rnd();
  return -Math.log(u) / rate;
}

// A Weibull(shape, scale) draw via inverse transform, the lifetime of a
// component whose hazard rises (shape > 1) or falls (shape < 1) with age.
export function sampleWeibull(rnd: () => number, shape: number, scale: number): number {
  let u = rnd();
  while (u <= 0) u = rnd();
  return scale * (-Math.log(u)) ** (1 / shape);
}

// Draw a category index from a discrete distribution; the weights need not be
// normalized. Used to draw a Weibull shape from its posterior grid.
export function sampleCategorical(rnd: () => number, weights: readonly number[]): number {
  let total = 0;
  for (const w of weights) total += w;
  if (!(total > 0)) return 0;
  const threshold = rnd() * total;
  let cumulative = 0;
  for (let i = 0; i < weights.length; i += 1) {
    cumulative += weights[i] as number;
    if (threshold < cumulative) return i;
  }
  return weights.length - 1;
}
