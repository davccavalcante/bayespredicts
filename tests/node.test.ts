import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  loadEvents,
  loadObservations,
  parseCsvObservations,
  readJsonFile,
} from "../src/node/index.js";

let dir = "";

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "bayespredicts-node-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("node loaders", () => {
  it("loads events from JSON", async () => {
    const file = join(dir, "events.json");
    writeFileSync(
      file,
      JSON.stringify([
        { component: "a", kind: "start", at: 0 },
        { component: "a", kind: "failure", at: 3 },
      ]),
    );
    const events = await loadEvents(file);
    expect(events.length).toBe(2);
    expect(events[0]?.kind).toBe("start");
  });

  it("loads observations from JSON", async () => {
    const file = join(dir, "obs.json");
    writeFileSync(
      file,
      JSON.stringify([
        { duration: 5, censored: false },
        { duration: 2, censored: true },
      ]),
    );
    const observations = await loadObservations(file);
    expect(observations.length).toBe(2);
    expect(observations[1]?.censored).toBe(true);
  });

  it("loads observations from CSV", async () => {
    const file = join(dir, "obs.csv");
    writeFileSync(file, "duration,censored\n5,false\n2,1\n");
    const observations = await loadObservations(file);
    expect(observations.length).toBe(2);
    expect(observations[1]?.censored).toBe(true);
  });

  it("parses CSV with reordered columns", () => {
    const observations = parseCsvObservations("censored,duration\nfalse,9\ntrue,4\n");
    expect(observations[0]).toEqual({ duration: 9, censored: false });
    expect(observations[1]).toEqual({ duration: 4, censored: true });
  });

  it("throws on invalid JSON", async () => {
    const file = join(dir, "bad.json");
    writeFileSync(file, "{not valid json");
    await expect(readJsonFile(file)).rejects.toThrow();
  });

  it("throws on a CSV missing required columns", () => {
    expect(() => parseCsvObservations("foo,bar\n1,2\n")).toThrow();
  });

  it("throws on a non-numeric duration in CSV", () => {
    expect(() => parseCsvObservations("duration,censored\nx,false\n")).toThrow();
  });

  it("throws on an unrecognized censored value in CSV", () => {
    expect(() => parseCsvObservations("duration,censored\n5,maybe\n")).toThrow();
  });
});
