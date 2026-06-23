// The Gamma posterior over a non-negative rate, the conjugate engine that both
// survival models are built on. For an Exponential lifetime the failure rate
// lambda has a Gamma conjugate prior, and for a fixed-shape Weibull the
// transformed rate lambda = scale^(-shape) does too, so a single, well-tested
// Gamma posterior backs the whole library. Parameterized by shape (alpha,
// pseudo-failures) and rate (beta, pseudo-exposure): lambda ~ Gamma(alpha, beta)
// with density proportional to lambda^(alpha-1) exp(-beta lambda).

import { invariant } from "../errors.js";
import { gammaCdf, gammaQuantile, lgamma } from "../mathspecial.js";
import { sampleGamma } from "../rng.js";
import type { CredibleInterval, RandomSource } from "../types.js";

// A prior over a rate. Pseudo-counts may be zero (an uninformative limit); the
// posterior is what must be proper, which `GammaPosterior` enforces.
export interface GammaPrior {
  // Prior pseudo-failures (alpha).
  readonly shape: number;
  // Prior pseudo-exposure (beta), in the same time units as the observations.
  readonly rate: number;
}

// The default prior contributes one pseudo-failure and no pseudo-exposure. This
// is deliberate: with `d` observed failures over total exposure `E`, the
// posterior becomes Gamma(1 + d, E), whose predictive mean lifetime is exactly
// E / d, the textbook mean-time-between-failures estimator, while the one
// pseudo-failure keeps the rate estimate finite and positive even before the
// first real failure is seen. The data sets the time scale; the prior does not.
export const DEFAULT_GAMMA_PRIOR: GammaPrior = { shape: 1, rate: 0 };

export class GammaPosterior {
  // The shape parameter alpha (posterior pseudo-failures).
  readonly shape: number;
  // The rate parameter beta (posterior pseudo-exposure).
  readonly rate: number;

  constructor(shape: number, rate: number) {
    invariant(
      Number.isFinite(shape) && shape > 0,
      "NUMERIC",
      `Gamma shape must be a finite positive number, received ${shape}.`,
    );
    invariant(
      Number.isFinite(rate) && rate > 0,
      "NUMERIC",
      `Gamma rate must be a finite positive number, received ${rate}. ` +
        "A proper posterior needs positive total exposure.",
    );
    this.shape = shape;
    this.rate = rate;
  }

  // Fold observed failures and exposure into a prior to obtain the posterior:
  // Gamma(alpha0 + failures, beta0 + exposure).
  static fromPrior(prior: GammaPrior, failures: number, exposure: number): GammaPosterior {
    invariant(
      Number.isFinite(prior.shape) && prior.shape >= 0,
      "INVALID_PRIOR",
      `Prior shape must be a finite non-negative number, received ${prior.shape}.`,
    );
    invariant(
      Number.isFinite(prior.rate) && prior.rate >= 0,
      "INVALID_PRIOR",
      `Prior rate must be a finite non-negative number, received ${prior.rate}.`,
    );
    invariant(
      Number.isFinite(failures) && failures >= 0,
      "INVALID_OBSERVATION",
      `Failure count must be a finite non-negative number, received ${failures}.`,
    );
    invariant(
      Number.isFinite(exposure) && exposure >= 0,
      "INVALID_OBSERVATION",
      `Exposure must be a finite non-negative number, received ${exposure}.`,
    );
    return new GammaPosterior(prior.shape + failures, prior.rate + exposure);
  }

  // Posterior mean E[lambda] = alpha / beta.
  get mean(): number {
    return this.shape / this.rate;
  }

  // Posterior variance Var[lambda] = alpha / beta^2.
  get variance(): number {
    return this.shape / (this.rate * this.rate);
  }

  // Posterior mode (alpha - 1) / beta for alpha >= 1, else 0 (the density is
  // monotone decreasing and peaks at the origin).
  get mode(): number {
    return this.shape >= 1 ? (this.shape - 1) / this.rate : 0;
  }

  // Density at a rate value.
  pdf(x: number): number {
    if (x < 0) return 0;
    if (x === 0)
      return this.shape < 1 ? Number.POSITIVE_INFINITY : this.shape === 1 ? this.rate : 0;
    const logPdf =
      this.shape * Math.log(this.rate) +
      (this.shape - 1) * Math.log(x) -
      this.rate * x -
      lgamma(this.shape);
    return Math.exp(logPdf);
  }

  // Cumulative probability P(lambda <= x).
  cdf(x: number): number {
    return gammaCdf(x, this.shape, this.rate);
  }

  // Inverse CDF (quantile) at probability p.
  quantile(p: number): number {
    return gammaQuantile(p, this.shape, this.rate);
  }

  // Equal-tailed credible interval covering `mass` of the posterior (default
  // 95%). The rate of failure lies in this interval with probability `mass`.
  credibleInterval(mass = 0.95): CredibleInterval {
    invariant(
      mass > 0 && mass < 1,
      "INVALID_CONFIG",
      `Credible mass must lie in (0, 1), received ${mass}.`,
    );
    const tail = (1 - mass) / 2;
    return [this.quantile(tail), this.quantile(1 - tail)];
  }

  // Draw one rate from the posterior. Dividing a Gamma(alpha, 1) draw by the
  // rate beta yields a Gamma(alpha, beta) draw.
  sample(rnd: RandomSource): number {
    return sampleGamma(rnd, this.shape) / this.rate;
  }
}
