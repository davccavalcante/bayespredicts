// Decide when to preemptively restart a component. Run with:
//   npx tsx examples/predictive-maintenance.ts
//
// Two policies are demonstrated against the same fitted model: a risk-threshold
// policy that acts on a service-level objective, and the cost-optimal policy
// that minimizes long-run expected cost per hour.

import { advise, fitWeibull, mulberry32, optimalRestartAge, sampleWeibull } from "../src/index.js";
import type { SurvivalObservation } from "../src/index.js";

const FLEET_SIZE = 600;
const TRUE_SHAPE = 2.5; // strong wear-out, so preemptive restarts can pay off
const TRUE_SCALE = 100; // characteristic life, in hours
const CURRENT_AGE = 60; // the component has already run sixty hours

const PLANNED_RESTART_COST = 1; // cost of a graceful, scheduled restart
const FAILURE_COST = 25; // cost of an unplanned failure in production

function simulateFleet(): SurvivalObservation[] {
  const rnd = mulberry32(424242);
  return Array.from({ length: FLEET_SIZE }, () => ({
    duration: sampleWeibull(rnd, TRUE_SHAPE, TRUE_SCALE),
    censored: false,
  }));
}

const model = fitWeibull(simulateFleet());

console.log("Risk-threshold policy (restart once failure probability over 8 hours exceeds 5%):");
const riskRecommendation = advise(
  model,
  { kind: "risk-threshold", maxFailureProbability: 0.05, window: 8 },
  { age: CURRENT_AGE },
);
console.log(`  Action: ${riskRecommendation.action}`);
console.log(`  Reason: ${riskRecommendation.reason}`);

console.log("\nCost-optimal policy (planned restart costs 1, an unplanned failure costs 25):");
const optimal = optimalRestartAge(model, PLANNED_RESTART_COST, FAILURE_COST);
console.log(`  Cost-optimal restart age: ${optimal.age.toFixed(1)} hours`);
console.log(`  Expected cost per hour at that age: ${optimal.costRate.toFixed(4)}`);
const costRecommendation = advise(
  model,
  { kind: "cost-optimal", plannedRestartCost: PLANNED_RESTART_COST, failureCost: FAILURE_COST },
  { age: CURRENT_AGE },
);
console.log(`  Action at age ${CURRENT_AGE}: ${costRecommendation.action}`);
console.log(`  Reason: ${costRecommendation.reason}`);
if (costRecommendation.nextReviewIn !== undefined) {
  console.log(`  Next review in: ${costRecommendation.nextReviewIn.toFixed(1)} hours`);
}
