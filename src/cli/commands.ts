// The command logic behind the bayespredicts CLI, kept separate from the
// executable entry so it can be driven directly in tests without spawning a
// subprocess. `run` returns an exit code rather than calling process.exit, and
// all output goes through an injected writer, so a test asserts on the returned
// code and captured text with no signal-handling surprises. The CLI reads a
// component's history, fits a survival model, and answers the three operational
// questions: how reliable is it, when will it fail, and should it be restarted.

import { readFile } from "node:fs/promises";
import { parseEvents, parseObservations } from "../adapter/index.js";
import type { MaintenancePolicy } from "../advisor/index.js";
import type { AuditEntry } from "../audit/index.js";
import { verifyChain } from "../audit/index.js";
import { type AnalyzeInput, analyze } from "../calculator/index.js";
import { BayesPredictsError } from "../errors.js";
import { foldEvents } from "../events/index.js";
import { parseCsvObservations, readJsonFile } from "../node/index.js";
import { fitSurvival, type SurvivalModelChoice } from "../survival/index.js";
import type { SurvivalObservation } from "../types.js";

export interface CliIO {
  write(text: string): void;
  writeError(text: string): void;
}

export interface CliContext {
  readonly io: CliIO;
  readonly version: string;
}

type InputFormat = "events" | "observations";

interface ParsedArgs {
  readonly command: string | undefined;
  readonly positionals: readonly string[];
  readonly options: ReadonlyMap<string, string[]>;
  readonly flags: ReadonlySet<string>;
}

const VALUE_FLAGS = new Set([
  "format",
  "model",
  "age",
  "horizon",
  "max-failure-prob",
  "window",
  "max-hazard",
  "planned-cost",
  "failure-cost",
]);

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const options = new Map<string, string[]>();
  const flags = new Set<string>();
  let command: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] as string;
    if (token.startsWith("--")) {
      const key = token.slice(2);
      if (VALUE_FLAGS.has(key)) {
        const value = argv[i + 1];
        if (value === undefined)
          throw new BayesPredictsError("INVALID_CONFIG", `Option --${key} expects a value.`);
        const bucket = options.get(key);
        if (bucket === undefined) options.set(key, [value]);
        else bucket.push(value);
        i += 1;
      } else {
        flags.add(key);
      }
    } else if (token.startsWith("-")) {
      flags.add(token.slice(1));
    } else if (command === undefined) {
      command = token;
    } else {
      positionals.push(token);
    }
  }
  return { command, positionals, options, flags };
}

function singleOption(args: ParsedArgs, key: string): string | undefined {
  return args.options.get(key)?.[0];
}

function numberOption(args: ParsedArgs, key: string): number | undefined {
  const raw = singleOption(args, key);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value))
    throw new BayesPredictsError(
      "INVALID_CONFIG",
      `Option --${key} must be a number, received ${raw}.`,
    );
  return value;
}

function looksLikeEvents(data: unknown): boolean {
  return (
    Array.isArray(data) &&
    data.length > 0 &&
    typeof data[0] === "object" &&
    data[0] !== null &&
    "kind" in (data[0] as Record<string, unknown>)
  );
}

async function loadObservationsFromFile(
  file: string,
  format: InputFormat | undefined,
): Promise<SurvivalObservation[]> {
  if (format === undefined && file.toLowerCase().endsWith(".csv")) {
    return parseCsvObservations(await readFile(file, "utf8"));
  }
  if (format === "events") return foldEvents(parseEvents(await readJsonFile(file)));
  if (format === "observations") return parseObservations(await readJsonFile(file));
  const data = await readJsonFile(file);
  return looksLikeEvents(data) ? foldEvents(parseEvents(data)) : parseObservations(data);
}

function resolveFormat(args: ParsedArgs): InputFormat | undefined {
  const format = singleOption(args, "format");
  if (format === undefined) return undefined;
  if (format === "events" || format === "observations") return format;
  throw new BayesPredictsError(
    "INVALID_CONFIG",
    `Unknown --format ${format}; expected events or observations.`,
  );
}

function requireFile(args: ParsedArgs): string {
  const file = args.positionals[0];
  if (file === undefined)
    throw new BayesPredictsError("INVALID_CONFIG", "A history file path is required.");
  return file;
}

function resolveModel(args: ParsedArgs): SurvivalModelChoice | undefined {
  const model = singleOption(args, "model");
  if (model === undefined) return undefined;
  if (model === "exponential" || model === "weibull" || model === "auto") return model;
  throw new BayesPredictsError(
    "INVALID_CONFIG",
    `Unknown --model ${model}; expected exponential, weibull, or auto.`,
  );
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "infinite";
  return value.toPrecision(6).replace(/\.?0+$/, "");
}

const HELP = `bayespredicts <command> [options]

Bayesian survival analysis for predictive maintenance of agents and infrastructure.

Commands:
  fit <file>            Fit a survival model and print the posterior summary.
  predict <file>        Forecast time-to-failure conditional on current age.
  advise <file>         Recommend whether to restart now under a maintenance policy.
  audit-verify <file>   Verify the integrity of an audit-chain JSON file.

Common options:
  --format <kind>       Input kind: events or observations. Auto-detected otherwise.
  --model <kind>        Model family: exponential, weibull, or auto. Default auto.
  --age <n>             Current age of the component (predict, advise). Default 0.
  --json                Emit machine-readable JSON instead of text.

predict options:
  --horizon <n>         A look-ahead window; repeat for several horizons.

advise options (choose one policy):
  --max-failure-prob <p> --window <w> [--max-hazard <h>]   Risk-threshold policy.
  --planned-cost <c> --failure-cost <f>                    Cost-optimal policy.

Other:
  -h, --help            Show this help.
  -v, --version         Show the version.`;

async function commandFit(args: ParsedArgs, ctx: CliContext): Promise<number> {
  const observations = await loadObservationsFromFile(requireFile(args), resolveFormat(args));
  const model = resolveModel(args);
  const fit = fitSurvival(observations, model !== undefined ? { model } : {});
  const posterior = fit.posterior;
  const summary = {
    model: fit.model,
    failures: posterior.failures,
    exposure: posterior.exposure,
    meanTimeToFailure: posterior.meanTimeToFailure(),
    ...(fit.shapePosteriorMean !== undefined ? { shapePosteriorMean: fit.shapePosteriorMean } : {}),
    ...(fit.shapeCredibleInterval !== undefined
      ? { shapeCredibleInterval: fit.shapeCredibleInterval }
      : {}),
  };
  if (args.flags.has("json")) {
    ctx.io.write(JSON.stringify(summary, null, 2));
    return 0;
  }
  ctx.io.write(`Model: ${summary.model}`);
  ctx.io.write(`Observed failures: ${summary.failures}`);
  ctx.io.write(`Total exposure: ${formatNumber(summary.exposure)}`);
  ctx.io.write(`Mean time to failure: ${formatNumber(summary.meanTimeToFailure)}`);
  if (summary.shapePosteriorMean !== undefined) {
    ctx.io.write(`Weibull shape (posterior mean): ${formatNumber(summary.shapePosteriorMean)}`);
  }
  return 0;
}

function collectHorizons(args: ParsedArgs): number[] | undefined {
  const raw = args.options.get("horizon");
  if (raw === undefined) return undefined;
  return raw.map((value) => {
    const n = Number(value);
    if (!Number.isFinite(n))
      throw new BayesPredictsError(
        "INVALID_CONFIG",
        `--horizon must be a number, received ${value}.`,
      );
    return n;
  });
}

async function commandPredict(args: ParsedArgs, ctx: CliContext): Promise<number> {
  const observations = await loadObservationsFromFile(requireFile(args), resolveFormat(args));
  const age = numberOption(args, "age") ?? 0;
  const horizons = collectHorizons(args);
  const model = resolveModel(args);
  const input: AnalyzeInput = {
    observations,
    age,
    ...(horizons !== undefined ? { horizons } : {}),
    ...(model !== undefined ? { survival: { model } } : {}),
  };
  const result = analyze(input);
  if (args.flags.has("json")) {
    ctx.io.write(JSON.stringify(result, null, 2));
    return 0;
  }
  const f = result.forecast;
  ctx.io.write(`Model: ${result.model}`);
  ctx.io.write(`Current age: ${formatNumber(f.age)}`);
  ctx.io.write(`Hazard at age: ${formatNumber(f.hazard)}`);
  ctx.io.write(`Mean residual life: ${formatNumber(f.meanResidualLife)}`);
  ctx.io.write(`Median residual life: ${formatNumber(f.medianResidualLife)}`);
  ctx.io.write(
    `Residual life ${formatNumber(f.residualLifeInterval[0])} to ${formatNumber(f.residualLifeInterval[1])} (95% credible)`,
  );
  for (const entry of f.failureProbabilityByHorizon) {
    ctx.io.write(
      `P(fail within ${formatNumber(entry.horizon)}): ${formatNumber(entry.probability)}`,
    );
  }
  return 0;
}

function resolvePolicy(args: ParsedArgs): MaintenancePolicy {
  const maxFailureProb = numberOption(args, "max-failure-prob");
  const window = numberOption(args, "window");
  const plannedCost = numberOption(args, "planned-cost");
  const failureCost = numberOption(args, "failure-cost");
  if (maxFailureProb !== undefined && window !== undefined) {
    const maxHazard = numberOption(args, "max-hazard");
    return {
      kind: "risk-threshold",
      maxFailureProbability: maxFailureProb,
      window,
      ...(maxHazard !== undefined ? { maxHazard } : {}),
    };
  }
  if (plannedCost !== undefined && failureCost !== undefined) {
    return { kind: "cost-optimal", plannedRestartCost: plannedCost, failureCost };
  }
  throw new BayesPredictsError(
    "INVALID_CONFIG",
    "advise needs either --max-failure-prob with --window, or --planned-cost with --failure-cost.",
  );
}

async function commandAdvise(args: ParsedArgs, ctx: CliContext): Promise<number> {
  const observations = await loadObservationsFromFile(requireFile(args), resolveFormat(args));
  const age = numberOption(args, "age") ?? 0;
  const policy = resolvePolicy(args);
  const model = resolveModel(args);
  const input: AnalyzeInput = {
    observations,
    age,
    policy,
    ...(model !== undefined ? { survival: { model } } : {}),
  };
  const result = analyze(input);
  const recommendation = result.recommendation;
  if (recommendation === undefined) {
    ctx.io.writeError("No recommendation produced.");
    return 1;
  }
  if (args.flags.has("json")) {
    ctx.io.write(JSON.stringify(recommendation, null, 2));
    return 0;
  }
  ctx.io.write(`Action: ${recommendation.action}`);
  ctx.io.write(`Reason: ${recommendation.reason}`);
  if (recommendation.nextReviewIn !== undefined) {
    ctx.io.write(`Next review in: ${formatNumber(recommendation.nextReviewIn)}`);
  }
  return recommendation.action === "restart-now" ? 10 : 0;
}

async function commandAuditVerify(args: ParsedArgs, ctx: CliContext): Promise<number> {
  const data = await readJsonFile(requireFile(args));
  if (!Array.isArray(data))
    throw new BayesPredictsError(
      "INVALID_SNAPSHOT",
      "An audit chain must be a JSON array of entries.",
    );
  const result = await verifyChain(data as AuditEntry[]);
  if (args.flags.has("json")) {
    ctx.io.write(JSON.stringify(result, null, 2));
    return result.valid ? 0 : 20;
  }
  if (result.valid) {
    ctx.io.write(`Audit chain is intact across ${data.length} entries.`);
    return 0;
  }
  ctx.io.writeError(`Audit chain broken at entry ${result.brokenAt}.`);
  return 20;
}

// Run the CLI and return a process exit code. 0 on success; 2 on usage or input
// error; command-specific codes (advise returns 10 for restart-now, audit-verify
// returns 20 for a broken chain) let scripts branch on the outcome.
export async function run(argv: readonly string[], ctx: CliContext): Promise<number> {
  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    ctx.io.writeError(error instanceof Error ? error.message : String(error));
    return 2;
  }

  if (args.flags.has("version") || args.flags.has("v")) {
    ctx.io.write(ctx.version);
    return 0;
  }
  if (args.flags.has("help") || args.flags.has("h") || args.command === undefined) {
    ctx.io.write(HELP);
    return args.command === undefined && !args.flags.has("help") && !args.flags.has("h") ? 2 : 0;
  }

  try {
    switch (args.command) {
      case "fit":
        return await commandFit(args, ctx);
      case "predict":
        return await commandPredict(args, ctx);
      case "advise":
        return await commandAdvise(args, ctx);
      case "audit-verify":
        return await commandAuditVerify(args, ctx);
      default:
        ctx.io.writeError(`Unknown command: ${args.command}. Run with --help for usage.`);
        return 2;
    }
  } catch (error) {
    if (error instanceof BayesPredictsError) {
      ctx.io.writeError(`${error.code}: ${error.message}`);
      return 2;
    }
    ctx.io.writeError(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
