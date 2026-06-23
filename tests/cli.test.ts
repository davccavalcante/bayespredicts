import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditChain } from "../src/audit/index.js";
import { type CliContext, run } from "../src/cli/commands.js";

function makeContext(): { ctx: CliContext; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const ctx: CliContext = {
    version: "9.9.9",
    io: { write: (text) => out.push(text), writeError: (text) => err.push(text) },
  };
  return { ctx, out, err };
}

let dir = "";
let observationsFile = "";
let eventsFile = "";
let csvFile = "";
let chainFile = "";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "bayespredicts-"));

  const observations = Array.from({ length: 50 }, (_, i) => ({
    duration: 1 + (i % 10),
    censored: i % 7 === 0,
  }));
  observationsFile = join(dir, "obs.json");
  writeFileSync(observationsFile, JSON.stringify(observations));

  const events = [
    { component: "a", kind: "start", at: 0 },
    { component: "a", kind: "failure", at: 5 },
    { component: "b", kind: "start", at: 0 },
    { component: "b", kind: "failure", at: 8 },
  ];
  eventsFile = join(dir, "events.json");
  writeFileSync(eventsFile, JSON.stringify(events));

  csvFile = join(dir, "obs.csv");
  writeFileSync(csvFile, "duration,censored\n5,false\n7,false\n3,true\n");

  const chain = new AuditChain();
  await chain.append({ a: 1 });
  await chain.append({ b: 2 });
  chainFile = join(dir, "chain.json");
  writeFileSync(chainFile, JSON.stringify(chain.toArray()));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("cli", () => {
  it("shows help and returns 2 with no command", async () => {
    const { ctx, out } = makeContext();
    expect(await run([], ctx)).toBe(2);
    expect(out.join("\n")).toContain("bayespredicts");
  });

  it("shows help with --help", async () => {
    const { ctx } = makeContext();
    expect(await run(["--help"], ctx)).toBe(0);
  });

  it("shows the version", async () => {
    const { ctx, out } = makeContext();
    expect(await run(["--version"], ctx)).toBe(0);
    expect(out[0]).toBe("9.9.9");
  });

  it("fits from a JSON observations file", async () => {
    const { ctx, out } = makeContext();
    expect(await run(["fit", observationsFile], ctx)).toBe(0);
    expect(out.join("\n")).toContain("Model:");
  });

  it("fits from a CSV file", async () => {
    const { ctx, out } = makeContext();
    expect(await run(["fit", csvFile], ctx)).toBe(0);
    expect(out.join("\n")).toContain("Mean time to failure");
  });

  it("predicts with age and horizons", async () => {
    const { ctx, out } = makeContext();
    expect(
      await run(
        ["predict", observationsFile, "--age", "2", "--horizon", "1", "--horizon", "3"],
        ctx,
      ),
    ).toBe(0);
    expect(out.join("\n")).toContain("P(fail within");
  });

  it("emits JSON when asked", async () => {
    const { ctx, out } = makeContext();
    await run(["fit", observationsFile, "--json"], ctx);
    expect(() => JSON.parse(out.join("\n"))).not.toThrow();
  });

  it("folds events when the format is events", async () => {
    const { ctx, out } = makeContext();
    expect(await run(["fit", eventsFile, "--format", "events"], ctx)).toBe(0);
    expect(out.join("\n")).toContain("Observed failures: 2");
  });

  it("advises with a cost-optimal policy", async () => {
    const { ctx } = makeContext();
    const code = await run(
      ["advise", observationsFile, "--planned-cost", "1", "--failure-cost", "20"],
      ctx,
    );
    expect([0, 10]).toContain(code);
  });

  it("returns code 10 for a restart-now recommendation", async () => {
    const { ctx } = makeContext();
    const code = await run(
      [
        "advise",
        observationsFile,
        "--model",
        "exponential",
        "--max-failure-prob",
        "0.1",
        "--window",
        "1",
      ],
      ctx,
    );
    expect(code).toBe(10);
  });

  it("forwards the model choice to the fit", async () => {
    const { ctx, out } = makeContext();
    expect(await run(["fit", observationsFile, "--model", "weibull"], ctx)).toBe(0);
    expect(out.join("\n")).toContain("Weibull shape");
  });

  it("verifies an intact audit chain", async () => {
    const { ctx, out } = makeContext();
    expect(await run(["audit-verify", chainFile], ctx)).toBe(0);
    expect(out.join("\n")).toContain("intact");
  });

  it("returns an error code for an unknown command", async () => {
    const { ctx } = makeContext();
    expect(await run(["frobnicate"], ctx)).toBe(2);
  });

  it("returns a usage error for a missing file argument", async () => {
    const { ctx } = makeContext();
    expect(await run(["fit"], ctx)).toBe(2);
  });

  it("returns a usage error for a missing policy", async () => {
    const { ctx } = makeContext();
    expect(await run(["advise", observationsFile], ctx)).toBe(2);
  });
});
