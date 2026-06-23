import { describe, expect, it } from "vitest";
import {
  conditionalSurvival,
  failureProbability,
  forecast,
  hazardAt,
  meanResidualLife,
  residualLifeInterval,
  sampleResidualLife,
  survivalProbability,
  timeToFailureProbability,
} from "../src/predict/index.js";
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

describe("conditional prediction on an exponential", () => {
  const model = fitExponential(exponential(0.5, 5000, 1));

  it("is nearly memoryless: residual life barely depends on age", () => {
    expect(meanResidualLife(model, { age: 0 })).toBeCloseTo(
      meanResidualLife(model, { age: 10 }),
      1,
    );
  });

  it("has conditional survival that barely depends on age", () => {
    expect(conditionalSurvival(model, 0, 2)).toBeCloseTo(conditionalSurvival(model, 10, 2), 2);
  });

  it("has failure probability rising with the horizon", () => {
    expect(failureProbability(model, 5)).toBeGreaterThan(failureProbability(model, 1));
  });

  it("has survival probability complementary to failure probability", () => {
    expect(survivalProbability(model, 3) + failureProbability(model, 3)).toBeCloseTo(1, 10);
  });

  it("inverts the conditional CDF through the time-to-probability", () => {
    const t = timeToFailureProbability(model, 0.3, { age: 2 });
    expect(conditionalSurvival(model, 2, t)).toBeCloseTo(0.7, 3);
  });
});

describe("conditional prediction on a weibull", () => {
  const model = fitWeibull(weibull(2.5, 10, 2000, 2));

  it("ages: residual life shrinks with age for wear-out", () => {
    expect(meanResidualLife(model, { age: 12 })).toBeLessThan(meanResidualLife(model, { age: 0 }));
  });

  it("has a hazard that increases with age", () => {
    expect(hazardAt(model, 12)).toBeGreaterThan(hazardAt(model, 2));
  });

  it("orders the residual-life interval around the median", () => {
    const median = timeToFailureProbability(model, 0.5, { age: 3 });
    const [low, high] = residualLifeInterval(model, 0.95, { age: 3 });
    expect(low).toBeLessThanOrEqual(median);
    expect(high).toBeGreaterThanOrEqual(median);
  });

  it("samples a finite, positive residual life", () => {
    const residual = sampleResidualLife(model, mulberry32(7), { age: 1 });
    expect(residual).toBeGreaterThan(0);
    expect(Number.isFinite(residual)).toBe(true);
  });

  it("assembles a forecast over several horizons", () => {
    const report = forecast(model, { age: 2, horizons: [1, 3, 5] });
    expect(report.failureProbabilityByHorizon.length).toBe(3);
    expect(report.age).toBe(2);
  });
});

describe("validation", () => {
  const model = fitExponential(exponential(0.5, 200, 9));

  it("rejects bad ages and probabilities", () => {
    expect(() => failureProbability(model, 1, { age: -1 })).toThrow();
    expect(() => timeToFailureProbability(model, 1)).toThrow();
    expect(() => conditionalSurvival(model, 0, -1)).toThrow();
    expect(() => residualLifeInterval(model, 1.5)).toThrow();
  });

  it("returns zero time at probability zero", () => {
    expect(timeToFailureProbability(model, 0)).toBe(0);
  });
});
