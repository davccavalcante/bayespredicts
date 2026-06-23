// The restart advisor. Knowing when a component will probably fail is only half
// of predictive maintenance; the other half is deciding whether to act now. Two
// policies are offered. The risk-threshold policy restarts once the chance of
// failing in the next window, or the instantaneous hazard, crosses a limit, the
// natural rule for a service-level objective. The cost-optimal policy implements
// the classic age-replacement model: it finds the restart age that minimizes the
// long-run expected cost per unit time, trading the cost of a planned restart
// against the larger cost of an unplanned failure. For a constant-hazard
// (memoryless) lifetime the optimum is to run to failure, which the model yields
// on its own.

import { invariant } from "../errors.js";
import { failureProbability, hazardAt } from "../predict/index.js";
import type { SurvivalPosterior } from "../types.js";

// Restart when the windowed failure probability or the hazard crosses a limit.
export interface RiskThresholdPolicy {
  readonly kind: "risk-threshold";
  // Restart once the probability of failing within `window` exceeds this.
  readonly maxFailureProbability: number;
  // The look-ahead window the failure probability is measured over.
  readonly window: number;
  // Optionally also restart once the instantaneous hazard exceeds this.
  readonly maxHazard?: number;
  // How long to wait before the next review while monitoring. Defaults to the
  // window.
  readonly reviewInterval?: number;
}

// Restart at the age that minimizes long-run expected cost per unit time.
export interface CostOptimalPolicy {
  readonly kind: "cost-optimal";
  // Cost of a planned, preemptive restart.
  readonly plannedRestartCost: number;
  // Cost of an unplanned failure, which must exceed the planned restart cost for
  // preemptive restarts to ever pay off.
  readonly failureCost: number;
}

export type MaintenancePolicy = RiskThresholdPolicy | CostOptimalPolicy;

export interface AdviseOptions {
  // The component's current age. Defaults to 0.
  readonly age?: number;
}

export interface Recommendation {
  readonly action: "restart-now" | "monitor";
  readonly reason: string;
  readonly currentAge: number;
  // Time to wait before re-evaluating, when monitoring.
  readonly nextReviewIn?: number;
  // Risk-threshold diagnostics.
  readonly failureProbability?: number;
  readonly hazard?: number;
  // Cost-optimal diagnostics.
  readonly optimalRestartAge?: number;
  readonly expectedCostRate?: number;
}

function readAge(options: AdviseOptions | undefined): number {
  const age = options?.age ?? 0;
  invariant(
    Number.isFinite(age) && age >= 0,
    "INVALID_CONFIG",
    `Age must be a finite non-negative number, received ${age}.`,
  );
  return age;
}

// Integral of survival from 0 to `upper` by the composite trapezoidal rule, the
// expected time spent in a cycle that ends at the earlier of failure or `upper`.
function integrateSurvival(posterior: SurvivalPosterior, upper: number, steps = 1024): number {
  if (upper <= 0) return 0;
  const h = upper / steps;
  let integral = 0.5 * (posterior.survival(0) + posterior.survival(upper));
  for (let i = 1; i < steps; i += 1) integral += posterior.survival(i * h);
  return integral * h;
}

// Long-run expected cost per unit time for replacing at age `tau` under the
// age-replacement model: [Cf - (Cf - Cp) S(tau)] / integral of S over [0, tau].
export function expectedCostRate(
  posterior: SurvivalPosterior,
  tau: number,
  plannedRestartCost: number,
  failureCost: number,
): number {
  invariant(tau > 0, "INVALID_CONFIG", `Restart age must be positive, received ${tau}.`);
  const cycleLength = integrateSurvival(posterior, tau);
  if (cycleLength <= 0) return Number.POSITIVE_INFINITY;
  const survival = posterior.survival(tau);
  const expectedCost = failureCost - (failureCost - plannedRestartCost) * survival;
  return expectedCost / cycleLength;
}

export interface OptimalRestart {
  // The cost-minimizing restart age, Infinity when running to failure is best.
  readonly age: number;
  // The expected cost per unit time at that age (the run-to-failure rate when
  // the age is Infinity).
  readonly costRate: number;
}

// Find the restart age that minimizes the expected cost rate. A coarse grid
// locates the basin, then a golden-section search refines an interior minimum.
// When the minimum sits at the search boundary the hazard is not increasing
// enough to justify preemptive restarts and the policy is to run to failure.
export function optimalRestartAge(
  posterior: SurvivalPosterior,
  plannedRestartCost: number,
  failureCost: number,
): OptimalRestart {
  invariant(
    Number.isFinite(plannedRestartCost) && plannedRestartCost > 0,
    "INVALID_CONFIG",
    `Planned restart cost must be a finite positive number, received ${plannedRestartCost}.`,
  );
  invariant(
    Number.isFinite(failureCost) && failureCost > 0,
    "INVALID_CONFIG",
    `Failure cost must be a finite positive number, received ${failureCost}.`,
  );
  const mtbf = posterior.meanTimeToFailure();
  const runToFailureRate = Number.isFinite(mtbf) && mtbf > 0 ? failureCost / mtbf : 0;

  // Preemptive restarts never help unless an unplanned failure costs more.
  if (failureCost <= plannedRestartCost) {
    return { age: Number.POSITIVE_INFINITY, costRate: runToFailureRate };
  }

  const horizon = posterior.quantile(0.999);
  if (!Number.isFinite(horizon) || horizon <= 0) {
    return { age: Number.POSITIVE_INFINITY, costRate: runToFailureRate };
  }

  const gridSize = 256;
  let bestAge = horizon;
  let bestRate = Number.POSITIVE_INFINITY;
  let bestIndex = gridSize;
  for (let i = 1; i <= gridSize; i += 1) {
    const tau = (horizon * i) / gridSize;
    const rate = expectedCostRate(posterior, tau, plannedRestartCost, failureCost);
    if (rate < bestRate) {
      bestRate = rate;
      bestAge = tau;
      bestIndex = i;
    }
  }

  // A minimum at the far boundary means the cost rate is still falling: run to
  // failure rather than restart inside the observable range.
  if (bestIndex >= gridSize) {
    return { age: Number.POSITIVE_INFINITY, costRate: runToFailureRate };
  }

  // Golden-section refinement within the bracketing grid cells.
  const step = horizon / gridSize;
  let lo = Math.max(step * 1e-3, bestAge - step);
  let hi = bestAge + step;
  const invPhi = (Math.sqrt(5) - 1) / 2;
  let c = hi - invPhi * (hi - lo);
  let d = lo + invPhi * (hi - lo);
  let fc = expectedCostRate(posterior, c, plannedRestartCost, failureCost);
  let fd = expectedCostRate(posterior, d, plannedRestartCost, failureCost);
  for (let i = 0; i < 100 && hi - lo > 1e-7 * Math.max(1, hi); i += 1) {
    if (fc < fd) {
      hi = d;
      d = c;
      fd = fc;
      c = hi - invPhi * (hi - lo);
      fc = expectedCostRate(posterior, c, plannedRestartCost, failureCost);
    } else {
      lo = c;
      c = d;
      fc = fd;
      d = lo + invPhi * (hi - lo);
      fd = expectedCostRate(posterior, d, plannedRestartCost, failureCost);
    }
  }
  const age = (lo + hi) / 2;
  const costRate = expectedCostRate(posterior, age, plannedRestartCost, failureCost);
  // Guard: if running to failure is actually cheaper, prefer it.
  if (runToFailureRate > 0 && runToFailureRate <= costRate) {
    return { age: Number.POSITIVE_INFINITY, costRate: runToFailureRate };
  }
  return { age, costRate };
}

function adviseRiskThreshold(
  posterior: SurvivalPosterior,
  policy: RiskThresholdPolicy,
  age: number,
): Recommendation {
  invariant(
    policy.maxFailureProbability > 0 && policy.maxFailureProbability < 1,
    "INVALID_CONFIG",
    `maxFailureProbability must lie in (0, 1), received ${policy.maxFailureProbability}.`,
  );
  invariant(
    policy.window > 0,
    "INVALID_CONFIG",
    `window must be positive, received ${policy.window}.`,
  );
  const probability = failureProbability(posterior, policy.window, { age });
  const hazard = hazardAt(posterior, age);
  if (probability > policy.maxFailureProbability) {
    return {
      action: "restart-now",
      reason: `Failure probability ${probability.toFixed(4)} within the next ${policy.window} exceeds the limit ${policy.maxFailureProbability}.`,
      currentAge: age,
      failureProbability: probability,
      hazard,
    };
  }
  if (policy.maxHazard !== undefined && hazard > policy.maxHazard) {
    return {
      action: "restart-now",
      reason: `Hazard ${hazard.toFixed(6)} exceeds the limit ${policy.maxHazard}.`,
      currentAge: age,
      failureProbability: probability,
      hazard,
    };
  }
  const reviewInterval = policy.reviewInterval ?? policy.window;
  return {
    action: "monitor",
    reason: `Failure probability ${probability.toFixed(4)} within the next ${policy.window} is within the limit ${policy.maxFailureProbability}.`,
    currentAge: age,
    failureProbability: probability,
    hazard,
    nextReviewIn: reviewInterval,
  };
}

function adviseCostOptimal(
  posterior: SurvivalPosterior,
  policy: CostOptimalPolicy,
  age: number,
): Recommendation {
  const optimal = optimalRestartAge(posterior, policy.plannedRestartCost, policy.failureCost);
  if (!Number.isFinite(optimal.age)) {
    return {
      action: "monitor",
      reason:
        "The lifetime shows no increasing wear-out within the observable range, so running to failure minimizes cost.",
      currentAge: age,
      optimalRestartAge: optimal.age,
      expectedCostRate: optimal.costRate,
    };
  }
  if (age >= optimal.age) {
    return {
      action: "restart-now",
      reason: `Current age ${age} has reached the cost-optimal restart age ${optimal.age.toFixed(3)}.`,
      currentAge: age,
      optimalRestartAge: optimal.age,
      expectedCostRate: optimal.costRate,
    };
  }
  return {
    action: "monitor",
    reason: `Cost-optimal restart age is ${optimal.age.toFixed(3)}; the component has not reached it.`,
    currentAge: age,
    optimalRestartAge: optimal.age,
    expectedCostRate: optimal.costRate,
    nextReviewIn: optimal.age - age,
  };
}

// Apply a maintenance policy to a fitted posterior at the component's current
// age and return a restart recommendation.
export function advise(
  posterior: SurvivalPosterior,
  policy: MaintenancePolicy,
  options?: AdviseOptions,
): Recommendation {
  const age = readAge(options);
  if (policy.kind === "risk-threshold") return adviseRiskThreshold(posterior, policy, age);
  return adviseCostOptimal(posterior, policy, age);
}
