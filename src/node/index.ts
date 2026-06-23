// The Node entry point. Everything in the core is runtime-neutral; the only
// Node-specific need is reading lifecycle history off disk, so that lives here,
// isolated behind the "./node" subpath. Reusing the adapter's defensive parsers
// keeps file input held to the same validation as tool input. A small CSV reader
// is included because failure logs are so often exported as flat tables. The full
// core is re-exported for convenience so a Node program needs only this import.

import { readFile } from "node:fs/promises";
import { parseEvents, parseObservations } from "../adapter/index.js";
import { BayesPredictsError, invariant } from "../errors.js";
import type { LifecycleEvent, SurvivalObservation } from "../types.js";

export * from "../index.js";

// Read and parse a UTF-8 JSON file.
export async function readJsonFile(path: string): Promise<unknown> {
  const text = await readFile(path, "utf8");
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    throw new BayesPredictsError(
      "INVALID_SNAPSHOT",
      `File ${path} does not contain valid JSON: ${String(cause)}.`,
    );
  }
}

// Load lifecycle events from a JSON file containing an array of events.
export async function loadEvents(path: string): Promise<LifecycleEvent[]> {
  return parseEvents(await readJsonFile(path));
}

// Parse survival observations from CSV text. The header must name a `duration`
// column and a `censored` column; censored accepts true/false or 1/0.
export function parseCsvObservations(text: string): SurvivalObservation[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  invariant(lines.length >= 1, "INVALID_SNAPSHOT", "CSV input has no header row.");
  const header = (lines[0] as string).split(",").map((cell) => cell.trim().toLowerCase());
  const durationColumn = header.indexOf("duration");
  const censoredColumn = header.indexOf("censored");
  invariant(
    durationColumn >= 0 && censoredColumn >= 0,
    "INVALID_SNAPSHOT",
    "CSV header must contain 'duration' and 'censored' columns.",
  );
  const observations: SurvivalObservation[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cells = (lines[i] as string).split(",").map((cell) => cell.trim());
    const durationCell = cells[durationColumn];
    const censoredCell = (cells[censoredColumn] ?? "").toLowerCase();
    const duration = Number(durationCell);
    invariant(
      durationCell !== undefined && Number.isFinite(duration),
      "INVALID_OBSERVATION",
      `Row ${i} has a non-numeric duration: ${String(durationCell)}.`,
    );
    invariant(
      censoredCell === "true" ||
        censoredCell === "false" ||
        censoredCell === "1" ||
        censoredCell === "0",
      "INVALID_OBSERVATION",
      `Row ${i} has an unrecognized censored value: ${String(cells[censoredColumn])}.`,
    );
    observations.push({ duration, censored: censoredCell === "true" || censoredCell === "1" });
  }
  return observations;
}

// Load survival observations from a file: CSV when the path ends in .csv,
// otherwise a JSON array of observations.
export async function loadObservations(path: string): Promise<SurvivalObservation[]> {
  if (path.toLowerCase().endsWith(".csv")) {
    return parseCsvObservations(await readFile(path, "utf8"));
  }
  return parseObservations(await readJsonFile(path));
}
