import { describe, expect, it } from "vitest";
import { advise, expectedCostRate, optimalRestartAge } from "../src/advisor/index.js";
import { mulberry32, sampleExponential, sampleWeibull } from "../src/rng.js";
import { fitExponential, fitWeibull } from "../src/survival/index.js";
import type { SurvivalObservation } from "../src/types.js";

function exponential(rate: number, n: number, seed: number): SurvivalObservation[] {
  const rnd = mulberry32(seed);
  return Array.from({ length: n }, () => ({
    duration: sampleExponential(rnd, rate),
    censored: false,
  }));
}

function weibull(shape: number, scale: number, n: number, seed: number): SurvivalObservation[] {
  const rnd = mulberry32(seed);
  return Array.from({ length: n }, () => ({
    duration: sampleWeibull(rnd, shape, scale),
    censored: false,
  }));
}

describe("cost-optimal policy", () => {
  it("finds a finite restart age for wear-out", () => {
    const optimal = optimalRestartAge(fitWeibull(weibull(3, 10, 2000, 1)), 1, 10);
    expect(Number.isFinite(optimal.age)).toBe(true);
    expect(optimal.age).toBeGreaterThan(0);
    expect(optimal.costRate).toBeGreaterThan(0);
  });

  it("recommends run-to-failure for a memoryless lifetime", () => {
    expect(optimalRestartAge(fitExponential(exponential(0.5, 2000, 2)), 1, 10).age).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it("recommends run-to-failure when failure is not costlier", () => {
    expect(optimalRestartAge(fitWeibull(weibull(3, 10, 1000, 3)), 5, 5).age).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it("restarts now once past the optimal age", () => {
    const model = fitWeibull(weibull(3, 10, 2000, 4));
    const optimal = optimalRestartAge(model, 1, 20);
    const recommendation = advise(
      model,
      { kind: "cost-optimal", plannedRestartCost: 1, failureCost: 20 },
      { age: optimal.age + 5 },
    );
    expect(recommendation.action).toBe("restart-now");
  });

  it("monitors below the optimal age", () => {
    const model = fitWeibull(weibull(3, 10, 2000, 5));
    const optimal = optimalRestartAge(model, 1, 20);
    const recommendation = advise(
      model,
      { kind: "cost-optimal", plannedRestartCost: 1, failureCost: 20 },
      { age: optimal.age / 2 },
    );
    expect(recommendation.action).toBe("monitor");
    expect(recommendation.nextReviewIn ?? 0).toBeGreaterThan(0);
  });

  it("monitors a memoryless lifetime under a cost-optimal policy", () => {
    const recommendation = advise(fitExponential(exponential(0.5, 1000, 6)), {
      kind: "cost-optimal",
      plannedRestartCost: 1,
      failureCost: 10,
    });
    expect(recommendation.action).toBe("monitor");
    expect(recommendation.optimalRestartAge).toBe(Number.POSITIVE_INFINITY);
  });

  it("rejects non-positive costs", () => {
    const model = fitWeibull(weibull(3, 10, 500, 7));
    expect(() => optimalRestartAge(model, 0, 10)).toThrow();
    expect(() => optimalRestartAge(model, 1, 0)).toThrow();
    expect(() => expectedCostRate(model, 0, 1, 10)).toThrow();
  });

  it("has a positive, finite cost rate mid-range", () => {
    const rate = expectedCostRate(fitWeibull(weibull(3, 10, 1000, 8)), 8, 1, 10);
    expect(rate).toBeGreaterThan(0);
    expect(Number.isFinite(rate)).toBe(true);
  });
});

describe("risk-threshold policy", () => {
  const model = fitWeibull(weibull(3, 10, 2000, 9));

  it("restarts now at a high age", () => {
    const recommendation = advise(
      model,
      { kind: "risk-threshold", maxFailureProbability: 0.1, window: 1 },
      { age: 20 },
    );
    expect(recommendation.action).toBe("restart-now");
  });

  it("monitors at a low age", () => {
    const recommendation = advise(
      model,
      { kind: "risk-threshold", maxFailureProbability: 0.5, window: 0.5 },
      { age: 0 },
    );
    expect(recommendation.action).toBe("monitor");
    expect(recommendation.nextReviewIn ?? 0).toBeGreaterThan(0);
  });

  it("restarts on a hazard threshold", () => {
    const recommendation = advise(
      model,
      { kind: "risk-threshold", maxFailureProbability: 0.99, window: 0.001, maxHazard: 0.0001 },
      { age: 15 },
    );
    expect(recommendation.action).toBe("restart-now");
  });

  it("rejects bad policy parameters", () => {
    expect(() =>
      advise(model, { kind: "risk-threshold", maxFailureProbability: 0, window: 1 }),
    ).toThrow();
    expect(() =>
      advise(model, { kind: "risk-threshold", maxFailureProbability: 0.5, window: 0 }),
    ).toThrow();
    expect(() =>
      advise(model, { kind: "risk-threshold", maxFailureProbability: 0.5, window: 1 }, { age: -1 }),
    ).toThrow();
  });
});
