import { describe, expect, it } from "vitest";
import { mulberry32, sampleExponential, sampleWeibull } from "../src/rng.js";
import { fitExponential, fitWeibull } from "../src/survival/index.js";
import type { SurvivalObservation } from "../src/types.js";

// Simulation-based calibration. A correctly specified Bayesian posterior must be
// frequentist-calibrated under its own model: a credible interval at level p must
// contain the true parameter close to a fraction p of the time across repeated
// datasets. These tests measure that coverage empirically instead of asserting
// the word "calibrated", and they include a misspecified case so the failure of
// calibration under model mismatch is demonstrated rather than hidden.

const MASS = 0.9;
const SAMPLE_SIZE = 200;
const REPLICATIONS = 400;

describe("simulation-based calibration", () => {
  it("covers the true exponential rate near the nominal level", () => {
    let hits = 0;
    for (let r = 0; r < REPLICATIONS; r += 1) {
      const rnd = mulberry32(1000 + r);
      const trueRate = 0.05 + rnd() * 0.95;
      const data: SurvivalObservation[] = Array.from({ length: SAMPLE_SIZE }, () => ({
        duration: sampleExponential(rnd, trueRate),
        censored: false,
      }));
      const [low, high] = fitExponential(data).rateCredibleInterval(MASS);
      if (trueRate >= low && trueRate <= high) hits += 1;
    }
    const empirical = hits / REPLICATIONS;
    expect(empirical).toBeGreaterThan(0.85);
    expect(empirical).toBeLessThan(0.95);
  });

  it("covers the true Weibull shape near the nominal level", () => {
    let hits = 0;
    for (let r = 0; r < REPLICATIONS; r += 1) {
      const rnd = mulberry32(5000 + r);
      const trueShape = 0.8 + rnd() * 2.4;
      const trueScale = 10 + rnd() * 40;
      const data: SurvivalObservation[] = Array.from({ length: SAMPLE_SIZE }, () => ({
        duration: sampleWeibull(rnd, trueShape, trueScale),
        censored: false,
      }));
      const [low, high] = fitWeibull(data).shapeCredibleInterval(MASS);
      if (trueShape >= low && trueShape <= high) hits += 1;
    }
    const empirical = hits / REPLICATIONS;
    expect(empirical).toBeGreaterThan(0.82);
    expect(empirical).toBeLessThan(0.99);
  });

  it("does not silently read as calibrated under model misspecification", () => {
    let hits = 0;
    for (let r = 0; r < REPLICATIONS; r += 1) {
      const rnd = mulberry32(9000 + r);
      const data: SurvivalObservation[] = Array.from({ length: SAMPLE_SIZE }, () => ({
        duration: sampleWeibull(rnd, 3, 10),
        censored: false,
      }));
      const model = fitExponential(data);
      const held = sampleWeibull(rnd, 3, 10);
      const low = model.quantile((1 - MASS) / 2);
      const high = model.quantile(1 - (1 - MASS) / 2);
      if (held >= low && held <= high) hits += 1;
    }
    const empirical = hits / REPLICATIONS;
    // Fitting the memoryless model to concentrated wear-out data yields intervals
    // that are far too wide, so coverage runs well above nominal. The point is
    // that misspecification breaks calibration and must not pass as nominal.
    expect(empirical).toBeGreaterThan(0.97);
  });
});
