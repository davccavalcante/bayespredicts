import { describe, expect, it } from "vitest";
import {
  betaCdf,
  betaln,
  betaQuantile,
  gammaCdf,
  gammaQuantile,
  lgamma,
  lowerRegularizedGamma,
  regularizedIncompleteBeta,
} from "../src/mathspecial.js";

describe("lgamma", () => {
  it("matches factorial identities", () => {
    expect(lgamma(1)).toBeCloseTo(0, 10);
    expect(lgamma(2)).toBeCloseTo(0, 10);
    expect(Math.exp(lgamma(5))).toBeCloseTo(24, 6);
    expect(lgamma(0.5)).toBeCloseTo(Math.log(Math.sqrt(Math.PI)), 10);
  });

  it("uses the reflection formula below one half", () => {
    expect(Math.exp(lgamma(0.2))).toBeCloseTo(4.5908437119, 5);
  });
});

describe("gammaCdf and gammaQuantile", () => {
  it("reduces to the exponential CDF at shape one", () => {
    expect(gammaCdf(1, 1, 1)).toBeCloseTo(1 - Math.exp(-1), 8);
    expect(gammaCdf(2, 1, 0.5)).toBeCloseTo(1 - Math.exp(-1), 8);
  });

  it("matches the shape-two closed form", () => {
    expect(gammaCdf(1, 2, 1)).toBeCloseTo(1 - 2 * Math.exp(-1), 8);
  });

  it("inverts through the quantile", () => {
    for (const p of [0.1, 0.5, 0.9]) {
      const x = gammaQuantile(p, 3, 0.7);
      expect(gammaCdf(x, 3, 0.7)).toBeCloseTo(p, 6);
    }
  });

  it("lowerRegularizedGamma equals the rate-one CDF", () => {
    expect(lowerRegularizedGamma(2, 1)).toBeCloseTo(gammaCdf(1, 2, 1), 10);
  });

  it("handles boundaries", () => {
    expect(gammaCdf(0, 2, 1)).toBe(0);
    expect(gammaCdf(-1, 2, 1)).toBe(0);
    expect(gammaQuantile(0, 2, 1)).toBe(0);
    expect(gammaQuantile(1, 2, 1)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("beta functions", () => {
  it("is symmetric at one half", () => {
    expect(regularizedIncompleteBeta(0.5, 3, 3)).toBeCloseTo(0.5, 8);
    expect(betaCdf(0.5, 2, 2)).toBeCloseTo(0.5, 8);
  });

  it("inverts through the quantile", () => {
    for (const p of [0.2, 0.5, 0.8]) {
      const x = betaQuantile(p, 2, 5);
      expect(betaCdf(x, 2, 5)).toBeCloseTo(p, 6);
    }
  });

  it("matches the log of the beta integral", () => {
    expect(betaln(1, 1)).toBeCloseTo(0, 10);
    expect(Math.exp(betaln(2, 3))).toBeCloseTo(1 / 12, 8);
  });

  it("handles boundaries", () => {
    expect(betaCdf(0, 2, 2)).toBe(0);
    expect(betaCdf(1, 2, 2)).toBe(1);
    expect(betaQuantile(0, 2, 2)).toBe(0);
    expect(betaQuantile(1, 2, 2)).toBe(1);
  });
});
