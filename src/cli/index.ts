#!/usr/bin/env node
// The bayespredicts executable. It is a thin shell around `run`: it resolves the
// version from the package manifest (never hardcoded), wires standard output and
// error to the injected writer, invokes the command logic, and exits with the
// returned code. Keeping all logic in `run` means the binary itself has nothing
// to test, and signal handling stays with the single Node process.

import { readFileSync } from "node:fs";
import { type CliContext, run } from "./commands.js";

function resolveVersion(): string {
  try {
    const manifestUrl = new URL("../../package.json", import.meta.url);
    const manifest = JSON.parse(readFileSync(manifestUrl, "utf8")) as { version?: string };
    return manifest.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

const context: CliContext = {
  version: resolveVersion(),
  io: {
    write: (text: string) => process.stdout.write(`${text}\n`),
    writeError: (text: string) => process.stderr.write(`${text}\n`),
  },
};

run(process.argv.slice(2), context).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
