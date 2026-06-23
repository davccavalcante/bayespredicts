// Value benchmark: does the BayesPredicts restart advisor actually beat naive
// restart policies, or is calibrated math without a payoff? Run, after a build,
// with: node --import tsx benchmark/restart-policy.ts
//
// Honest methodology, against the compiled dist. A fleet has a true wear-out
// lifetime the policy never sees. The advisor fits its model from a finite
// warm-up sample, so the restart age it picks carries real estimation noise, not
// the true parameters. Every policy is then scored against the true lifetime
// distribution by Monte Carlo over many renewal cycles, reporting long-run cost
// per unit time, unplanned failures per unit time, and restarts per unit time.
// The advisor chooses its age from the noisy fit; the naive policies use fixed
// heuristics; run-to-failure never restarts. The number that matters is the cost
// reduction of the advisor against each baseline, computed from real execution.

import { fitWeibull, mulberry32, optimalRestartAge, sampleWeibull } from "../dist/index.js";

const TRUE_SHAPE = 2.5; // wear-out: the hazard rises with age
const TRUE_SCALE = 100; // characteristic life, in hours
const PLANNED_COST = 1; // cost of a graceful, scheduled restart
const FAILURE_COST = 25; // cost of an unplanned failure in production
const WARMUP_SAMPLE = 500; // history the advisor fits its model on
const CYCLES = 400000; // renewal cycles per policy when scoring against the truth

function trueLifetime(rnd: () => number): number {
  return sampleWeibull(rnd, TRUE_SHAPE, TRUE_SCALE);
}

interface Score {
  readonly costRate: number;
  readonly failureRate: number;
  readonly restartRate: number;
}

// Long-run cost, failure, and restart rates for replacing at age tau, scored
// against the true lifetime distribution by simulating renewal cycles.
function score(tau: number, seed: number): Score {
  const rnd = mulberry32(seed);
  let totalCost = 0;
  let totalTime = 0;
  let failures = 0;
  let restarts = 0;
  for (let i = 0; i < CYCLES; i += 1) {
    const life = trueLifetime(rnd);
    if (life < tau) {
      totalCost += FAILURE_COST;
      totalTime += life;
      failures += 1;
    } else {
      totalCost += PLANNED_COST;
      totalTime += tau;
      restarts += 1;
    }
  }
  return { costRate: totalCost / totalTime, failureRate: failures / totalTime, restartRate: restarts / totalTime };
}

// Warm-up: fit the model from a finite sample, so the policy uses estimated, not
// true, parameters.
const warmupRnd = mulberry32(1);
const history = Array.from({ length: WARMUP_SAMPLE }, () => ({ duration: trueLifetime(warmupRnd), censored: false }));
const fitted = fitWeibull(history);
const fittedMtbf = fitted.meanTimeToFailure();
const advisorAge = optimalRestartAge(fitted, PLANNED_COST, FAILURE_COST).age;

const policies = [
  { name: "Cost-optimal advisor", tau: advisorAge },
  { name: "Naive cron at fitted MTBF", tau: fittedMtbf },
  { name: "Naive cron at half MTBF", tau: 0.5 * fittedMtbf },
  { name: "Run-to-failure", tau: Number.POSITIVE_INFINITY },
];

console.log(
  `True lifetime: Weibull(shape ${TRUE_SHAPE}, scale ${TRUE_SCALE}); failure cost ${FAILURE_COST}, restart cost ${PLANNED_COST}`,
);
console.log(
  `Fitted from ${WARMUP_SAMPLE} observations: MTBF ${fittedMtbf.toFixed(1)}, advisor restart age ${advisorAge.toFixed(1)}\n`,
);

const scored = policies.map((policy, index) => ({ name: policy.name, ...score(policy.tau, 100 + index) }));
const advisorCost = scored[0]?.costRate ?? Number.NaN;

for (const row of scored) {
  console.log(
    `${row.name.padEnd(28)} cost/hour ${row.costRate.toFixed(5)}  failures/hour ${row.failureRate.toFixed(5)}  restarts/hour ${row.restartRate.toFixed(5)}`,
  );
}

console.log("\nCost reduction of the advisor versus each baseline:");
for (let i = 1; i < scored.length; i += 1) {
  const baseline = scored[i];
  if (baseline === undefined) continue;
  const reduction = (1 - advisorCost / baseline.costRate) * 100;
  console.log(`  vs ${baseline.name}: ${reduction.toFixed(1)}% lower long-run cost`);
}
