# @takk/bayespredicts - Technical Specification

**Version:** 1.0.0
**Status:** Stable
**License:** Apache-2.0

This document is the binding contract between `@takk/bayespredicts` and its consumers. Behavior described here is covered by SemVer: breaking changes require a major version bump and a deprecation cycle (see [SEMVER POLICY](#52-semver-policy)).

---

## 1. Purpose

BayesPredicts is a universal, zero-runtime-dependency library and CLI that turns the lifecycle history of a component into calibrated time-to-failure forecasts and a cost-aware restart decision. You feed in the events of a component, when it started, when it failed, when it was stopped, and when it was still running, and the engine answers the questions a reliability engineer actually asks, transparently:

- **Folding** lifecycle events into survival observations: each start-to-end span is one lifetime, marked as a failure or as right-censored when the component was still alive, and a renewed start is a new life.
- **Fitting** a Bayesian survival posterior: a Gamma-conjugate Exponential model for a constant hazard, or a Weibull model with an age-dependent hazard inferred over a grid of shapes, with right-censored observations contributing through the survival function.
- **Forecasting** the survival, hazard, mean time to failure, lifetime quantiles, the failure probability over a window, and the residual life, all conditional on the component's current age, with credible intervals.
- **Advising** whether to restart, by a risk-threshold rule or by the classic cost-optimal age-replacement model that minimizes long-run expected cost per unit time.
- **Comparing** cohorts, fitting a posterior per cohort, pooling a fleet baseline, and flagging the cohorts that are meaningfully shorter-lived than the fleet.
- **Proving** the prediction trail with a tamper-evident hash-chained audit log.

It is library-shaped, not service-shaped. There is no central server, no SaaS dependency, no SDK lock-in. The core is node-free; it runs in Node, edge runtimes, and the browser. It is a survival-analysis engine for Massive Intelligence (IM) systems and for any setting where a stream of lifetimes must be turned into calibrated failure forecasts.

---

## 2. Public surface

### 2.1 Entry points

The package ships fourteen functional subpath exports plus `./package.json`, each with separate `import` (ESM) and `require` (CJS) conditions and matching `.d.ts` / `.d.cts` files:

| Subpath | Use |
|---|---|
| `.` | Facade `analyze` / `MaintenanceMonitor`, plus the full toolkit and types |
| `./gamma` | `GammaPosterior`, the conjugate posterior over a non-negative rate that both models share |
| `./exponential` | `ExponentialSurvival`, the memoryless, constant-hazard model with a Lomax predictive |
| `./weibull` | `WeibullSurvival`, the age-dependent model as a finite mixture over a shape grid |
| `./survival` | `fitSurvival`, `fitExponential`, `fitWeibull`, and the automatic model choice |
| `./events` | `foldEvents`, `foldLives`, `foldEventsByCohort`, lifecycle events into observations |
| `./predict` | Conditional survival, failure probability, residual life, and `forecast` |
| `./advisor` | `advise`, `optimalRestartAge`, `expectedCostRate`, the restart policies |
| `./cohort` | `fitCohorts`, `compareCohorts`, `rankByReliability`, fleet regression detection |
| `./calculator` | `analyze` and the `MaintenanceMonitor` with an audit trail |
| `./adapter` | `bayesPredictsTool`, the framework-agnostic MCP and LLM tool definition |
| `./audit` | `AuditChain`, `verifyChain`, `sha256Hex`, an append-only SHA-256 hash chain over Web Crypto |
| `./node` | File loaders for JSON and CSV history (the only Node-only entry) |
| `./edge` | The node-free core, re-exported for edge runtimes and the browser |
| `./package.json` | Manifest access for tooling |

A `bayespredicts` binary is exposed via `package.json#bin -> ./dist/cli/index.js`.

### 2.2 Core types

```ts
type ComponentId = string;
type CohortId = string;
type ModelKind = "exponential" | "weibull";
type CredibleInterval = readonly [number, number];

interface SurvivalObservation {
  readonly duration: number;   // age reached, in any consistent time unit
  readonly censored: boolean;  // true if still alive at this age (right-censored); false if it failed
}

interface LifecycleEvent {
  readonly component: ComponentId;
  readonly kind: "start" | "failure" | "stop" | "censor";
  readonly at: number;
  readonly cohort?: CohortId;
}

interface SurvivalPosterior {
  readonly kind: ModelKind;
  readonly failures: number;            // observed failures folded in
  readonly exposure: number;            // total time on test folded in
  survival(t: number): number;          // posterior mean S(t) = P(lifetime > t)
  hazard(t: number): number;            // posterior mean instantaneous hazard
  cdf(t: number): number;               // 1 - survival(t)
  meanTimeToFailure(): number;          // posterior predictive mean, or Infinity when undefined
  quantile(p: number): number;          // lifetime quantile at probability p
  sample(rnd: () => number): number;    // one draw from the posterior predictive
}
```

### 2.3 Core API

#### `analyze(input: AnalyzeInput): AnalysisResult`

Runs the full pipeline in one call: it folds events into observations (or accepts observations directly), fits the survival posterior, forecasts conditional on the current age, and, when a policy is supplied, advises.

```ts
interface AnalyzeInput {
  observations?: readonly SurvivalObservation[]; // provide exactly one of observations or events
  events?: readonly LifecycleEvent[];
  foldOptions?: FoldOptions;                     // horizon, defaultCohort, strict
  survival?: SurvivalConfig;                     // model: "exponential" | "weibull" | "auto", priors
  age?: number;                                  // current age for the conditional forecast; default 0
  horizons?: readonly number[];                  // remaining-time windows; default scale-aware
  policy?: MaintenancePolicy;                    // when present, a recommendation is produced
  credibleMass?: number;                         // default 0.95
}

interface AnalysisResult {
  readonly model: "exponential" | "weibull";
  readonly failures: number;
  readonly exposure: number;
  readonly meanTimeToFailure: number;
  readonly shapePosteriorMean?: number;          // present when a Weibull was fitted or evaluated
  readonly forecast: Forecast;
  readonly recommendation?: Recommendation;      // present only when a policy was supplied
}
```

#### `fitSurvival(observations, config?): SurvivalFit`

Fits a posterior, choosing the model per `config.model`. The automatic choice fits the Weibull and keeps the parsimonious Exponential when the shape posterior is consistent with a constant hazard. `fitExponential` and `fitWeibull` fit a specific model directly.

```ts
interface SurvivalConfig {
  model?: "exponential" | "weibull" | "auto";    // default "auto"
  exponential?: ExponentialConfig;
  weibull?: WeibullConfig;
  autoCredibleMass?: number;                      // default 0.95
  autoShapeTolerance?: number;                    // default 0.2
}

interface SurvivalFit {
  readonly posterior: SurvivalPosterior;
  readonly model: "exponential" | "weibull";
  readonly shapePosteriorMean?: number;
  readonly shapeCredibleInterval?: readonly [number, number];
}
```

#### Prediction (`./predict`)

```ts
conditionalSurvival(posterior, age, extra): number;          // S(age + extra) / S(age)
survivalProbability(posterior, horizon, { age? }): number;
failureProbability(posterior, horizon, { age? }): number;    // headline maintenance number
hazardAt(posterior, age): number;
timeToFailureProbability(posterior, p, { age? }): number;    // remaining time until cumulative failure prob reaches p
meanResidualLife(posterior, { age? }): number;
residualLifeInterval(posterior, mass?, { age? }): CredibleInterval;
forecast(posterior, { age, horizons, credibleMass? }): Forecast;

interface Forecast {
  readonly age: number;
  readonly hazard: number;
  readonly meanResidualLife: number;
  readonly medianResidualLife: number;
  readonly residualLifeInterval: CredibleInterval;
  readonly failureProbabilityByHorizon: ReadonlyArray<{ horizon: number; probability: number }>;
}
```

#### Advisor (`./advisor`)

```ts
type MaintenancePolicy = RiskThresholdPolicy | CostOptimalPolicy;

interface RiskThresholdPolicy {
  kind: "risk-threshold";
  maxFailureProbability: number;   // in (0, 1)
  window: number;                  // look-ahead window
  maxHazard?: number;
  reviewInterval?: number;
}

interface CostOptimalPolicy {
  kind: "cost-optimal";
  plannedRestartCost: number;      // cost of a planned restart
  failureCost: number;             // cost of an unplanned failure
}

advise(posterior, policy, { age? }): Recommendation;
optimalRestartAge(posterior, plannedRestartCost, failureCost): OptimalRestart;
expectedCostRate(posterior, tau, plannedRestartCost, failureCost): number;

interface Recommendation {
  readonly action: "restart-now" | "monitor";
  readonly reason: string;
  readonly currentAge: number;
  readonly nextReviewIn?: number;
  readonly failureProbability?: number;
  readonly hazard?: number;
  readonly optimalRestartAge?: number;
  readonly expectedCostRate?: number;
}
```

### 2.4 Error model

A single error type carries a stable, machine-readable code. Callers branch on `error.code`, never on message text.

```
Error
 └─ BayesPredictsError  { code: BayesPredictsErrorCode }
```

| Code | Raised when |
|---|---|
| `INVALID_CONFIG` | A malformed option (a bad model name, a credible mass outside (0, 1), a CLI flag without a value) |
| `INVALID_PRIOR` | A Gamma prior with a negative shape or rate |
| `INVALID_OBSERVATION` | A non-finite or negative duration, a failure at age zero, zero total exposure, or a structurally impossible event stream |
| `INVALID_COMPONENT` | An operation referenced an unknown component |
| `INVALID_STATE` | An operation invalid for the current state, or Web Crypto unavailable |
| `INVALID_SNAPSHOT` | A malformed history file or audit chain |
| `NUMERIC` | A numeric domain error, for example a Gamma posterior whose parameters are not strictly positive |

### 2.5 Audit events

Each entry has `index`, `payload`, `timestamp` (caller-supplied or null), `previousHash`, and `hash`. `append` chains a SHA-256 hash over the canonicalized entry via the Web Crypto API; `head` returns the current tip hash; `verifyChain` recomputes the chain and returns `{ valid, brokenAt? }`. The seal is an integrity seal, not a digital signature: it proves a log was not altered after sealing, not who produced it. The log is tamper-evident, meaning alteration is detectable, not unalterable. Time is never read inside the library; timestamps are caller-supplied so hashing stays deterministic.

---

## 3. Architecture

```
+-------------------------------------------------+
| Caller code                                     |
| const r = analyze({ events, age, policy })      |
| r.forecast.failureProbabilityByHorizon          |
| r.recommendation.action                         |
+-----------------------+-------------------------+
                        | lifecycle events / observations
                        v
+-------------------------------------------------+
| Facade (calculator)                             |
| - Event collector (events)                       |
| - Survival models (gamma / exponential / weibull)|
| - Model choice (survival)                        |
| - Conditional forecast (predict)                 |
| - Restart advisor (advisor)                      |
| - Per-cohort comparison (cohort)                 |
| - Tool adapter (adapter)                         |
| - Audit trail (audit)                            |
+-----------------------+-------------------------+
                        | Forecast / Recommendation
                        v
                  Caller continues
```

### 3.1 The conjugate rate engine

The computational primitive is the `GammaPosterior` over a non-negative failure rate, parameterized by a shape (pseudo-failures) and a rate (pseudo-exposure). It exposes the mean, variance, mode, density, cumulative, quantile, an equal-tailed credible interval, and a seeded sample. Both survival models reduce to this engine: the Exponential rate is Gamma directly, and the Weibull transformed rate is Gamma at each fixed shape. The default prior contributes one pseudo-failure and no pseudo-exposure, so the posterior predictive mean lifetime equals total exposure over observed failures, the textbook mean-time-between-failures estimator, while the single pseudo-failure keeps the rate finite before the first real failure.

### 3.2 The Exponential model

`ExponentialSurvival` (`./exponential`) models a memoryless lifetime with a constant hazard. Integrating the Exponential survival over the Gamma posterior yields a Lomax (Pareto type II) tail, so survival, the cumulative failure probability, the mean time to failure, and the lifetime quantiles are exact closed forms. Right-censored observations add exposure without a failure.

### 3.3 The Weibull model

`WeibullSurvival` (`./weibull`) models an age-dependent hazard that rises with wear-out (shape above one) or falls with infant mortality (shape below one). The Weibull is not conjugate in general, but at a fixed shape the transformed rate is Gamma-conjugate on the transformed exposure, so a geometric grid over candidate shapes is weighted into a posterior by a numerically stable softmax of the marginal likelihood. The fitted posterior is a finite mixture of Gamma-rate components, one per shape; survival, hazard, and the mean time to failure are closed form per component, and quantiles invert the monotone mixture by bisection since the mixture has no closed-form inverse.

### 3.4 Model choice

`fitSurvival` (`./survival`) fits the requested model, or chooses automatically. The automatic choice fits the Weibull and keeps the parsimonious, constant-hazard Exponential when the posterior mean shape sits in a practical-equivalence band around one, or when the shape credible interval still spans one. A concentrated posterior can exclude one by a hair on genuinely memoryless data, so the band is what makes the choice stable.

### 3.5 Event collection

`foldEvents` / `foldLives` / `foldEventsByCohort` (`./events`) fold a stream of `start`, `failure`, `stop`, and `censor` events per component into survival observations. A start opens a life; a failure closes it as a failure; a stop or censor closes it as right-censored; a later start for the same component is a renewed life. Events are sorted, with end events ordered before starts at equal timestamps so a failure-then-restart at one instant is a renewal. Lives still open at the horizon are right-censored at it. Structurally impossible streams throw in strict mode (the default) or are repaired in non-strict mode.

### 3.6 Conditional prediction

The prediction layer (`./predict`) conditions every quantity on the component's current age through `S(age + t) / S(age)`. It returns the conditional survival, the failure probability over a window, the instantaneous hazard, the mean and median residual life, a credible interval on the residual life, the remaining time until a target cumulative failure probability, and a structured `forecast` over several horizons.

### 3.7 The restart advisor

`advise`, `optimalRestartAge`, and `expectedCostRate` (`./advisor`) decide when to restart. The risk-threshold policy restarts once the windowed failure probability or the hazard crosses a limit. The cost-optimal policy implements the classic age-replacement model: it finds the restart age that minimizes the long-run expected cost per unit time, trading a planned restart against a costlier unplanned failure, by a grid scan and a golden-section refinement. A memoryless lifetime yields run-to-failure on its own, which the model returns as an infinite optimal age.

### 3.8 Per-cohort and fleet reliability

`fitCohorts`, `compareCohorts`, and `rankByReliability` (`./cohort`) fit a posterior per cohort, pool every cohort into a fleet baseline, rank cohorts worst-first by mean time to failure, and flag the cohorts whose mean time to failure falls below the fleet baseline by more than a configurable tolerance. A regressing batch surfaces as a regression instead of being averaged into a healthy fleet number.

### 3.9 The calculator and monitor

`analyze` (`./calculator`) ties the pipeline together in one call. `MaintenanceMonitor` wraps the same pipeline with a tamper-evident audit chain, appending each analysis so every automated prediction can be replayed and verified later. It applies a default survival configuration unless one is supplied per call.

### 3.10 The tool adapter

`bayesPredictsTool` (`./adapter`) exposes the whole pipeline as a framework-agnostic tool: a name (`bayespredicts_forecast`), a description, a JSON Schema for the input, and a handler. The shape matches what MCP servers and LLM tool-calling APIs expect. Input arriving from a model is validated defensively, and the output is made JSON-safe (non-finite numbers become null) so it survives serialization across a tool boundary.

### 3.11 Audit trail

`AuditChain` (`./audit`) records forecasts and decisions append-only. `append` chains a SHA-256 hash over the canonicalized entry via the Web Crypto API; `verifyChain` recomputes and reports the first broken index; `sha256Hex` is the underlying digest. Canonical JSON serialization (key-sorted) makes the chain reproducible across runtimes. The log is tamper-evident: any alteration of a past entry breaks the chain and is detected.

---

## 4. Operational SLOs

The library is small; targets here are runtime characteristics, not service SLOs.

| Target | Budget |
|---|---|
| Runtime dependencies (required) | 0 |
| ESM core facade (`import { analyze }`) | <= 6 KB brotli |
| Exponential model | exact closed form (Lomax predictive) |
| Weibull model | finite mixture over the shape grid; quantiles by bounded bisection |
| Calibration | measured by simulation-based calibration, not asserted |
| Engines | Node >= 20.0.0, tested on 20, 22, and 24 |
| Node-free core | the audit seal uses Web Crypto, not node:crypto |

Bundle budgets are enforced by `size-limit` in CI.

Optional peers `@takk/keymesh` and `@takk/modelchain` are not required to run; they are integration points and the core takes no dependency on them.

---

## 5. Stability promise

### 5.1 What counts as the public API

For 1.0.0 onward:

- Every name exported from the root and from each subpath export.
- Every type, interface, class shape, function signature, and discriminated-union variant reachable from those exports.
- The shape of `AnalyzeInput`, `AnalysisResult`, `SurvivalObservation`, `LifecycleEvent`, `SurvivalPosterior`, `Forecast`, `Recommendation`, `MaintenancePolicy`, the cohort types, and every audit type.
- The CLI flags and subcommands of `bayespredicts` and its exit codes.
- The JSON schema of the tool input and of an audit chain.

Not part of the public API:

- Anything inside `src/` that is not re-exported from a public entry point.
- The internal numerics of the models (the special functions, the shape grid resolution).
- The format of any debug output.

### 5.2 SemVer policy

First cut is 1.0.0.

| Change | Bump |
|---|---|
| Bug fix, internal refactor, doc-only | patch (`1.0.0 -> 1.0.1`) |
| New optional export, new optional field, new model, new entry point | minor (`1.0.0 -> 1.1.0`) |
| Removing or renaming an export, a signature change, an audit-chain schema change, a CLI flag removal | major (`1.0.0 -> 2.0.0`), only after a deprecation cycle |

Prerelease channels are `alpha`, `beta`, and `rc`, published under the matching npm dist-tag.

### 5.3 Deprecation policy

Breaking a public API requires:

1. **Announce** the deprecation in a minor release of the current major: add `@deprecated` JSDoc on the export.
2. **Ship** the deprecated API for at least one further minor of the same major. Consumers must always have a non-deprecated path.
3. **Remove** only in the next major release, accompanied by a `MIGRATING.md` with a migration recipe.

Security-driven exceptions ship in the next patch across all supported majors with a `### Security` CHANGELOG entry. Report security issues to davcavalcante@proton.me.

### 5.4 License and provenance invariants

- License stays Apache-2.0 within a major.
- `NOTICE` is preserved verbatim in the tarball.
- Every release is published with npm provenance (`--provenance`, an OIDC SLSA attestation by GitHub Actions). Consumers can verify via `npm view @takk/bayespredicts@<version> --json | jq .dist.attestations`.

---

## 6. CLI

The `bayespredicts` binary exposes four subcommands. History is a JSON array of lifecycle events or of observations (`{ duration, censored }`), or a CSV with `duration,censored` columns.

### 6.1 `fit`

Fits a survival model from a history file and prints the posterior summary: the chosen model, the observed failures, the total exposure, the mean time to failure, and the Weibull shape when applicable.

### 6.2 `predict`

Forecasts time-to-failure at a current age over one or more horizons, printing the hazard, the mean and median residual life, the residual-life credible interval, and the failure probability per horizon.

### 6.3 `advise`

Recommends whether to restart under a policy: `--max-failure-prob` with `--window` for a risk-threshold rule, or `--planned-cost` with `--failure-cost` for the cost-optimal rule.

| Flag | Meaning |
|---|---|
| `--format` | Input kind: `events` or `observations` (auto-detected otherwise) |
| `--model` | Model family: `exponential`, `weibull`, or `auto` (default `auto`) |
| `--age` | Current age of the component (predict, advise; default 0) |
| `--horizon` | A look-ahead window (predict; repeatable) |
| `--json` | Emit machine-readable JSON instead of text |

### 6.4 `audit-verify`

Verifies the integrity of an audit-chain JSON file.

### 6.5 Exit codes

| Code | Meaning |
|---|---|
| `0` | Success |
| `2` | Usage or input error (bad flags, missing file, malformed input) |
| `10` | A restart-now recommendation (advise) |
| `20` | A broken audit chain (audit-verify) |

---

## 7. Runtime expectations

- BayesPredicts is a library; it does not call out to any service at import time and makes no outbound network calls of its own.
- The Exponential model is exact in closed form. The Weibull shape is inferred over a grid, and its quantiles invert the mixture numerically; both are deterministic given the same data.
- All stochastic routines (the posterior-predictive sample, the value benchmark) are driven by a seedable generator, so a forecast is reproducible and therefore auditable.
- The advisor produces a restart recommendation; it does not restart your components. Your orchestrator consumes the decision and acts.
- Forecasts and credible intervals are calibrated GIVEN the model. The numbers are exactly as trustworthy as the model family fits the true lifetime; the calibration is measured by simulation, and a misspecified model is shown to break calibration rather than hide it.
- The only asynchronous surfaces are the audit append and verify, which await the Web Crypto digest, and the file loaders, which await disk reads.

---

## 8. Test surface

- Unit tests for every module: the special functions, the random generators, the Gamma posterior, the Exponential and Weibull models, the model choice, the event collector, the prediction layer, the advisor, the cohort comparison, the audit chain, the calculator, the tool adapter, the node loaders, and the CLI.
- Oracle tests that verify the survival functions against Monte Carlo simulation, recover the true parameters from simulated data, and verify the cost-optimal advisor yields run-to-failure for memoryless lifetimes.
- Simulation-based calibration that measures the empirical coverage of the credible intervals and demonstrates that a misspecified model breaks calibration.
- A distribution smoke test that exercises the compiled ESM and CJS artifacts and spawns the compiled CLI as a single Node process.
- Runnable examples and benchmarks that import the compiled `dist` and produce every number from real execution.

Coverage thresholds enforced via `vitest.config.ts`: `lines >= 80`, `functions >= 80`, `statements >= 80`, `branches >= 80`.

---

## 9. Non-goals (in 1.0)

- Streaming, incremental `observe(event)` updates (the 1.0 fit is batch over a history; the conjugate structure makes streaming a planned addition).
- Drift and change-point detection on the failure-rate posterior (planned for a later release).
- Competing risks, a separate survival curve per failure mode (the 1.0 model treats one failure type; planned for a later release).
- Covariate-aware (Cox-style) models (the 1.0 models are univariate lifetimes; planned for a later release).
- Turnkey orchestrator integrations that act on the recommendation (the 1.0 advisor recommends; your orchestrator acts; bindings planned for a later release).
- Signed and timestamped audit seals (the current seal is integrity-only and tamper-evident, not a signature).
- A hosted forecasting dashboard and federated reliability sharing (separate products).

---

**Owner:** David C Cavalcante, davcavalcante@proton.me, Takk Innovate Studio, https://takk.ag
**Repository:** github.com/davccavalcante/bayespredicts
