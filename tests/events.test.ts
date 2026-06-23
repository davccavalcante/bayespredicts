import { describe, expect, it } from "vitest";
import { foldEvents, foldEventsByCohort, foldLives, toObservations } from "../src/events/index.js";
import type { LifecycleEvent } from "../src/types.js";

describe("foldEvents", () => {
  it("turns a start-failure pair into an uncensored observation", () => {
    const observations = foldEvents([
      { component: "a", kind: "start", at: 0 },
      { component: "a", kind: "failure", at: 5 },
    ]);
    expect(observations).toEqual([{ duration: 5, censored: false }]);
  });

  it("treats stop and censor as right-censored", () => {
    const stopped = foldEvents([
      { component: "a", kind: "start", at: 0 },
      { component: "a", kind: "stop", at: 4 },
    ]);
    expect(stopped[0]).toEqual({ duration: 4, censored: true });
    const censored = foldEvents([
      { component: "b", kind: "start", at: 1 },
      { component: "b", kind: "censor", at: 6 },
    ]);
    expect(censored[0]).toEqual({ duration: 5, censored: true });
  });

  it("censors lives still open at the horizon", () => {
    expect(foldEvents([{ component: "a", kind: "start", at: 0 }], { horizon: 10 })).toEqual([
      { duration: 10, censored: true },
    ]);
  });

  it("uses the latest event time as the implicit horizon", () => {
    const observations = foldEvents([
      { component: "a", kind: "start", at: 0 },
      { component: "b", kind: "start", at: 2 },
      { component: "b", kind: "failure", at: 8 },
    ]);
    expect(observations).toContainEqual({ duration: 8, censored: true });
    expect(observations).toContainEqual({ duration: 6, censored: false });
  });

  it("models restarts as renewed lives", () => {
    const observations = foldEvents([
      { component: "a", kind: "start", at: 0 },
      { component: "a", kind: "failure", at: 2 },
      { component: "a", kind: "start", at: 2 },
      { component: "a", kind: "failure", at: 5 },
    ]);
    expect(observations).toEqual([
      { duration: 2, censored: false },
      { duration: 3, censored: false },
    ]);
  });

  it("sorts out-of-order events", () => {
    const observations = foldEvents([
      { component: "a", kind: "failure", at: 5 },
      { component: "a", kind: "start", at: 0 },
    ]);
    expect(observations).toEqual([{ duration: 5, censored: false }]);
  });

  it("throws on an orphan end in strict mode", () => {
    expect(() => foldEvents([{ component: "a", kind: "failure", at: 5 }])).toThrow();
  });

  it("throws on a double start in strict mode", () => {
    expect(() =>
      foldEvents([
        { component: "a", kind: "start", at: 0 },
        { component: "a", kind: "start", at: 1 },
      ]),
    ).toThrow();
  });

  it("closes a double start as censored in non-strict mode", () => {
    const observations = foldEvents(
      [
        { component: "a", kind: "start", at: 0 },
        { component: "a", kind: "start", at: 1 },
        { component: "a", kind: "failure", at: 4 },
      ],
      { strict: false, horizon: 4 },
    );
    expect(observations).toContainEqual({ duration: 1, censored: true });
    expect(observations).toContainEqual({ duration: 3, censored: false });
  });

  it("skips an orphan end in non-strict mode", () => {
    expect(foldEvents([{ component: "a", kind: "failure", at: 5 }], { strict: false })).toEqual([]);
  });

  it("throws on a failure at its own start instant", () => {
    expect(() =>
      foldEvents([
        { component: "a", kind: "start", at: 5 },
        { component: "a", kind: "failure", at: 5 },
      ]),
    ).toThrow();
  });

  it("rejects non-finite timestamps", () => {
    expect(() => foldEvents([{ component: "a", kind: "start", at: Number.NaN }])).toThrow();
  });
});

describe("foldEventsByCohort", () => {
  it("groups observations by cohort", () => {
    const events: LifecycleEvent[] = [
      { component: "a", kind: "start", at: 0, cohort: "x" },
      { component: "a", kind: "failure", at: 3, cohort: "x" },
      { component: "b", kind: "start", at: 0, cohort: "y" },
      { component: "b", kind: "failure", at: 6, cohort: "y" },
    ];
    const grouped = foldEventsByCohort(events);
    expect(grouped.get("x")).toEqual([{ duration: 3, censored: false }]);
    expect(grouped.get("y")).toEqual([{ duration: 6, censored: false }]);
  });

  it("uses the default cohort when none is given", () => {
    const grouped = foldEventsByCohort(
      [
        { component: "a", kind: "start", at: 0 },
        { component: "a", kind: "failure", at: 3 },
      ],
      { defaultCohort: "fallback" },
    );
    expect(grouped.get("fallback")).toBeDefined();
  });
});

describe("foldLives and toObservations", () => {
  it("records the cohort and timing of each life", () => {
    const lives = foldLives([
      { component: "a", kind: "start", at: 1, cohort: "c" },
      { component: "a", kind: "failure", at: 4, cohort: "c" },
    ]);
    expect(lives[0]).toMatchObject({
      component: "a",
      cohort: "c",
      start: 1,
      end: 4,
      duration: 3,
      censored: false,
    });
    expect(toObservations(lives)).toEqual([{ duration: 3, censored: false }]);
  });
});
