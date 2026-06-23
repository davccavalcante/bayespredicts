import { describe, expect, it } from "vitest";
import {
  compareCohorts,
  FLEET_COHORT,
  fitCohorts,
  rankByReliability,
} from "../src/cohort/index.js";
import { mulberry32, sampleExponential } from "../src/rng.js";
import type { CohortId, SurvivalObservation } from "../src/types.js";

function exponential(rate: number, n: number, seed: number): SurvivalObservation[] {
  const rnd = mulberry32(seed);
  return Array.from({ length: n }, () => ({
    duration: sampleExponential(rnd, rate),
    censored: false,
  }));
}

function grouped(): Map<CohortId, SurvivalObservation[]> {
  return new Map<CohortId, SurvivalObservation[]>([
    ["healthy", exponential(0.1, 400, 1)],
    ["failing", exponential(1, 400, 2)],
  ]);
}

describe("cohort comparison", () => {
  it("fits one posterior per cohort", () => {
    expect(fitCohorts(grouped()).length).toBe(2);
  });

  it("ranks the worst cohort first", () => {
    const ranked = rankByReliability(fitCohorts(grouped()));
    expect(ranked[0]?.cohort).toBe("failing");
  });

  it("flags the failing cohort as a regression against the fleet", () => {
    const comparison = compareCohorts(grouped());
    expect(comparison.fleet.cohort).toBe(FLEET_COHORT);
    expect(comparison.regressions.some((cohort) => cohort.cohort === "failing")).toBe(true);
    expect(comparison.regressions.some((cohort) => cohort.cohort === "healthy")).toBe(false);
  });

  it("respects a loose regression tolerance", () => {
    const comparison = compareCohorts(grouped(), { regressionTolerance: 0.99, minObservations: 1 });
    expect(comparison.cohorts.length).toBe(2);
    expect(comparison.regressions.length).toBe(0);
  });

  it("validates configuration", () => {
    expect(() => compareCohorts(grouped(), { regressionTolerance: 1 })).toThrow();
    expect(() => compareCohorts(new Map())).toThrow();
  });

  it("forwards the model choice", () => {
    expect(compareCohorts(grouped(), { model: "exponential" }).fleet.model).toBe("exponential");
  });
});
