// Per-cohort survival. Fleets are not uniform: one model version, hardware
// batch, or region can fail far sooner than the rest, and a fleet-wide average
// hides it. This module fits a survival posterior per cohort, pools every cohort
// into a fleet baseline, ranks cohorts worst-first by mean time to failure, and
// flags the cohorts that are meaningfully shorter-lived than the fleet, so a
// regressing batch is surfaced rather than averaged away.

import { invariant } from "../errors.js";
import { fitSurvival, type SurvivalConfig } from "../survival/index.js";
import type { CohortId, SurvivalObservation, SurvivalPosterior } from "../types.js";

// The label used for the pooled fleet baseline.
export const FLEET_COHORT: CohortId = "__fleet__";

export interface CohortSummary {
  readonly cohort: CohortId;
  readonly observations: number;
  readonly failures: number;
  readonly model: "exponential" | "weibull";
  readonly meanTimeToFailure: number;
  readonly posterior: SurvivalPosterior;
}

export interface CompareOptions extends SurvivalConfig {
  // A cohort is a regression when its mean time to failure falls below the fleet
  // baseline by more than this fraction. Defaults to 0.25 (25% shorter-lived).
  readonly regressionTolerance?: number;
  // Cohorts smaller than this are fitted and ranked but never flagged as
  // regressions, since a handful of observations is too thin to act on.
  // Defaults to 1.
  readonly minObservations?: number;
}

function summarize(
  cohort: CohortId,
  observations: readonly SurvivalObservation[],
  config: SurvivalConfig,
): CohortSummary {
  invariant(
    observations.length > 0,
    "INVALID_OBSERVATION",
    `Cohort ${cohort} has no observations.`,
  );
  const fit = fitSurvival(observations, config);
  let failures = 0;
  for (const observation of observations) if (!observation.censored) failures += 1;
  return {
    cohort,
    observations: observations.length,
    failures,
    model: fit.model,
    meanTimeToFailure: fit.posterior.meanTimeToFailure(),
    posterior: fit.posterior,
  };
}

// Fit one survival posterior per cohort.
export function fitCohorts(
  grouped: ReadonlyMap<CohortId, readonly SurvivalObservation[]>,
  config: SurvivalConfig = {},
): CohortSummary[] {
  const summaries: CohortSummary[] = [];
  for (const [cohort, observations] of grouped) {
    summaries.push(summarize(cohort, observations, config));
  }
  return summaries;
}

// Rank cohorts worst-first by mean time to failure. Finite, shorter lifetimes
// sort ahead of longer ones; cohorts with no observed failures (an infinite mean)
// sort last, since nothing yet marks them as risky.
export function rankByReliability(summaries: readonly CohortSummary[]): CohortSummary[] {
  return [...summaries].sort((a, b) => {
    const left = Number.isFinite(a.meanTimeToFailure)
      ? a.meanTimeToFailure
      : Number.POSITIVE_INFINITY;
    const right = Number.isFinite(b.meanTimeToFailure)
      ? b.meanTimeToFailure
      : Number.POSITIVE_INFINITY;
    return left - right;
  });
}

export interface FleetComparison {
  // The pooled baseline across every cohort.
  readonly fleet: CohortSummary;
  // All cohorts, ranked worst-first by mean time to failure.
  readonly cohorts: readonly CohortSummary[];
  // Cohorts meaningfully shorter-lived than the fleet baseline.
  readonly regressions: readonly CohortSummary[];
}

// Fit every cohort and the pooled fleet, rank the cohorts, and flag regressions.
export function compareCohorts(
  grouped: ReadonlyMap<CohortId, readonly SurvivalObservation[]>,
  options: CompareOptions = {},
): FleetComparison {
  invariant(grouped.size > 0, "INVALID_OBSERVATION", "At least one cohort is required.");
  const tolerance = options.regressionTolerance ?? 0.25;
  invariant(
    tolerance >= 0 && tolerance < 1,
    "INVALID_CONFIG",
    `regressionTolerance must lie in [0, 1), received ${tolerance}.`,
  );
  const minObservations = options.minObservations ?? 1;

  const config: SurvivalConfig = {};
  if (options.model !== undefined)
    (config as { model: SurvivalConfig["model"] }).model = options.model;
  if (options.exponential !== undefined) {
    (config as { exponential: SurvivalConfig["exponential"] }).exponential = options.exponential;
  }
  if (options.weibull !== undefined) {
    (config as { weibull: SurvivalConfig["weibull"] }).weibull = options.weibull;
  }

  const cohorts = rankByReliability(fitCohorts(grouped, config));

  const pooled: SurvivalObservation[] = [];
  for (const observations of grouped.values()) pooled.push(...observations);
  const fleet = summarize(FLEET_COHORT, pooled, config);

  const regressions: CohortSummary[] = [];
  if (Number.isFinite(fleet.meanTimeToFailure)) {
    const floor = fleet.meanTimeToFailure * (1 - tolerance);
    for (const cohort of cohorts) {
      if (cohort.observations < minObservations) continue;
      if (Number.isFinite(cohort.meanTimeToFailure) && cohort.meanTimeToFailure < floor) {
        regressions.push(cohort);
      }
    }
  }

  return { fleet, cohorts, regressions };
}
