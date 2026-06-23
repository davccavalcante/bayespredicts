// Compare the reliability of cohorts and flag a regressing one. Run with:
//   npx tsx examples/cohort-comparison.ts
//
// A fleet runs two model versions. The newer version regresses: it fails sooner.
// A fleet-wide average would hide this; per-cohort survival surfaces it.

import { compareCohorts, mulberry32, sampleWeibull } from "../src/index.js";
import type { CohortId, SurvivalObservation } from "../src/index.js";

const COHORT_SIZE = 300;
const SHAPE = 2;
const STABLE_SCALE = 120; // version 1: characteristic life of 120 hours
const REGRESSED_SCALE = 70; // version 2: fails much sooner

function simulate(scale: number, seed: number): SurvivalObservation[] {
  const rnd = mulberry32(seed);
  return Array.from({ length: COHORT_SIZE }, () => ({
    duration: sampleWeibull(rnd, SHAPE, scale),
    censored: false,
  }));
}

const grouped = new Map<CohortId, SurvivalObservation[]>([
  ["model-v1", simulate(STABLE_SCALE, 1)],
  ["model-v2", simulate(REGRESSED_SCALE, 2)],
]);

const comparison = compareCohorts(grouped, { regressionTolerance: 0.2 });

console.log(`Fleet mean time to failure: ${comparison.fleet.meanTimeToFailure.toFixed(1)} hours\n`);
console.log("Cohorts, worst-first:");
for (const cohort of comparison.cohorts) {
  console.log(
    `  ${cohort.cohort}: MTBF ${cohort.meanTimeToFailure.toFixed(1)} hours, ` +
      `${cohort.failures} failures over ${cohort.observations} components (${cohort.model})`,
  );
}

if (comparison.regressions.length === 0) {
  console.log("\nNo cohort is regressing against the fleet.");
} else {
  console.log("\nRegressions detected:");
  for (const cohort of comparison.regressions) {
    console.log(`  ${cohort.cohort} is shorter-lived than the fleet baseline.`);
  }
}
