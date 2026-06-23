import { describe, expect, it } from "vitest";
import {
  mulberry32,
  sampleBeta,
  sampleCategorical,
  sampleExponential,
  sampleGamma,
  sampleWeibull,
  standardNormal,
} from "../src/rng.js";

function mean(values: readonly number[]): number {
  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

describe("mulberry32", () => {
  it("is deterministic and within [0, 1)", () => {
    const first = mulberry32(42);
    const second = mulberry32(42);
    for (let i = 0; i < 100; i += 1) {
      const x = first();
      expect(x).toBe(second());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe("samplers", () => {
  it("exponential mean approximates one over rate", () => {
    const rnd = mulberry32(1);
    const values = Array.from({ length: 20000 }, () => sampleExponential(rnd, 0.5));
    expect(mean(values)).toBeCloseTo(2, 0);
  });

  it("exponential returns infinity for a non-positive rate", () => {
    expect(sampleExponential(mulberry32(1), 0)).toBe(Number.POSITIVE_INFINITY);
  });

  it("gamma mean approximates the shape at rate one", () => {
    const rnd = mulberry32(2);
    const values = Array.from({ length: 20000 }, () => sampleGamma(rnd, 3));
    expect(mean(values)).toBeCloseTo(3, 0);
  });

  it("gamma handles shapes below one", () => {
    const rnd = mulberry32(7);
    const values = Array.from({ length: 20000 }, () => sampleGamma(rnd, 0.5));
    expect(mean(values)).toBeCloseTo(0.5, 0);
  });

  it("weibull mean approximates scale times gamma(1 + 1/k)", () => {
    const rnd = mulberry32(3);
    const values = Array.from({ length: 20000 }, () => sampleWeibull(rnd, 2, 10));
    expect(mean(values)).toBeCloseTo((10 * Math.sqrt(Math.PI)) / 2, 0);
  });

  it("standard normal has a near-zero mean", () => {
    const rnd = mulberry32(4);
    const values = Array.from({ length: 20000 }, () => standardNormal(rnd));
    expect(Math.abs(mean(values))).toBeLessThan(0.05);
  });

  it("beta mean approximates a over (a + b)", () => {
    const rnd = mulberry32(5);
    const values = Array.from({ length: 20000 }, () => sampleBeta(rnd, 2, 3));
    expect(mean(values)).toBeCloseTo(0.4, 1);
  });

  it("categorical respects the weights", () => {
    const rnd = mulberry32(6);
    const counts = [0, 0, 0];
    for (let i = 0; i < 30000; i += 1) {
      const index = sampleCategorical(rnd, [1, 3, 6]);
      counts[index] = (counts[index] ?? 0) + 1;
    }
    expect((counts[2] ?? 0) / 30000).toBeCloseTo(0.6, 1);
    expect((counts[0] ?? 0) / 30000).toBeCloseTo(0.1, 1);
  });

  it("categorical handles degenerate weights", () => {
    expect(sampleCategorical(mulberry32(8), [0, 0])).toBe(0);
  });
});
