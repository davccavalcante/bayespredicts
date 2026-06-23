import { describe, expect, it } from "vitest";
import { mulberry32, sampleExponential, sampleWeibull } from "../src/rng.js";
import type { SurvivalObservation } from "../src/types.js";
import { defaultShapeGrid, WeibullSurvival } from "../src/weibull/index.js";

function weibullData(shape: number, scale: number, n: number, seed: number): SurvivalObservation[] {
  const rnd = mulberry32(seed);
  return Array.from({ length: n }, () => ({
    duration: sampleWeibull(rnd, shape, scale),
    censored: false,
  }));
}

describe("defaultShapeGrid", () => {
  it("is increasing and spans the configured range", () => {
    const grid = defaultShapeGrid(50, 0.3, 5);
    expect(grid.length).toBe(50);
    expect(grid[0]).toBeCloseTo(0.3, 6);
    expect(grid[49]).toBeCloseTo(5, 6);
    for (let i = 1; i < grid.length; i += 1)
      expect(grid[i] as number).toBeGreaterThan(grid[i - 1] as number);
  });

  it("rejects bad bounds", () => {
    expect(() => defaultShapeGrid(1)).toThrow();
    expect(() => defaultShapeGrid(10, 5, 1)).toThrow();
  });
});

describe("WeibullSurvival", () => {
  it("recovers an increasing shape from wear-out data", () => {
    const model = WeibullSurvival.fit(weibullData(2, 10, 2000, 1));
    expect(model.shapePosteriorMean()).toBeCloseTo(2, 0);
    const [low, high] = model.shapeCredibleInterval();
    expect(low).toBeLessThan(high);
    expect(high).toBeGreaterThan(1);
  });

  it("recovers a shape near one from exponential data", () => {
    const rnd = mulberry32(2);
    const data = Array.from({ length: 2000 }, () => ({
      duration: sampleExponential(rnd, 0.2),
      censored: false,
    }));
    const model = WeibullSurvival.fit(data);
    expect(model.shapePosteriorMean()).toBeCloseTo(1, 0);
    const [low, high] = model.shapeCredibleInterval();
    expect(low).toBeLessThan(high);
    expect(low).toBeLessThan(1.2);
    expect(high).toBeGreaterThan(0.8);
  });

  it("has survival matching the Monte Carlo of its own samples", () => {
    const model = WeibullSurvival.fit(weibullData(2, 10, 1500, 3));
    const rnd = mulberry32(50);
    const t = 8;
    let above = 0;
    const n = 40000;
    for (let i = 0; i < n; i += 1) if (model.sample(rnd) > t) above += 1;
    expect(model.survival(t)).toBeCloseTo(above / n, 1);
    expect(model.survival(0)).toBe(1);
  });

  it("has a mean time to failure near the sample mean", () => {
    const model = WeibullSurvival.fit(weibullData(2, 10, 2000, 4));
    const rnd = mulberry32(60);
    let total = 0;
    const n = 40000;
    for (let i = 0; i < n; i += 1) total += model.sample(rnd);
    expect(model.meanTimeToFailure()).toBeCloseTo(total / n, 0);
  });

  it("inverts the CDF with the quantile", () => {
    const model = WeibullSurvival.fit(weibullData(2, 10, 1000, 5));
    for (const p of [0.1, 0.5, 0.9]) expect(model.cdf(model.quantile(p))).toBeCloseTo(p, 2);
    expect(model.quantile(0)).toBe(0);
  });

  it("has an increasing hazard for wear-out data", () => {
    const model = WeibullSurvival.fit(weibullData(2.5, 10, 2000, 6));
    expect(model.hazard(12)).toBeGreaterThan(model.hazard(4));
  });

  it("exposes a shape mode above one for wear-out", () => {
    const model = WeibullSurvival.fit(weibullData(2, 10, 1000, 7));
    expect(model.shapeMode()).toBeGreaterThan(1);
  });

  it("rejects empty input", () => {
    expect(() => WeibullSurvival.fit([])).toThrow();
  });
});
