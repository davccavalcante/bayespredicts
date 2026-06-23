// The Exponential survival model: a memoryless lifetime whose hazard is
// constant, the right baseline for a component that fails from random external
// shocks rather than wear. The failure rate lambda has a Gamma conjugate prior,
// so the posterior is the Gamma engine in `../gamma` and the posterior over a
// lifetime is available in closed form. Integrating the Exponential survival
// exp(-lambda t) over a Gamma(alpha, beta) posterior yields (beta/(beta+t))^alpha,
// a Lomax (Pareto type II) tail, so survival, CDF, quantiles, and the mean time
// to failure are all exact rather than simulated.

import { invariant } from "../errors.js";
import { DEFAULT_GAMMA_PRIOR, GammaPosterior, type GammaPrior } from "../gamma/index.js";
import { sampleExponential } from "../rng.js";
import type {
  CredibleInterval,
  ModelKind,
  RandomSource,
  SurvivalObservation,
  SurvivalPosterior,
} from "../types.js";

export interface ExponentialConfig {
  // Prior over the failure rate lambda. Defaults to the textbook MTBF prior.
  readonly prior?: GammaPrior;
}

// Total observed failures and total time on test, folded from observations.
interface ExposureSummary {
  readonly failures: number;
  readonly exposure: number;
}

function summarize(observations: Iterable<SurvivalObservation>): ExposureSummary {
  let failures = 0;
  let exposure = 0;
  let count = 0;
  for (const observation of observations) {
    count += 1;
    const { duration, censored } = observation;
    invariant(
      Number.isFinite(duration) && duration >= 0,
      "INVALID_OBSERVATION",
      `Observation duration must be a finite non-negative number, received ${duration}.`,
    );
    if (!censored) {
      invariant(
        duration > 0,
        "INVALID_OBSERVATION",
        "A failure must occur at a strictly positive age; a failure at age 0 is degenerate.",
      );
      failures += 1;
    }
    exposure += duration;
  }
  invariant(
    count > 0,
    "INVALID_OBSERVATION",
    "At least one observation is required to fit a model.",
  );
  invariant(
    exposure > 0,
    "INVALID_OBSERVATION",
    "Total exposure must be positive; every observation had zero duration.",
  );
  return { failures, exposure };
}

export class ExponentialSurvival implements SurvivalPosterior {
  readonly kind: ModelKind = "exponential";
  readonly failures: number;
  readonly exposure: number;
  // Posterior over the constant failure rate lambda.
  readonly rate: GammaPosterior;

  constructor(rate: GammaPosterior, failures: number, exposure: number) {
    this.rate = rate;
    this.failures = failures;
    this.exposure = exposure;
  }

  // Fit the posterior from survival observations.
  static fit(
    observations: Iterable<SurvivalObservation>,
    config: ExponentialConfig = {},
  ): ExponentialSurvival {
    const { failures, exposure } = summarize(observations);
    const prior = config.prior ?? DEFAULT_GAMMA_PRIOR;
    const rate = GammaPosterior.fromPrior(prior, failures, exposure);
    return new ExponentialSurvival(rate, failures, exposure);
  }

  // Posterior mean survival S(t) = E[exp(-lambda t)] = (beta/(beta+t))^alpha.
  // This Lomax tail also equals the posterior predictive survival.
  survival(t: number): number {
    if (t <= 0) return 1;
    const { shape, rate } = this.rate;
    return (rate / (rate + t)) ** shape;
  }

  // Posterior mean hazard, the expected instantaneous failure rate E[lambda] =
  // alpha / beta. For an Exponential lifetime the hazard is constant in t.
  hazard(_t: number): number {
    return this.rate.mean;
  }

  // Cumulative failure probability by time t.
  cdf(t: number): number {
    return 1 - this.survival(t);
  }

  // Posterior predictive mean time to failure, the Lomax mean beta/(alpha-1).
  // With alpha <= 1 (no observed failures under the default prior) the mean is
  // not finite and we report Infinity, which is the honest answer.
  meanTimeToFailure(): number {
    const { shape, rate } = this.rate;
    return shape > 1 ? rate / (shape - 1) : Number.POSITIVE_INFINITY;
  }

  // The lifetime quantile: the time by which a fraction p of components are
  // expected to have failed. Inverting the Lomax CDF gives a closed form.
  quantile(p: number): number {
    invariant(
      p >= 0 && p < 1,
      "INVALID_CONFIG",
      `Quantile probability must lie in [0, 1), received ${p}.`,
    );
    if (p === 0) return 0;
    const { shape, rate } = this.rate;
    return rate * ((1 - p) ** (-1 / shape) - 1);
  }

  // Draw one lifetime from the posterior predictive: draw a rate from its
  // posterior, then draw an Exponential lifetime at that rate.
  sample(rnd: RandomSource): number {
    const lambda = this.rate.sample(rnd);
    return sampleExponential(rnd, lambda);
  }

  // Equal-tailed credible interval on the failure rate lambda.
  rateCredibleInterval(mass = 0.95): CredibleInterval {
    return this.rate.credibleInterval(mass);
  }
}
