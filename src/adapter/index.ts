// The tool adapter. A non-human entity should be able to forecast its own
// failures, so this module exposes the calculator as a framework-agnostic tool:
// a name, a human-readable description, a JSON Schema for the input, and a
// handler. The shape matches what MCP servers and LLM tool-calling APIs expect,
// so the same definition drops into either. Because the input arrives from a
// model rather than from typed code, the handler validates it defensively before
// running, and the output is made JSON-safe (non-finite numbers become null) so
// it survives serialization.

import type { MaintenancePolicy } from "../advisor/index.js";
import { type AnalysisResult, type AnalyzeInput, analyze } from "../calculator/index.js";
import { BayesPredictsError, invariant } from "../errors.js";
import type { LifecycleEvent, SurvivalObservation } from "../types.js";

export type JsonSchema = Record<string, unknown>;

export interface ToolDescriptor {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
}

export interface ToolDefinition extends ToolDescriptor {
  handler(input: unknown): JsonSafe;
}

// A value guaranteed to serialize cleanly with JSON.stringify.
export type JsonSafe =
  | null
  | boolean
  | string
  | number
  | readonly JsonSafe[]
  | { readonly [key: string]: JsonSafe };

export const TOOL_NAME = "bayespredicts_forecast";

const TOOL_DESCRIPTION =
  "Forecast time-to-failure and advise on preemptive restart for a component, " +
  "agent, or service from its lifecycle history, using Bayesian survival analysis. " +
  "Supply either survival observations (durations with a censored flag) or raw " +
  "lifecycle events. Returns the fitted model, the mean time to failure, a " +
  "conditional forecast at the current age, and, when a policy is given, a restart " +
  "recommendation.";

export const TOOL_INPUT_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    observations: {
      type: "array",
      description: "Survival observations. Provide exactly one of observations or events.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["duration", "censored"],
        properties: {
          duration: {
            type: "number",
            minimum: 0,
            description: "Age reached, in any consistent time unit.",
          },
          censored: {
            type: "boolean",
            description:
              "True if the component was still alive at this age (right-censored); false if it failed.",
          },
        },
      },
    },
    events: {
      type: "array",
      description:
        "Raw lifecycle events, folded into observations. Provide exactly one of observations or events.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["component", "kind", "at"],
        properties: {
          component: { type: "string" },
          kind: { type: "string", enum: ["start", "failure", "stop", "censor"] },
          at: { type: "number" },
          cohort: { type: "string" },
        },
      },
    },
    age: {
      type: "number",
      minimum: 0,
      description: "Current age of the component for the conditional forecast.",
    },
    horizons: {
      type: "array",
      items: { type: "number", minimum: 0 },
      description: "Remaining-time windows to report failure probability for.",
    },
    model: {
      type: "string",
      enum: ["exponential", "weibull", "auto"],
      description: "Survival model family.",
    },
    policy: {
      description: "Optional maintenance policy producing a restart recommendation.",
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "maxFailureProbability", "window"],
          properties: {
            kind: { const: "risk-threshold" },
            maxFailureProbability: { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 1 },
            window: { type: "number", exclusiveMinimum: 0 },
            maxHazard: { type: "number", exclusiveMinimum: 0 },
            reviewInterval: { type: "number", exclusiveMinimum: 0 },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "plannedRestartCost", "failureCost"],
          properties: {
            kind: { const: "cost-optimal" },
            plannedRestartCost: { type: "number", exclusiveMinimum: 0 },
            failureCost: { type: "number", exclusiveMinimum: 0 },
          },
        },
      ],
    },
  },
};

function asRecord(value: unknown, context: string): Record<string, unknown> {
  invariant(
    typeof value === "object" && value !== null && !Array.isArray(value),
    "INVALID_CONFIG",
    `${context} must be an object.`,
  );
  return value as Record<string, unknown>;
}

function asNumber(value: unknown, context: string): number {
  invariant(
    typeof value === "number" && Number.isFinite(value),
    "INVALID_CONFIG",
    `${context} must be a finite number.`,
  );
  return value;
}

export function parseObservations(value: unknown): SurvivalObservation[] {
  invariant(Array.isArray(value), "INVALID_CONFIG", "observations must be an array.");
  return value.map((raw, index) => {
    const record = asRecord(raw, `observations[${index}]`);
    const censored = record["censored"];
    invariant(
      typeof censored === "boolean",
      "INVALID_CONFIG",
      `observations[${index}].censored must be a boolean.`,
    );
    return { duration: asNumber(record["duration"], `observations[${index}].duration`), censored };
  });
}

export function parseEvents(value: unknown): LifecycleEvent[] {
  invariant(Array.isArray(value), "INVALID_CONFIG", "events must be an array.");
  return value.map((raw, index) => {
    const record = asRecord(raw, `events[${index}]`);
    const kind = record["kind"];
    invariant(
      kind === "start" || kind === "failure" || kind === "stop" || kind === "censor",
      "INVALID_CONFIG",
      `events[${index}].kind must be one of start, failure, stop, censor.`,
    );
    const component = record["component"];
    invariant(
      typeof component === "string",
      "INVALID_CONFIG",
      `events[${index}].component must be a string.`,
    );
    const cohort = record["cohort"];
    const event: LifecycleEvent = {
      component,
      kind,
      at: asNumber(record["at"], `events[${index}].at`),
      ...(cohort !== undefined ? { cohort: String(cohort) } : {}),
    };
    return event;
  });
}

function parsePolicy(value: unknown): MaintenancePolicy {
  const record = asRecord(value, "policy");
  const kind = record["kind"];
  if (kind === "risk-threshold") {
    const maxHazard = record["maxHazard"];
    const reviewInterval = record["reviewInterval"];
    return {
      kind: "risk-threshold",
      maxFailureProbability: asNumber(
        record["maxFailureProbability"],
        "policy.maxFailureProbability",
      ),
      window: asNumber(record["window"], "policy.window"),
      ...(maxHazard !== undefined ? { maxHazard: asNumber(maxHazard, "policy.maxHazard") } : {}),
      ...(reviewInterval !== undefined
        ? { reviewInterval: asNumber(reviewInterval, "policy.reviewInterval") }
        : {}),
    };
  }
  if (kind === "cost-optimal") {
    return {
      kind: "cost-optimal",
      plannedRestartCost: asNumber(record["plannedRestartCost"], "policy.plannedRestartCost"),
      failureCost: asNumber(record["failureCost"], "policy.failureCost"),
    };
  }
  throw new BayesPredictsError(
    "INVALID_CONFIG",
    "policy.kind must be risk-threshold or cost-optimal.",
  );
}

// Parse and validate untrusted tool input into a typed analysis input.
export function parseAnalyzeInput(raw: unknown): AnalyzeInput {
  const record = asRecord(raw, "input");
  const input: { -readonly [K in keyof AnalyzeInput]: AnalyzeInput[K] } = {};

  const observations = record["observations"];
  const events = record["events"];
  const age = record["age"];
  const horizons = record["horizons"];
  const model = record["model"];
  const policy = record["policy"];

  if (observations !== undefined) input.observations = parseObservations(observations);
  if (events !== undefined) input.events = parseEvents(events);
  if (age !== undefined) input.age = asNumber(age, "age");
  if (horizons !== undefined) {
    invariant(Array.isArray(horizons), "INVALID_CONFIG", "horizons must be an array.");
    input.horizons = horizons.map((h, i) => asNumber(h, `horizons[${i}]`));
  }
  if (model !== undefined) {
    invariant(
      model === "exponential" || model === "weibull" || model === "auto",
      "INVALID_CONFIG",
      "model must be one of exponential, weibull, auto.",
    );
    input.survival = { model };
  }
  if (policy !== undefined) input.policy = parsePolicy(policy);

  return input;
}

// Convert a value to a JSON-safe form, mapping non-finite numbers to null so the
// result serializes cleanly across a tool boundary.
export function toJsonSafe(value: unknown): JsonSafe {
  if (value === null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean" || typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (typeof value === "object") {
    const out: { [key: string]: JsonSafe } = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = toJsonSafe(inner);
    }
    return out;
  }
  return null;
}

// Run the tool against untrusted input and return a JSON-safe result.
export function runTool(rawInput: unknown): JsonSafe {
  const input = parseAnalyzeInput(rawInput);
  const result: AnalysisResult = analyze(input);
  return toJsonSafe(result);
}

// The complete, framework-agnostic tool definition.
export const bayesPredictsTool: ToolDefinition = {
  name: TOOL_NAME,
  description: TOOL_DESCRIPTION,
  inputSchema: TOOL_INPUT_SCHEMA,
  handler: runTool,
};

// The descriptor without the handler, for registries that list tools separately.
export function describeTool(): ToolDescriptor {
  return { name: TOOL_NAME, description: TOOL_DESCRIPTION, inputSchema: TOOL_INPUT_SCHEMA };
}
