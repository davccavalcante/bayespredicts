import { describe, expect, it } from "vitest";
import {
  bayesPredictsTool,
  describeTool,
  parseAnalyzeInput,
  runTool,
  TOOL_NAME,
  toJsonSafe,
} from "../src/adapter/index.js";

describe("toJsonSafe", () => {
  it("maps non-finite numbers to null and preserves the rest", () => {
    expect(toJsonSafe(Number.POSITIVE_INFINITY)).toBe(null);
    expect(toJsonSafe(Number.NaN)).toBe(null);
    expect(toJsonSafe(42)).toBe(42);
    expect(
      toJsonSafe({
        a: Number.POSITIVE_INFINITY,
        b: [1, Number.NEGATIVE_INFINITY],
        c: "x",
        d: true,
        e: null,
      }),
    ).toEqual({ a: null, b: [1, null], c: "x", d: true, e: null });
  });
});

describe("runTool", () => {
  it("analyzes observations and stays JSON-serializable", () => {
    const result = runTool({
      observations: [
        { duration: 5, censored: false },
        { duration: 7, censored: false },
        { duration: 3, censored: true },
      ],
      age: 1,
    });
    const roundTripped = JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
    expect(roundTripped).toHaveProperty("model");
    expect(roundTripped).toHaveProperty("forecast");
  });

  it("analyzes events", () => {
    const result = runTool({
      events: [
        { component: "a", kind: "start", at: 0 },
        { component: "a", kind: "failure", at: 4 },
      ],
    }) as Record<string, unknown>;
    expect(result["failures"]).toBe(1);
  });

  it("parses a risk-threshold policy", () => {
    const result = runTool({
      observations: [
        { duration: 5, censored: false },
        { duration: 6, censored: false },
      ],
      policy: { kind: "risk-threshold", maxFailureProbability: 0.2, window: 1 },
    }) as Record<string, unknown>;
    expect(result).toHaveProperty("recommendation");
  });

  it("parses a cost-optimal policy", () => {
    const input = parseAnalyzeInput({
      observations: [{ duration: 5, censored: false }],
      policy: { kind: "cost-optimal", plannedRestartCost: 1, failureCost: 10 },
    });
    expect(input.policy?.kind).toBe("cost-optimal");
  });

  it("rejects invalid input", () => {
    expect(() => runTool(null)).toThrow();
    expect(() => runTool({ observations: "nope" })).toThrow();
    expect(() => runTool({ events: [{ component: "a", kind: "boom", at: 0 }] })).toThrow();
    expect(() =>
      runTool({ policy: { kind: "unknown" }, observations: [{ duration: 1, censored: false }] }),
    ).toThrow();
    expect(() =>
      runTool({ model: "bogus", observations: [{ duration: 1, censored: false }] }),
    ).toThrow();
  });
});

describe("tool definition", () => {
  it("exposes a descriptor", () => {
    const descriptor = describeTool();
    expect(descriptor.name).toBe(TOOL_NAME);
    expect(descriptor.inputSchema).toHaveProperty("properties");
    expect(typeof descriptor.description).toBe("string");
  });

  it("has a handler that runs", () => {
    const result = bayesPredictsTool.handler({
      observations: [
        { duration: 5, censored: false },
        { duration: 8, censored: false },
      ],
    }) as Record<string, unknown>;
    expect(result).toHaveProperty("model");
  });
});
