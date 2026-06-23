// The survival fitting entry point. It ties the conjugate Gamma engine to the
// two lifetime models and chooses between them when asked. The Exponential is
// the parsimonious baseline (constant hazard); the Weibull generalizes it with
// an age-dependent hazard. Because the Weibull recovers the Exponential at shape
// one, the automatic choice fits the Weibull and keeps the simpler Exponential
// whenever the shape posterior is consistent with one, so a constant hazard is
// never dressed up as wear-out on thin data.

import { invariant } from "../errors.js";
import { type ExponentialConfig, ExponentialSurvival } from "../exponential/index.js";
import type { SurvivalObservation, SurvivalPosterior } from "../types.js";
import { type WeibullConfig, WeibullSurvival } from "../weibull/index.js";

export { type ExponentialConfig, ExponentialSurvival } from "../exponential/index.js";
export { DEFAULT_GAMMA_PRIOR, GammaPosterior, type GammaPrior } from "../gamma/index.js";
export type {
  CredibleInterval,
  ModelKind,
  RandomSource,
  SurvivalObservation,
  SurvivalPosterior,
} from "../types.js";
export {
  defaultShapeGrid,
  type WeibullComponent,
  type WeibullConfig,
  WeibullSurvival,
} from "../weibull/index.js";

// Which lifetime model to fit. "auto" fits the Weibull and falls back to the
// Exponential when the shape posterior is consistent with a constant hazard.
export type SurvivalModelChoice = "exponential" | "weibull" | "auto";

export interface SurvivalConfig {
  // Model family. Defaults to "auto".
  readonly model?: SurvivalModelChoice;
  // Configuration forwarded to the Exponential fit.
  readonly exponential?: ExponentialConfig;
  // Configuration forwarded to the Weibull fit.
  readonly weibull?: WeibullConfig;
  // Credible mass used by the automatic choice when testing whether the shape
  // posterior contains one. Defaults to 0.95.
  readonly autoCredibleMass?: number;
  // Half-width of the practical-equivalence band around shape one. The automatic
  // choice keeps the Exponential when the posterior mean shape lands within
  // 1 +/- this tolerance, treating a near-unit shape as a constant hazard for
  // parsimony. Defaults to 0.2.
  readonly autoShapeTolerance?: number;
}

// The outcome of an automatic fit: the chosen posterior plus why it was chosen.
export interface SurvivalFit {
  readonly posterior: SurvivalPosterior;
  readonly model: "exponential" | "weibull";
  // Present when a Weibull was fitted, even if the Exponential was ultimately
  // chosen, so the shape evidence behind the decision stays visible.
  readonly shapePosteriorMean?: number;
  readonly shapeCredibleInterval?: readonly [number, number];
}

// Fit the Exponential survival model.
export function fitExponential(
  observations: Iterable<SurvivalObservation>,
  config?: ExponentialConfig,
): ExponentialSurvival {
  return ExponentialSurvival.fit(observations, config);
}

// Fit the Weibull survival model.
export function fitWeibull(
  observations: Iterable<SurvivalObservation>,
  config?: WeibullConfig,
): WeibullSurvival {
  return WeibullSurvival.fit(observations, config);
}

// Fit a survival posterior, choosing the model per `config.model`. The
// observations are materialized once so they can be fed to more than one fit.
export function fitSurvival(
  observations: Iterable<SurvivalObservation>,
  config: SurvivalConfig = {},
): SurvivalFit {
  const model = config.model ?? "auto";
  const data = [...observations];

  if (model === "exponential") {
    return { posterior: fitExponential(data, config.exponential), model: "exponential" };
  }
  if (model === "weibull") {
    const weibull = fitWeibull(data, config.weibull);
    return {
      posterior: weibull,
      model: "weibull",
      shapePosteriorMean: weibull.shapePosteriorMean(),
      shapeCredibleInterval: weibull.shapeCredibleInterval(),
    };
  }

  const mass = config.autoCredibleMass ?? 0.95;
  invariant(
    mass > 0 && mass < 1,
    "INVALID_CONFIG",
    `autoCredibleMass must lie in (0, 1), received ${mass}.`,
  );
  const tolerance = config.autoShapeTolerance ?? 0.2;
  invariant(
    tolerance > 0 && tolerance < 1,
    "INVALID_CONFIG",
    `autoShapeTolerance must lie in (0, 1), received ${tolerance}.`,
  );
  const weibull = fitWeibull(data, config.weibull);
  const interval = weibull.shapeCredibleInterval(mass);
  const shapeMean = weibull.shapePosteriorMean();
  // Parsimony: keep the constant-hazard Exponential when the shape sits in a
  // practical-equivalence band around one, or when the credible interval still
  // spans one. A concentrated posterior can exclude one by a hair on genuinely
  // memoryless data, so the band is what makes the choice stable.
  const constantHazardPlausible =
    (shapeMean >= 1 - tolerance && shapeMean <= 1 + tolerance) ||
    (interval[0] <= 1 && interval[1] >= 1);
  if (constantHazardPlausible) {
    return {
      posterior: fitExponential(data, config.exponential),
      model: "exponential",
      shapePosteriorMean: shapeMean,
      shapeCredibleInterval: interval,
    };
  }
  return {
    posterior: weibull,
    model: "weibull",
    shapePosteriorMean: shapeMean,
    shapeCredibleInterval: interval,
  };
}
