// Fit a survival model from a fleet's lifetime history and forecast the next
// failure. Run with: npx tsx examples/basic-forecast.ts
//
// The history here is simulated from a Weibull wear-out lifetime so the example
// is self-contained, but in practice the durations come from real telemetry.

import { analyze, mulberry32, sampleWeibull } from "../src/index.js";
import type { SurvivalObservation } from "../src/index.js";

const FLEET_SIZE = 400;
const TRUE_SHAPE = 2; // wear-out: the hazard rises with age
const TRUE_SCALE = 48; // characteristic life, in hours
const CENSOR_RATE = 0.2; // a fifth of the fleet is still running when observed
const CURRENT_AGE = 12; // the component we forecast has run twelve hours
const HORIZONS = [6, 24, 72]; // report failure probability over these windows

function simulateFleet(): SurvivalObservation[] {
  const rnd = mulberry32(20260623);
  const observations: SurvivalObservation[] = [];
  for (let i = 0; i < FLEET_SIZE; i += 1) {
    const lifetime = sampleWeibull(rnd, TRUE_SHAPE, TRUE_SCALE);
    const censored = rnd() < CENSOR_RATE;
    observations.push({ duration: censored ? lifetime * rnd() : lifetime, censored });
  }
  return observations;
}

const result = analyze({ observations: simulateFleet(), age: CURRENT_AGE, horizons: HORIZONS });

console.log(`Selected model: ${result.model}`);
console.log(`Observed failures: ${result.failures} over exposure ${result.exposure.toFixed(1)} hours`);
console.log(`Mean time to failure: ${result.meanTimeToFailure.toFixed(2)} hours`);
if (result.shapePosteriorMean !== undefined) {
  console.log(`Posterior mean Weibull shape: ${result.shapePosteriorMean.toFixed(2)}`);
}
console.log(`\nForecast for a component aged ${result.forecast.age} hours:`);
console.log(`  Hazard now: ${result.forecast.hazard.toFixed(4)} per hour`);
console.log(`  Mean residual life: ${result.forecast.meanResidualLife.toFixed(2)} hours`);
console.log(`  Median residual life: ${result.forecast.medianResidualLife.toFixed(2)} hours`);
const [low, high] = result.forecast.residualLifeInterval;
console.log(`  Residual life 95% interval: ${low.toFixed(2)} to ${high.toFixed(2)} hours`);
for (const point of result.forecast.failureProbabilityByHorizon) {
  console.log(`  P(fail within next ${point.horizon} hours): ${(point.probability * 100).toFixed(1)}%`);
}
