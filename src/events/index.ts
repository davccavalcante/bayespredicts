// The event collector. Real telemetry arrives as a stream of lifecycle events,
// not as tidy durations: a component starts, runs, and then either fails, is
// stopped deliberately, or is still running when the observation window closes.
// This module folds such a stream into the survival observations the models
// consume, turning each start-to-end span into one lifetime and marking it
// censored when the component did not actually fail. A component that starts
// again after ending is treated as a renewed life, so repeated failures of the
// same component become repeated observations.

import { invariant } from "../errors.js";
import type { CohortId, ComponentId, LifecycleEvent, SurvivalObservation } from "../types.js";

export interface FoldOptions {
  // The end of the observation window. Lives still open at the end are censored
  // here. Defaults to the latest event time, so open lives are censored at the
  // last moment they were known to be alive.
  readonly horizon?: number;
  // Cohort assigned to a life whose start carries no cohort. Defaults to
  // "default".
  readonly defaultCohort?: CohortId;
  // When true (the default), structurally impossible streams throw. When false,
  // an end event with no open life is skipped and a second start silently closes
  // the previous life as censored.
  readonly strict?: boolean;
}

// One reconstructed lifetime.
export interface Life {
  readonly component: ComponentId;
  readonly cohort: CohortId;
  readonly start: number;
  readonly end: number;
  readonly duration: number;
  readonly censored: boolean;
}

const DEFAULT_COHORT = "default";

// Order at equal timestamps: an end is processed before a start, so a component
// that fails and restarts at the same instant closes its old life before opening
// the new one (a renewal) rather than tripping the still-open guard.
function kindOrder(kind: LifecycleEvent["kind"]): number {
  return kind === "start" ? 1 : 0;
}

function sortEvents(events: readonly LifecycleEvent[]): LifecycleEvent[] {
  return events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => {
      if (a.event.at !== b.event.at) return a.event.at - b.event.at;
      const order = kindOrder(a.event.kind) - kindOrder(b.event.kind);
      return order !== 0 ? order : a.index - b.index;
    })
    .map((entry) => entry.event);
}

interface OpenLife {
  readonly start: number;
  readonly cohort: CohortId;
}

// Fold a stream of lifecycle events into reconstructed lifetimes.
export function foldLives(events: Iterable<LifecycleEvent>, options: FoldOptions = {}): Life[] {
  const strict = options.strict ?? true;
  const defaultCohort = options.defaultCohort ?? DEFAULT_COHORT;
  const all = sortEvents([...events]);

  let horizon = options.horizon;
  if (horizon === undefined) {
    for (const event of all) {
      invariant(
        Number.isFinite(event.at),
        "INVALID_OBSERVATION",
        `Event timestamp must be finite, received ${event.at} for component ${event.component}.`,
      );
      if (horizon === undefined || event.at > horizon) horizon = event.at;
    }
  }

  const open = new Map<ComponentId, OpenLife>();
  const lives: Life[] = [];

  // Sorting (ends before starts at equal timestamps) and the horizon guard below
  // together ensure end >= life.start and that a failure never shares its start's
  // instant, so the duration is always non-negative and positive for failures.
  const close = (component: ComponentId, life: OpenLife, end: number, censored: boolean): void => {
    lives.push({
      component,
      cohort: life.cohort,
      start: life.start,
      end,
      duration: end - life.start,
      censored,
    });
  };

  for (const event of all) {
    invariant(
      Number.isFinite(event.at),
      "INVALID_OBSERVATION",
      `Event timestamp must be finite, received ${event.at} for component ${event.component}.`,
    );
    const existing = open.get(event.component);
    if (event.kind === "start") {
      if (existing !== undefined) {
        invariant(
          !strict,
          "INVALID_OBSERVATION",
          `Component ${event.component} started again before its previous life ended.`,
        );
        close(event.component, existing, event.at, true);
      }
      open.set(event.component, { start: event.at, cohort: event.cohort ?? defaultCohort });
      continue;
    }
    // An end event: failure, stop, or censor.
    if (existing === undefined) {
      invariant(
        !strict,
        "INVALID_OBSERVATION",
        `Component ${event.component} received a ${event.kind} event with no open life.`,
      );
      continue;
    }
    close(event.component, existing, event.at, event.kind !== "failure");
    open.delete(event.component);
  }

  if (open.size > 0) {
    invariant(
      horizon !== undefined,
      "INVALID_OBSERVATION",
      "Open lives remain but no horizon could be determined.",
    );
    for (const [component, life] of open) {
      invariant(
        horizon >= life.start,
        "INVALID_OBSERVATION",
        `Horizon ${horizon} precedes the start ${life.start} of component ${component}.`,
      );
      close(component, life, horizon, true);
    }
  }

  return lives;
}

// Reduce reconstructed lifetimes to plain survival observations.
export function toObservations(lives: Iterable<Life>): SurvivalObservation[] {
  const observations: SurvivalObservation[] = [];
  for (const life of lives) {
    observations.push({ duration: life.duration, censored: life.censored });
  }
  return observations;
}

// Fold events straight to survival observations.
export function foldEvents(
  events: Iterable<LifecycleEvent>,
  options?: FoldOptions,
): SurvivalObservation[] {
  return toObservations(foldLives(events, options));
}

// Fold events to survival observations grouped by cohort, ready for per-cohort
// fitting.
export function foldEventsByCohort(
  events: Iterable<LifecycleEvent>,
  options?: FoldOptions,
): Map<CohortId, SurvivalObservation[]> {
  const grouped = new Map<CohortId, SurvivalObservation[]>();
  for (const life of foldLives(events, options)) {
    const bucket = grouped.get(life.cohort);
    const observation: SurvivalObservation = { duration: life.duration, censored: life.censored };
    if (bucket === undefined) grouped.set(life.cohort, [observation]);
    else bucket.push(observation);
  }
  return grouped;
}
