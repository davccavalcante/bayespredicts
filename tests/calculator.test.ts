import { describe, expect, it } from "vitest";
import { verifyChain } from "../src/audit/index.js";
import { analyze, MaintenanceMonitor } from "../src/calculator/index.js";
import { mulberry32, sampleWeibull } from "../src/rng.js";
import type { LifecycleEvent, SurvivalObservation } from "../src/types.js";

function weibull(shape: number, scale: number, n: number, seed: number): SurvivalObservation[] {
  const rnd = mulberry32(seed);
  return Array.from({ length: n }, () => ({
    duration: sampleWeibull(rnd, shape, scale),
    censored: false,
  }));
}

describe("analyze", () => {
  it("produces a forecast from observations", () => {
    const result = analyze({ observations: weibull(2, 10, 500, 1), age: 2 });
    expect(["exponential", "weibull"]).toContain(result.model);
    expect(result.forecast.failureProbabilityByHorizon.length).toBeGreaterThan(0);
    expect(result.meanTimeToFailure).toBeGreaterThan(0);
  });

  it("produces a forecast from events", () => {
    const events: LifecycleEvent[] = [
      { component: "a", kind: "start", at: 0 },
      { component: "a", kind: "failure", at: 5 },
      { component: "a", kind: "start", at: 5 },
      { component: "a", kind: "failure", at: 9 },
      { component: "b", kind: "start", at: 0 },
      { component: "b", kind: "failure", at: 6 },
    ];
    expect(analyze({ events }).failures).toBeGreaterThan(0);
  });

  it("includes a recommendation when given a policy", () => {
    const result = analyze({
      observations: weibull(3, 10, 500, 2),
      age: 1,
      policy: { kind: "risk-threshold", maxFailureProbability: 0.2, window: 1 },
    });
    expect(result.recommendation).toBeDefined();
  });

  it("rejects providing both or neither input", () => {
    expect(() => analyze({})).toThrow();
    expect(() => analyze({ observations: weibull(2, 10, 10, 3), events: [] })).toThrow();
  });

  it("uses provided horizons", () => {
    const result = analyze({ observations: weibull(2, 10, 300, 4), horizons: [1, 2, 3, 4] });
    expect(result.forecast.failureProbabilityByHorizon.length).toBe(4);
  });
});

describe("MaintenanceMonitor", () => {
  it("records analyses into a verifiable audit chain", async () => {
    const monitor = new MaintenanceMonitor();
    const { result, entry } = await monitor.record({
      observations: weibull(2, 10, 300, 5),
      age: 1,
    });
    expect(result.model).toBeDefined();
    expect(entry.index).toBe(0);
    expect(monitor.auditLength).toBe(1);
    expect((await verifyChain(monitor.auditTrail())).valid).toBe(true);
  });

  it("applies a default survival configuration", () => {
    const monitor = new MaintenanceMonitor({ survival: { model: "exponential" } });
    expect(monitor.analyze({ observations: weibull(3, 10, 300, 6) }).model).toBe("exponential");
  });

  it("advances the audit head on each record", async () => {
    const monitor = new MaintenanceMonitor();
    const before = monitor.auditHead;
    await monitor.record({ observations: weibull(2, 10, 200, 7) });
    expect(monitor.auditHead).not.toBe(before);
  });
});
