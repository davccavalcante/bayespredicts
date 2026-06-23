import { describe, expect, it } from "vitest";
import { ExponentialSurvival } from "../src/exponential/index.js";
import { mulberry32, sampleExponential } from "../src/rng.js";
import type { SurvivalObservation } from "../src/types.js";

function exponentialData(rate: number, n: number, seed: number): SurvivalObservation[] {
  const rnd = mulberry32(seed);
  return Array.from({ length: n }, () => ({
    duration: sampleExponential(rnd, rate),
    censored: false,
  }));
}

describe("ExponentialSurvival", () => {
  it("recovers the failure rate", () => {
    const model = ExponentialSurvival.fit(exponentialData(0.5, 5000, 1));
    expect(model.failures).toBe(5000);
    expect(model.rate.mean).toBeCloseTo(0.5, 1);
  });

  it("has a mean time to failure equal to exposure over failures under the default prior", () => {
    const model = ExponentialSurvival.fit(exponentialData(0.3, 1000, 2));
    expect(model.meanTimeToFailure()).toBeCloseTo(model.exposure / model.failures, 6);
  });

  it("has survival equal to the posterior mean of exp(-rate t)", () => {
    const model = ExponentialSurvival.fit(exponentialData(0.4, 800, 3));
    const rnd = mulberry32(99);
    const t = 2;
    let total = 0;
    const n = 40000;
    for (let i = 0; i < n; i += 1) total += Math.exp(-model.rate.sample(rnd) * t);
    expect(model.survival(t)).toBeCloseTo(total / n, 2);
    expect(model.survival(0)).toBe(1);
  });

  it("has a constant hazard equal to the mean rate", () => {
    const model = ExponentialSurvival.fit(exponentialData(0.5, 500, 4));
    expect(model.hazard(0)).toBeCloseTo(model.rate.mean, 10);
    expect(model.hazard(100)).toBeCloseTo(model.rate.mean, 10);
  });

  it("inverts the CDF with the quantile", () => {
    const model = ExponentialSurvival.fit(exponentialData(0.5, 500, 5));
    for (const p of [0.1, 0.5, 0.9]) expect(model.cdf(model.quantile(p))).toBeCloseTo(p, 4);
    expect(model.quantile(0)).toBe(0);
  });

  it("counts censored observations as exposure but not failures", () => {
    const data: SurvivalObservation[] = [
      { duration: 1, censored: false },
      { duration: 2, censored: true },
      { duration: 3, censored: false },
    ];
    const model = ExponentialSurvival.fit(data);
    expect(model.failures).toBe(2);
    expect(model.exposure).toBe(6);
  });

  it("returns an infinite mean when no failures are observed", () => {
    const model = ExponentialSurvival.fit([
      { duration: 5, censored: true },
      { duration: 7, censored: true },
    ]);
    expect(model.failures).toBe(0);
    expect(model.meanTimeToFailure()).toBe(Number.POSITIVE_INFINITY);
  });

  it("samples lifetimes with a mean near the mean time to failure", () => {
    const model = ExponentialSurvival.fit(exponentialData(0.5, 4000, 6));
    const rnd = mulberry32(123);
    let total = 0;
    const n = 40000;
    for (let i = 0; i < n; i += 1) total += model.sample(rnd);
    expect(total / n).toBeCloseTo(model.meanTimeToFailure(), 0);
  });

  it("rejects empty or degenerate input", () => {
    expect(() => ExponentialSurvival.fit([])).toThrow();
    expect(() => ExponentialSurvival.fit([{ duration: 0, censored: false }])).toThrow();
    expect(() => ExponentialSurvival.fit([{ duration: 0, censored: true }])).toThrow();
  });

  it("reports an ordered rate credible interval", () => {
    const model = ExponentialSurvival.fit(exponentialData(0.5, 1000, 7));
    const [low, high] = model.rateCredibleInterval();
    expect(low).toBeLessThan(model.rate.mean);
    expect(high).toBeGreaterThan(model.rate.mean);
  });
});
