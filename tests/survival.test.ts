import { describe, expect, it } from "vitest";
import { mulberry32, sampleExponential, sampleWeibull } from "../src/rng.js";
import { fitExponential, fitSurvival, fitWeibull } from "../src/survival/index.js";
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

describe("fitSurvival", () => {
  it("auto-selects the exponential for memoryless data", () => {
    expect(fitSurvival(exponential(0.3, 1500, 1)).model).toBe("exponential");
  });

  it("auto-selects the weibull for strong wear-out", () => {
    const fit = fitSurvival(weibull(3, 10, 1500, 2));
    expect(fit.model).toBe("weibull");
    expect(fit.shapePosteriorMean ?? 0).toBeGreaterThan(1.5);
  });

  it("respects an explicit model choice", () => {
    const data = exponential(0.3, 500, 3);
    expect(fitSurvival(data, { model: "weibull" }).model).toBe("weibull");
    expect(fitSurvival(data, { model: "exponential" }).model).toBe("exponential");
  });

  it("exposes shape diagnostics on the weibull path", () => {
    const fit = fitSurvival(weibull(3, 10, 800, 4), { model: "weibull" });
    expect(fit.shapeCredibleInterval).toBeDefined();
  });

  it("validates the auto credible mass", () => {
    expect(() => fitSurvival(exponential(0.3, 100, 5), { autoCredibleMass: 2 })).toThrow();
  });

  it("fitExponential and fitWeibull return their kinds", () => {
    const data = weibull(2, 5, 200, 6);
    expect(fitExponential(data).kind).toBe("exponential");
    expect(fitWeibull(data).kind).toBe("weibull");
  });
});
