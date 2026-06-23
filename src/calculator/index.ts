// The calculator: one call from raw history to an actionable answer. It accepts
// either lifecycle events or ready-made observations, fits the survival model,
// produces a forecast at the component's current age, and, when a policy is
// supplied, a restart recommendation. The stateful monitor wraps the same
// pipeline with a tamper-evident audit chain, so every automated prediction can
// be replayed and verified later. This is the ergonomic surface most callers
// use; the model, prediction, and advisor modules remain available directly for
// finer control.

import { advise, type MaintenancePolicy, type Recommendation } from "../advisor/index.js";
import { type AppendOptions, AuditChain, type AuditEntry } from "../audit/index.js";
import { invariant } from "../errors.js";
import { type FoldOptions, foldEvents } from "../events/index.js";
import { type Forecast, forecast, timeToFailureProbability } from "../predict/index.js";
import { fitSurvival, type SurvivalConfig } from "../survival/index.js";
import type { LifecycleEvent, SurvivalObservation } from "../types.js";

export interface AnalyzeInput {
  // Ready-made survival observations. Provide exactly one of `observations` or
  // `events`.
  readonly observations?: readonly SurvivalObservation[];
  // Raw lifecycle events, folded into observations before fitting.
  readonly events?: readonly LifecycleEvent[];
  // Options for folding events, used only when `events` is given.
  readonly foldOptions?: FoldOptions;
  // Survival model configuration.
  readonly survival?: SurvivalConfig;
  // The component's current age, for the conditional forecast. Defaults to 0.
  readonly age?: number;
  // Remaining-time windows to report failure probability for. Defaults to a
  // scale-aware set derived from the median residual life.
  readonly horizons?: readonly number[];
  // A maintenance policy. When present, a recommendation is produced.
  readonly policy?: MaintenancePolicy;
  // Credible mass for interval reporting. Defaults to 0.95.
  readonly credibleMass?: number;
}

export interface AnalysisResult {
  readonly model: "exponential" | "weibull";
  readonly failures: number;
  readonly exposure: number;
  readonly meanTimeToFailure: number;
  // Present when a Weibull was fitted or evaluated during model selection.
  readonly shapePosteriorMean?: number;
  readonly forecast: Forecast;
  // Present only when a policy was supplied.
  readonly recommendation?: Recommendation;
}

function resolveObservations(input: AnalyzeInput): SurvivalObservation[] {
  const hasObservations = input.observations !== undefined;
  const hasEvents = input.events !== undefined;
  invariant(
    hasObservations !== hasEvents,
    "INVALID_CONFIG",
    "Provide exactly one of `observations` or `events`.",
  );
  if (hasEvents) return foldEvents(input.events as readonly LifecycleEvent[], input.foldOptions);
  return [...(input.observations as readonly SurvivalObservation[])];
}

function defaultHorizons(medianResidualLife: number): number[] {
  if (Number.isFinite(medianResidualLife) && medianResidualLife > 0) {
    return [0.5, 1, 2].map((factor) => factor * medianResidualLife);
  }
  return [1];
}

// Run the full pipeline once and return the analysis.
export function analyze(input: AnalyzeInput): AnalysisResult {
  const observations = resolveObservations(input);
  const fit = fitSurvival(observations, input.survival);
  const posterior = fit.posterior;
  const age = input.age ?? 0;

  const medianResidualLife = timeToFailureProbability(posterior, 0.5, { age });
  const horizons = input.horizons ?? defaultHorizons(medianResidualLife);

  const forecastOptions = {
    age,
    horizons,
    ...(input.credibleMass !== undefined ? { credibleMass: input.credibleMass } : {}),
  };
  const report = forecast(posterior, forecastOptions);

  const result: AnalysisResult = {
    model: fit.model,
    failures: posterior.failures,
    exposure: posterior.exposure,
    meanTimeToFailure: posterior.meanTimeToFailure(),
    ...(fit.shapePosteriorMean !== undefined ? { shapePosteriorMean: fit.shapePosteriorMean } : {}),
    forecast: report,
    ...(input.policy !== undefined
      ? { recommendation: advise(posterior, input.policy, { age }) }
      : {}),
  };
  return result;
}

export interface MaintenanceMonitorOptions {
  // Default survival configuration applied to every analysis unless overridden
  // per call.
  readonly survival?: SurvivalConfig;
  // An existing audit chain to continue. A fresh one is created otherwise.
  readonly chain?: AuditChain;
}

// A stateful wrapper around `analyze` that records every prediction in a
// tamper-evident audit chain.
export class MaintenanceMonitor {
  private readonly chain: AuditChain;
  private readonly defaults: SurvivalConfig;

  constructor(options: MaintenanceMonitorOptions = {}) {
    this.chain = options.chain ?? new AuditChain();
    this.defaults = options.survival ?? {};
  }

  // Number of recorded predictions.
  get auditLength(): number {
    return this.chain.length;
  }

  // The hash at the tip of the audit chain.
  get auditHead(): string {
    return this.chain.head;
  }

  // Analyze without recording.
  analyze(input: AnalyzeInput): AnalysisResult {
    return analyze(this.merge(input));
  }

  // Analyze and append the result to the audit chain.
  async record(
    input: AnalyzeInput,
    options?: AppendOptions,
  ): Promise<{ result: AnalysisResult; entry: AuditEntry }> {
    const result = this.analyze(input);
    const entry = await this.chain.append(result, options);
    return { result, entry };
  }

  // A copy of the audit entries recorded so far.
  auditTrail(): AuditEntry[] {
    return this.chain.toArray();
  }

  private merge(input: AnalyzeInput): AnalyzeInput {
    if (input.survival !== undefined || Object.keys(this.defaults).length === 0) return input;
    return { ...input, survival: this.defaults };
  }
}
