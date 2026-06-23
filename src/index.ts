// The public surface of BayesPredicts. Everything exported here is node-free, so
// importing the package root is safe in Node, the browser, and edge runtimes
// alike; the only Node-specific helpers live behind the "./node" subpath. The
// library is the Bayesian survival-analysis layer for predictive maintenance of
// agents and infrastructure: fold lifecycle history into observations, fit an
// Exponential or Weibull posterior, forecast time-to-failure conditional on
// current age, decide when to restart, and keep a tamper-evident record of every
// prediction.

export {
  bayesPredictsTool,
  describeTool,
  type JsonSafe,
  type JsonSchema,
  parseAnalyzeInput,
  parseEvents,
  parseObservations,
  runTool,
  TOOL_INPUT_SCHEMA,
  TOOL_NAME,
  type ToolDefinition,
  type ToolDescriptor,
  toJsonSafe,
} from "./adapter/index.js";
export {
  type AdviseOptions,
  advise,
  type CostOptimalPolicy,
  expectedCostRate,
  type MaintenancePolicy,
  type OptimalRestart,
  optimalRestartAge,
  type Recommendation,
  type RiskThresholdPolicy,
} from "./advisor/index.js";
export {
  type AppendOptions,
  AuditChain,
  type AuditEntry,
  GENESIS_HASH,
  sha256Hex,
  type VerificationResult,
  verifyChain,
} from "./audit/index.js";
export {
  type AnalysisResult,
  type AnalyzeInput,
  analyze,
  MaintenanceMonitor,
  type MaintenanceMonitorOptions,
} from "./calculator/index.js";

export { canonicalize } from "./canonical.js";
export {
  type CohortSummary,
  type CompareOptions,
  compareCohorts,
  FLEET_COHORT,
  type FleetComparison,
  fitCohorts,
  rankByReliability,
} from "./cohort/index.js";
export { BayesPredictsError, type BayesPredictsErrorCode } from "./errors.js";
export {
  type FoldOptions,
  foldEvents,
  foldEventsByCohort,
  foldLives,
  type Life,
  toObservations,
} from "./events/index.js";
export { type ExponentialConfig, ExponentialSurvival } from "./exponential/index.js";
export { DEFAULT_GAMMA_PRIOR, GammaPosterior, type GammaPrior } from "./gamma/index.js";
export {
  betaCdf,
  betaln,
  betaQuantile,
  gammaCdf,
  gammaQuantile,
  lgamma,
  lowerRegularizedGamma,
  regularizedIncompleteBeta,
} from "./mathspecial.js";
export {
  type ConditionOptions,
  conditionalSurvival,
  type Forecast,
  type ForecastOptions,
  failureProbability,
  forecast,
  hazardAt,
  meanResidualLife,
  residualLifeInterval,
  sampleResidualLife,
  survivalProbability,
  timeToFailureProbability,
} from "./predict/index.js";
export {
  mulberry32,
  sampleBeta,
  sampleCategorical,
  sampleExponential,
  sampleGamma,
  sampleWeibull,
  standardNormal,
} from "./rng.js";
export {
  fitExponential,
  fitSurvival,
  fitWeibull,
  type SurvivalConfig,
  type SurvivalFit,
  type SurvivalModelChoice,
} from "./survival/index.js";
export type {
  CohortId,
  ComponentId,
  CredibleInterval,
  LifecycleEvent,
  ModelKind,
  RandomSource,
  SurvivalObservation,
  SurvivalPosterior,
} from "./types.js";
export {
  defaultShapeGrid,
  type WeibullComponent,
  type WeibullConfig,
  WeibullSurvival,
} from "./weibull/index.js";
