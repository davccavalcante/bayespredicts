// Smoke test for the built artifacts. This runs against dist, not src, so it
// catches packaging faults that the source test suite cannot: a broken ESM or
// CJS bundle, a missing subpath build, or a runtime feature (Web Crypto) that is
// absent once bundled. It imports each entry the way a consumer would, runs a
// minimal end-to-end analysis, and exits non-zero on any failure.

import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

// Root ESM entry.
const esm = await import("../dist/index.js");
assert.equal(typeof esm.fitSurvival, "function", "fitSurvival is exported from the ESM root");
assert.equal(typeof esm.analyze, "function", "analyze is exported from the ESM root");
assert.equal(typeof esm.mulberry32, "function", "mulberry32 is exported from the ESM root");

// A minimal end-to-end analysis on simulated wear-out data.
const observations = [];
const rnd = esm.mulberry32(1);
for (let i = 0; i < 300; i += 1) {
  observations.push({ duration: esm.sampleWeibull(rnd, 2, 10), censored: false });
}
const result = esm.analyze({ observations, age: 2, horizons: [1, 5] });
assert.ok(result.model === "exponential" || result.model === "weibull", "a model is selected");
assert.ok(Number.isFinite(result.meanTimeToFailure), "the mean time to failure is finite");
assert.equal(result.forecast.failureProbabilityByHorizon.length, 2, "both horizons are reported");

// The audit chain relies on Web Crypto being present in the built output.
const chain = new esm.AuditChain();
await chain.append({ smoke: true });
const verification = await esm.verifyChain(chain.toArray());
assert.ok(verification.valid, "the audit chain verifies");

// Root CJS entry.
const cjs = require("../dist/index.cjs");
assert.equal(typeof cjs.fitSurvival, "function", "fitSurvival is exported from the CJS root");

// Subpath entries.
const edge = await import("../dist/edge/index.js");
assert.equal(typeof edge.analyze, "function", "analyze is exported from the edge entry");

const node = await import("../dist/node/index.js");
assert.equal(typeof node.loadObservations, "function", "loadObservations is exported from the node entry");

const adapter = await import("../dist/adapter/index.js");
assert.equal(adapter.bayesPredictsTool.name, "bayespredicts_forecast", "the tool definition is intact");

const survival = await import("../dist/survival/index.js");
assert.equal(typeof survival.fitWeibull, "function", "fitWeibull is exported from the survival subpath");

console.log("smoke:dist OK");
