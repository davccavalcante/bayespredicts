// The Weibull survival model: a lifetime whose hazard rises with age (shape > 1,
// wear-out) or falls with age (shape < 1, infant mortality), with the Exponential
// recovered at shape 1. The Weibull is not conjugate in general, but at a fixed
// shape k the transformed rate lambda = scale^(-k) is Gamma-conjugate on the
// transformed exposure sum(t_i^k), so we place a grid over candidate shapes,
// integrate lambda out analytically at each grid point to get its marginal
// likelihood, and weight the grid into a posterior over the shape. The fitted
// posterior is therefore a finite mixture of Gamma-rate components, one per
// shape, and survival, hazard, and the mean time to failure follow in closed form
// from that mixture rather than from simulation; quantiles invert the monotone
// mixture CDF numerically since the mixture has no closed-form inverse.

import { invariant } from "../errors.js";
import { DEFAULT_GAMMA_PRIOR, GammaPosterior, type GammaPrior } from "../gamma/index.js";
import { lgamma } from "../mathspecial.js";
import { sampleCategorical, sampleWeibull } from "../rng.js";
import type {
  CredibleInterval,
  ModelKind,
  RandomSource,
  SurvivalObservation,
  SurvivalPosterior,
} from "../types.js";

export interface WeibullConfig {
  // Prior over the transformed rate lambda = scale^(-shape). Defaults to the
  // textbook MTBF prior, applied at every shape on the grid.
  readonly prior?: GammaPrior;
  // Candidate shapes the posterior is computed over. Defaults to a geometric
  // grid spanning strong infant-mortality to strong wear-out.
  readonly shapeGrid?: readonly number[];
  // Unnormalized prior weight on a shape. Defaults to uniform over the grid.
  readonly shapePrior?: (shape: number) => number;
}

// One mixture component: a candidate shape, its posterior weight, and the Gamma
// posterior over the transformed rate at that shape.
export interface WeibullComponent {
  readonly shape: number;
  readonly weight: number;
  readonly rate: GammaPosterior;
}

const DEFAULT_GRID_SIZE = 60;
const DEFAULT_GRID_MIN = 0.3;
const DEFAULT_GRID_MAX = 5;

// A geometric shape grid: equal ratios between neighbors, which suits a positive
// scale-like parameter better than equal spacing.
export function defaultShapeGrid(
  size = DEFAULT_GRID_SIZE,
  min = DEFAULT_GRID_MIN,
  max = DEFAULT_GRID_MAX,
): number[] {
  invariant(size >= 2, "INVALID_CONFIG", "A shape grid needs at least two points.");
  invariant(
    min > 0 && max > min,
    "INVALID_CONFIG",
    "Shape grid bounds must satisfy 0 < min < max.",
  );
  const grid: number[] = [];
  const ratio = Math.log(max / min);
  for (let j = 0; j < size; j += 1) {
    grid.push(min * Math.exp((ratio * j) / (size - 1)));
  }
  return grid;
}

interface WeibullData {
  readonly durations: readonly number[];
  readonly failures: number;
  readonly exposure: number;
  readonly sumLogFailureDurations: number;
}

function collect(observations: Iterable<SurvivalObservation>): WeibullData {
  const durations: number[] = [];
  let failures = 0;
  let exposure = 0;
  let sumLogFailureDurations = 0;
  for (const observation of observations) {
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
      sumLogFailureDurations += Math.log(duration);
    }
    if (duration > 0) durations.push(duration);
    exposure += duration;
  }
  invariant(
    durations.length > 0,
    "INVALID_OBSERVATION",
    "At least one positive-duration observation is required.",
  );
  invariant(exposure > 0, "INVALID_OBSERVATION", "Total exposure must be positive.");
  return { durations, failures, exposure, sumLogFailureDurations };
}

// Transformed exposure W = sum(t_i^shape) at one shape.
function transformedExposure(durations: readonly number[], shape: number): number {
  let total = 0;
  for (const t of durations) total += t ** shape;
  return total;
}

export class WeibullSurvival implements SurvivalPosterior {
  readonly kind: ModelKind = "weibull";
  readonly failures: number;
  readonly exposure: number;
  // The posterior mixture over shapes, weights summing to one.
  readonly components: readonly WeibullComponent[];

  constructor(components: readonly WeibullComponent[], failures: number, exposure: number) {
    invariant(
      components.length > 0,
      "INVALID_STATE",
      "A Weibull posterior needs at least one component.",
    );
    this.components = components;
    this.failures = failures;
    this.exposure = exposure;
  }

  static fit(
    observations: Iterable<SurvivalObservation>,
    config: WeibullConfig = {},
  ): WeibullSurvival {
    const data = collect(observations);
    const prior = config.prior ?? DEFAULT_GAMMA_PRIOR;
    const grid = config.shapeGrid ?? defaultShapeGrid();
    invariant(grid.length > 0, "INVALID_CONFIG", "The shape grid must be non-empty.");
    const shapePrior = config.shapePrior ?? (() => 1);

    // Unnormalized log posterior weight per shape. Terms that do not vary with
    // the shape (the prior normalizer and lgamma(alpha0 + failures)) are constant
    // across the grid and cancel under normalization, so only the shape-dependent
    // terms are kept: d*log(k) + (k-1)*sum(log t_failed) - alpha_post*log(beta_post).
    const rates: GammaPosterior[] = [];
    const logWeights: number[] = [];
    for (const shape of grid) {
      invariant(
        shape > 0,
        "INVALID_CONFIG",
        `Every grid shape must be positive, received ${shape}.`,
      );
      const priorWeight = shapePrior(shape);
      invariant(
        Number.isFinite(priorWeight) && priorWeight >= 0,
        "INVALID_CONFIG",
        `Shape prior weight must be finite and non-negative, received ${priorWeight}.`,
      );
      const w = transformedExposure(data.durations, shape);
      const posterior = GammaPosterior.fromPrior(prior, data.failures, w);
      rates.push(posterior);
      const logLikelihood =
        data.failures * Math.log(shape) +
        (shape - 1) * data.sumLogFailureDurations -
        posterior.shape * Math.log(posterior.rate);
      logWeights.push(
        priorWeight > 0 ? logLikelihood + Math.log(priorWeight) : Number.NEGATIVE_INFINITY,
      );
    }

    // Normalize via a numerically stable softmax over the grid.
    let maxLogWeight = Number.NEGATIVE_INFINITY;
    for (const lw of logWeights) if (lw > maxLogWeight) maxLogWeight = lw;
    invariant(
      Number.isFinite(maxLogWeight),
      "NUMERIC",
      "Every shape received zero posterior weight; check the shape prior and grid.",
    );
    let normalizer = 0;
    const unnormalized: number[] = [];
    for (const lw of logWeights) {
      const value = Math.exp(lw - maxLogWeight);
      unnormalized.push(value);
      normalizer += value;
    }

    const components: WeibullComponent[] = [];
    for (let j = 0; j < grid.length; j += 1) {
      const weight = (unnormalized[j] as number) / normalizer;
      components.push({ shape: grid[j] as number, weight, rate: rates[j] as GammaPosterior });
    }
    return new WeibullSurvival(components, data.failures, data.exposure);
  }

  // Posterior mean survival, the weighted mixture of the per-shape Lomax tails
  // S_j(t) = (beta_j / (beta_j + t^k_j))^alpha.
  survival(t: number): number {
    if (t <= 0) return 1;
    let total = 0;
    for (const { shape, weight, rate } of this.components) {
      const transformed = t ** shape;
      total += weight * (rate.rate / (rate.rate + transformed)) ** rate.shape;
    }
    return total;
  }

  // Posterior mean hazard, the weighted mixture of the per-shape instantaneous
  // hazards k_j t^(k_j-1) E[lambda | k_j].
  hazard(t: number): number {
    if (t < 0) return 0;
    let total = 0;
    for (const { shape, weight, rate } of this.components) {
      total += weight * shape * t ** (shape - 1) * rate.mean;
    }
    return total;
  }

  cdf(t: number): number {
    return 1 - this.survival(t);
  }

  // Posterior mean time to failure, the weighted mixture of per-shape predictive
  // means E[scale * Gamma(1 + 1/k)] evaluated through the Gamma rate posterior.
  // A component with alpha <= 1/shape has no finite mean and forces Infinity.
  meanTimeToFailure(): number {
    let total = 0;
    for (const { shape, weight, rate } of this.components) {
      if (weight === 0) continue;
      const inverseShape = 1 / shape;
      if (rate.shape <= inverseShape) return Number.POSITIVE_INFINITY;
      const logMean =
        lgamma(1 + inverseShape) +
        inverseShape * Math.log(rate.rate) +
        lgamma(rate.shape - inverseShape) -
        lgamma(rate.shape);
      total += weight * Math.exp(logMean);
    }
    return total;
  }

  // The lifetime quantile, found by inverting the monotone mixture CDF with a
  // bracketed bisection.
  quantile(p: number): number {
    invariant(
      p >= 0 && p < 1,
      "INVALID_CONFIG",
      `Quantile probability must lie in [0, 1), received ${p}.`,
    );
    if (p === 0) return 0;
    let hi = 1;
    let guard = 0;
    while (this.cdf(hi) < p && guard < 200) {
      hi *= 2;
      guard += 1;
    }
    let lo = 0;
    for (let i = 0; i < 200; i += 1) {
      const mid = (lo + hi) / 2;
      if (this.cdf(mid) < p) lo = mid;
      else hi = mid;
      if (hi - lo < 1e-9 * Math.max(1, hi)) break;
    }
    return (lo + hi) / 2;
  }

  // Draw one lifetime: pick a shape component by its weight, draw the rate from
  // that component's Gamma posterior, then draw a Weibull lifetime whose scale is
  // the rate raised to the minus-one-over-shape power.
  sample(rnd: RandomSource): number {
    const weights = this.components.map((component) => component.weight);
    const index = sampleCategorical(rnd, weights);
    const component = this.components[index] as WeibullComponent;
    const lambda = component.rate.sample(rnd);
    const scale = lambda ** (-1 / component.shape);
    return sampleWeibull(rnd, component.shape, scale);
  }

  // Posterior mean of the shape parameter, a reading of where the lifetime sits
  // between infant mortality (< 1), memoryless (= 1), and wear-out (> 1).
  shapePosteriorMean(): number {
    let total = 0;
    for (const { shape, weight } of this.components) total += weight * shape;
    return total;
  }

  // The maximum a posteriori shape on the grid.
  shapeMode(): number {
    let best = this.components[0] as WeibullComponent;
    for (const component of this.components) if (component.weight > best.weight) best = component;
    return best.shape;
  }

  // Equal-tailed credible interval on the shape, read off the cumulative grid
  // weights.
  shapeCredibleInterval(mass = 0.95): CredibleInterval {
    invariant(
      mass > 0 && mass < 1,
      "INVALID_CONFIG",
      `Credible mass must lie in (0, 1), received ${mass}.`,
    );
    const sorted = [...this.components].sort((a, b) => a.shape - b.shape);
    const tail = (1 - mass) / 2;
    const pick = (target: number): number => {
      let cumulative = 0;
      for (const component of sorted) {
        cumulative += component.weight;
        if (cumulative >= target) return component.shape;
      }
      return (sorted[sorted.length - 1] as WeibullComponent).shape;
    };
    return [pick(tail), pick(1 - tail)];
  }
}
