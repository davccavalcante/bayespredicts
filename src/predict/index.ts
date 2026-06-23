// The prediction layer. A fitted posterior describes a lifetime from birth, but
// predictive maintenance asks a conditional question: given that a component has
// already run for some age without failing, how much longer will it last and how
// likely is a failure in the next window. Every function here conditions on the
// current age through S(age + t) / S(age), so a component that has already
// survived its risky infancy is judged on its remaining, not its original, risk.

import { invariant } from "../errors.js";
import type { CredibleInterval, RandomSource, SurvivalPosterior } from "../types.js";

export interface ConditionOptions {
  // Time the component has already survived without failing. Defaults to 0.
  readonly age?: number;
}

function readAge(options: ConditionOptions | undefined): number {
  const age = options?.age ?? 0;
  invariant(
    Number.isFinite(age) && age >= 0,
    "INVALID_CONFIG",
    `Age must be a finite non-negative number, received ${age}.`,
  );
  return age;
}

// Conditional survival: the probability of surviving a further `extra` time given
// survival to `age`. With age 0 this is the plain survival function.
export function conditionalSurvival(
  posterior: SurvivalPosterior,
  age: number,
  extra: number,
): number {
  invariant(extra >= 0, "INVALID_CONFIG", `Extra time must be non-negative, received ${extra}.`);
  const base = posterior.survival(age);
  if (base <= 0) return 0;
  return Math.min(1, posterior.survival(age + extra) / base);
}

// Probability the component survives the next `horizon` given its current age.
export function survivalProbability(
  posterior: SurvivalPosterior,
  horizon: number,
  options?: ConditionOptions,
): number {
  return conditionalSurvival(posterior, readAge(options), horizon);
}

// Probability the component fails within the next `horizon` given its current
// age. This is the headline number a maintenance scheduler acts on.
export function failureProbability(
  posterior: SurvivalPosterior,
  horizon: number,
  options?: ConditionOptions,
): number {
  return 1 - survivalProbability(posterior, horizon, options);
}

// The instantaneous hazard at the current age, the failure rate per unit time
// for a component that has reached this age.
export function hazardAt(posterior: SurvivalPosterior, age: number): number {
  invariant(age >= 0, "INVALID_CONFIG", `Age must be non-negative, received ${age}.`);
  return posterior.hazard(age);
}

// The remaining time at which the conditional probability of failure first
// reaches `p`. With p = 0.5 this is the median residual life; sweeping p traces
// the residual-life distribution. Solved by bisection on the monotone
// conditional CDF.
export function timeToFailureProbability(
  posterior: SurvivalPosterior,
  p: number,
  options?: ConditionOptions,
): number {
  invariant(
    p >= 0 && p < 1,
    "INVALID_CONFIG",
    `Failure probability must lie in [0, 1), received ${p}.`,
  );
  const age = readAge(options);
  if (p === 0) return 0;
  const target = 1 - p; // required conditional survival
  if (conditionalSurvival(posterior, age, Number.POSITIVE_INFINITY) > target) {
    // The component may never reach this failure probability (survival floors
    // above the target), which only happens in degenerate posteriors.
    return Number.POSITIVE_INFINITY;
  }
  let hi = 1;
  let guard = 0;
  while (conditionalSurvival(posterior, age, hi) > target && guard < 200) {
    hi *= 2;
    guard += 1;
  }
  if (guard >= 200 && conditionalSurvival(posterior, age, hi) > target) {
    return Number.POSITIVE_INFINITY;
  }
  let lo = 0;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    if (conditionalSurvival(posterior, age, mid) > target) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-9 * Math.max(1, hi)) break;
  }
  return (lo + hi) / 2;
}

// Mean residual life: the expected remaining lifetime given survival to `age`,
// the integral of conditional survival over the remaining horizon. Returns
// Infinity when the underlying mean is not finite.
export function meanResidualLife(posterior: SurvivalPosterior, options?: ConditionOptions): number {
  const age = readAge(options);
  const base = posterior.survival(age);
  if (base <= 0) return 0;
  if (!Number.isFinite(posterior.meanTimeToFailure())) return Number.POSITIVE_INFINITY;
  // Integrate conditional survival from 0 until it becomes negligible, doubling
  // the upper bound first, then applying the composite trapezoidal rule.
  let upper = Math.max(1, posterior.meanTimeToFailure());
  let guard = 0;
  while (conditionalSurvival(posterior, age, upper) > 1e-6 && guard < 60) {
    upper *= 2;
    guard += 1;
  }
  const steps = 2048;
  const h = upper / steps;
  let integral =
    0.5 * (conditionalSurvival(posterior, age, 0) + conditionalSurvival(posterior, age, upper));
  for (let i = 1; i < steps; i += 1) {
    integral += conditionalSurvival(posterior, age, i * h);
  }
  return integral * h;
}

// Equal-tailed credible interval on the residual life, read from the conditional
// lifetime quantiles.
export function residualLifeInterval(
  posterior: SurvivalPosterior,
  mass = 0.95,
  options?: ConditionOptions,
): CredibleInterval {
  invariant(
    mass > 0 && mass < 1,
    "INVALID_CONFIG",
    `Credible mass must lie in (0, 1), received ${mass}.`,
  );
  const tail = (1 - mass) / 2;
  return [
    timeToFailureProbability(posterior, tail, options),
    timeToFailureProbability(posterior, 1 - tail, options),
  ];
}

// Draw one residual lifetime by inverse-transform sampling of the conditional
// lifetime distribution, exact and rejection-free at any age.
export function sampleResidualLife(
  posterior: SurvivalPosterior,
  rnd: RandomSource,
  options?: ConditionOptions,
): number {
  let u = rnd();
  while (u <= 0 || u >= 1) u = rnd();
  return timeToFailureProbability(posterior, u, options);
}

// A structured forecast at the current age: the residual-life summary, the
// hazard, and the failure probability at each requested horizon.
export interface Forecast {
  readonly age: number;
  readonly hazard: number;
  readonly meanResidualLife: number;
  readonly medianResidualLife: number;
  readonly residualLifeInterval: CredibleInterval;
  readonly failureProbabilityByHorizon: ReadonlyArray<{ horizon: number; probability: number }>;
}

export interface ForecastOptions extends ConditionOptions {
  // Horizons (remaining time windows) to report failure probability for.
  readonly horizons: readonly number[];
  // Credible mass for the residual-life interval. Defaults to 0.95.
  readonly credibleMass?: number;
}

// Assemble a complete forecast for one component at its current age.
export function forecast(posterior: SurvivalPosterior, options: ForecastOptions): Forecast {
  const age = readAge(options);
  const mass = options.credibleMass ?? 0.95;
  const failureProbabilityByHorizon = options.horizons.map((horizon) => ({
    horizon,
    probability: failureProbability(posterior, horizon, { age }),
  }));
  return {
    age,
    hazard: hazardAt(posterior, age),
    meanResidualLife: meanResidualLife(posterior, { age }),
    medianResidualLife: timeToFailureProbability(posterior, 0.5, { age }),
    residualLifeInterval: residualLifeInterval(posterior, mass, { age }),
    failureProbabilityByHorizon,
  };
}
