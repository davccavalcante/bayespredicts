import { describe, expect, it } from "vitest";
import { DEFAULT_GAMMA_PRIOR, GammaPosterior } from "../src/gamma/index.js";
import { mulberry32 } from "../src/rng.js";

describe("GammaPosterior", () => {
  it("folds data into the conjugate posterior", () => {
    const posterior = GammaPosterior.fromPrior(DEFAULT_GAMMA_PRIOR, 5, 10);
    expect(posterior.shape).toBe(6);
    expect(posterior.rate).toBe(10);
    expect(posterior.mean).toBeCloseTo(0.6, 10);
    expect(posterior.variance).toBeCloseTo(6 / 100, 10);
    expect(posterior.mode).toBeCloseTo(0.5, 10);
  });

  it("reports a mode of zero when the shape is below one", () => {
    expect(new GammaPosterior(0.5, 2).mode).toBe(0);
  });

  it("inverts the CDF with the quantile", () => {
    const posterior = new GammaPosterior(4, 2);
    for (const q of [0.1, 0.5, 0.95]) {
      expect(posterior.cdf(posterior.quantile(q))).toBeCloseTo(q, 6);
    }
  });

  it("produces an ordered credible interval around the mean", () => {
    const posterior = new GammaPosterior(10, 5);
    const [low, high] = posterior.credibleInterval(0.95);
    expect(low).toBeLessThan(posterior.mean);
    expect(high).toBeGreaterThan(posterior.mean);
  });

  it("samples with the right mean", () => {
    const posterior = new GammaPosterior(6, 3);
    const rnd = mulberry32(11);
    let total = 0;
    const n = 20000;
    for (let i = 0; i < n; i += 1) total += posterior.sample(rnd);
    expect(total / n).toBeCloseTo(2, 0);
  });

  it("evaluates the density across the boundary", () => {
    expect(new GammaPosterior(2, 1).pdf(-1)).toBe(0);
    expect(new GammaPosterior(2, 1).pdf(1)).toBeGreaterThan(0);
    expect(new GammaPosterior(0.5, 1).pdf(0)).toBe(Number.POSITIVE_INFINITY);
    expect(new GammaPosterior(1, 2).pdf(0)).toBe(2);
    expect(new GammaPosterior(3, 1).pdf(0)).toBe(0);
  });

  it("rejects improper parameters and configuration", () => {
    expect(() => new GammaPosterior(0, 1)).toThrow();
    expect(() => new GammaPosterior(1, 0)).toThrow();
    expect(() => GammaPosterior.fromPrior({ shape: -1, rate: 0 }, 1, 1)).toThrow();
    expect(() => GammaPosterior.fromPrior(DEFAULT_GAMMA_PRIOR, -1, 1)).toThrow();
    expect(() => new GammaPosterior(2, 1).credibleInterval(1)).toThrow();
  });
});
