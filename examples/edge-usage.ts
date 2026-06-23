// Use BayesPredicts from the node-free edge entry and keep a tamper-evident
// record of each prediction. Run with: npx tsx examples/edge-usage.ts
//
// The edge entry imports nothing from Node, so this same code runs in a browser
// or an edge runtime. The audit chain hashes with Web Crypto, available there
// too, so predictions made at the edge stay verifiable.

import { MaintenanceMonitor, mulberry32, sampleExponential, verifyChain } from "../src/edge/index.js";
import type { SurvivalObservation } from "../src/edge/index.js";

const SAMPLES = 200;
const TRUE_RATE = 0.05; // failures per hour for a memoryless component

function simulate(): SurvivalObservation[] {
  const rnd = mulberry32(7);
  return Array.from({ length: SAMPLES }, () => ({ duration: sampleExponential(rnd, TRUE_RATE), censored: false }));
}

async function main(): Promise<void> {
  const monitor = new MaintenanceMonitor();
  const observations = simulate();

  // Record two predictions at different ages; each is appended to the chain.
  const first = await monitor.record({ observations, age: 0, horizons: [24] }, { timestamp: "2026-06-23T09:00:00Z" });
  const second = await monitor.record({ observations, age: 50, horizons: [24] }, { timestamp: "2026-06-23T10:00:00Z" });

  console.log(`First prediction model: ${first.result.model}, audit index ${first.entry.index}`);
  console.log(`Second prediction model: ${second.result.model}, audit index ${second.entry.index}`);
  console.log(`Audit chain length: ${monitor.auditLength}`);

  const verification = await verifyChain(monitor.auditTrail());
  console.log(`Audit chain intact: ${verification.valid}`);
}

void main();
