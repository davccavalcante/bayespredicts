// Shared type vocabulary for BayesPredicts, the Bayesian survival-analysis layer
// for predictive maintenance of agents and infrastructure. These are pure type
// declarations with no runtime weight; the models live in the sibling modules.
// The domain is small: a component lives for some duration and then either fails
// (an observed event) or is still running when we look (a right-censored event),
// and from a stream of such durations we infer when the next failure is likely
// and whether to restart preemptively. Built for Massive Intelligence (IM)
// infrastructure and the non-human entities (NHEs) that must forecast their own
// failures before they happen.

export type ComponentId = string;
export type CohortId = string;

// A seedable source of uniforms in [0, 1), threaded through every stochastic
// routine so a forecast is reproducible and therefore auditable.
export type RandomSource = () => number;

// One survival observation: a component lived for `duration` time units and then
// either failed (censored false) or was still alive at that point (censored
// true, a right-censored observation that still informs the posterior).
export interface SurvivalObservation {
  readonly duration: number;
  readonly censored: boolean;
}

// A lifecycle event for one component, the raw input the event collector folds
// into survival observations.
export interface LifecycleEvent {
  readonly component: ComponentId;
  readonly kind: "start" | "failure" | "stop" | "censor";
  readonly at: number;
  readonly cohort?: CohortId;
}

// The survival model family.
export type ModelKind = "exponential" | "weibull";

// A closed interval [low, high], used for credible intervals.
export type CredibleInterval = readonly [number, number];

// The behavior every fitted survival posterior exposes. Implementations are the
// Gamma-Exponential conjugate posterior and the Weibull posterior; the prediction
// and advisor layers operate over this interface, so they work unchanged across
// models.
export interface SurvivalPosterior {
  readonly kind: ModelKind;
  // Number of observed failures and total time on test folded in so far.
  readonly failures: number;
  readonly exposure: number;
  // The survival function S(t) = P(lifetime > t), posterior mean.
  survival(t: number): number;
  // The hazard rate h(t), posterior mean.
  hazard(t: number): number;
  // The cumulative distribution F(t) = 1 - S(t), posterior mean.
  cdf(t: number): number;
  // The mean time to failure under the posterior predictive.
  meanTimeToFailure(): number;
  // The time t at which the posterior-predictive CDF reaches p (a quantile of
  // the predicted lifetime).
  quantile(p: number): number;
  // Draw one lifetime from the posterior predictive distribution.
  sample(rnd: RandomSource): number;
}
