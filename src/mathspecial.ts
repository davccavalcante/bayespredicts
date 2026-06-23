// Special functions for the survival posteriors, exact to numerical precision
// with zero dependencies. The Gamma-Exponential conjugate posterior over a
// failure rate is a Gamma distribution, so its credible interval is a Gamma
// quantile; the regularized incomplete gamma is the Gamma CDF, inverted by
// bisection. The Beta helpers back the Weibull shape grid weights and any
// proportion interval. The log-gamma uses the Lanczos approximation.

const LANCZOS_G = 7;
const LANCZOS_COEF = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
];

// Natural log of the gamma function.
export function lgamma(x: number): number {
  if (x < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  }
  const z = x - 1;
  let a = LANCZOS_COEF[0] as number;
  const t = z + LANCZOS_G + 0.5;
  for (let i = 1; i < LANCZOS_G + 2; i += 1) {
    a += (LANCZOS_COEF[i] as number) / (z + i);
  }
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

// Natural log of the beta function B(a, b).
export function betaln(a: number, b: number): number {
  return lgamma(a) + lgamma(b) - lgamma(a + b);
}

function betacf(x: number, a: number, b: number): number {
  const tiny = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  return h;
}

// Regularized incomplete beta I_x(a, b), the Beta(a, b) CDF.
export function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - betaln(a, b));
  if (x < (a + 1) / (a + b + 2)) {
    return (front * betacf(x, a, b)) / a;
  }
  return 1 - (front * betacf(1 - x, b, a)) / b;
}

export function betaCdf(x: number, a: number, b: number): number {
  return regularizedIncompleteBeta(x, a, b);
}

export function betaQuantile(p: number, a: number, b: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    if (betaCdf(mid, a, b) < p) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-12) break;
  }
  return (lo + hi) / 2;
}

// Regularized lower incomplete gamma P(s, x) via the series expansion (good for
// x < s + 1).
function gammaSeries(s: number, x: number): number {
  let ap = s;
  let sum = 1 / s;
  let del = sum;
  for (let n = 0; n < 300; n += 1) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) < Math.abs(sum) * 1e-15) break;
  }
  return sum * Math.exp(-x + s * Math.log(x) - lgamma(s));
}

// Regularized upper incomplete gamma Q(s, x) via the continued fraction (good
// for x >= s + 1).
function gammaContinuedFraction(s: number, x: number): number {
  const tiny = 1e-300;
  let b = x + 1 - s;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 300; i += 1) {
    const an = -i * (i - s);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return Math.exp(-x + s * Math.log(x) - lgamma(s)) * h;
}

// Regularized lower incomplete gamma P(s, x) = gamma(s, x) / Gamma(s).
export function lowerRegularizedGamma(s: number, x: number): number {
  if (x <= 0) return 0;
  if (x < s + 1) return gammaSeries(s, x);
  return 1 - gammaContinuedFraction(s, x);
}

// Gamma(shape, rate) cumulative distribution function at x.
export function gammaCdf(x: number, shape: number, rate: number): number {
  if (x <= 0) return 0;
  return lowerRegularizedGamma(shape, rate * x);
}

// Gamma(shape, rate) quantile (inverse CDF) by bracketed bisection. The CDF is
// monotone, so doubling an upper bracket then bisecting converges fast.
export function gammaQuantile(p: number, shape: number, rate: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return Number.POSITIVE_INFINITY;
  const mean = shape / rate;
  let hi = mean > 0 ? mean : 1;
  let guard = 0;
  while (gammaCdf(hi, shape, rate) < p && guard < 200) {
    hi *= 2;
    guard += 1;
  }
  let lo = 0;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    if (gammaCdf(mid, shape, rate) < p) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-12 * Math.max(1, hi)) break;
  }
  return (lo + hi) / 2;
}
