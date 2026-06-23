# Privacy Notice, BayesPredicts

This notice describes what data `@takk/bayespredicts` processes when you install
and run it. BayesPredicts is an npm library and CLI that runs entirely inside
your own process and infrastructure. The author (David C Cavalcante) hosts no
service, sees no traffic, and collects no telemetry.

Last updated: **2026-06-23**.

---

## 1. What BayesPredicts is, and isn't

BayesPredicts is a library you install and run in your own environment. There is
**no BayesPredicts cloud**, no account, no sign-up. The author does not host any
endpoint that your installation talks to. BayesPredicts makes **no outbound network
calls of its own**: it fits a survival model from the lifecycle history you supply
and computes calibrated forecasts from it. It does not observe your components and
does not call out to your infrastructure. The collection of lifecycle events, and
any telemetry that produces them, belongs entirely to your application.

---

## 2. Data BayesPredicts processes (in your process)

### 2.1 History (in memory)

You feed the lifecycle events of a component, or ready-made observations of a
duration and a censored flag, to `analyze({ events })` or to a model fit. For each
observation (a component identifier and the durations and flags **you** supply),
BayesPredicts holds in process memory the observations, the fitted posterior (a
small set of numbers), and the computed forecast. The component identifiers are
strings you supply; BayesPredicts does not interpret them.

### 2.2 In-memory state (default)

By default this state lives only in process memory and is discarded on exit. The
fitted posterior is a small set of numbers, the shape and rate of the model, that
you can serialize wherever you like, entirely under your control.

### 2.3 File input (only if you use the node loaders)

If you use the loaders from `@takk/bayespredicts/node`, BayesPredicts **reads** the
history file you point it at (a JSON array of events or observations, or a CSV with
`duration,censored` columns). It does not write a store of its own.

**No secrets involved.** The history contains only the component identifiers you
chose, durations, censored flags, and timestamps. No API keys, no log payloads,
no raw telemetry are involved at any point, because BayesPredicts never sees them.

A history file reveals operational metadata (which components you track and how
long they lived). If your component identifiers themselves encode anything
sensitive, that is your choice and your responsibility. Treat the file according to
your own threat model; a typical project simply adds it to `.gitignore`.

### 2.4 Audit log (only if you enable it)

If you record forecasts in an `AuditChain` from `@takk/bayespredicts/audit`, each
forecast or decision is appended to a tamper-evident, hash-chained log. The entry
carries the payload you pass it (for example the failure probability and the
restart action) and an optional, caller-supplied timestamp. Do not place secrets or
personal data in any value you log. The chain can be serialized and verified
locally; it is never transmitted anywhere.

---

## 3. Data BayesPredicts does NOT collect

- **No telemetry to the author.** BayesPredicts makes zero outbound network calls to
  the author's infrastructure. Nothing leaves your process.
- **No analytics.** No usage statistics, no error reporting, no fingerprinting.
- **No third-party SDK that phones home.** BayesPredicts has zero required runtime
  dependencies. Every `@takk` sibling is an optional peer you install explicitly.

---

## 4. GDPR and LGPD posture

BayesPredicts processes component identifiers and durations, not end-user personal
data. The history you feed it is **your** data under **your** control, and the
library never persists raw telemetry or log content because it never receives any.

For operators in scope of **GDPR** or **LGPD**:

- **Minimisation**: BayesPredicts holds only component identifiers, durations,
  censored flags, and timestamps, in memory unless you serialize them yourself.
- **Right to erasure**: discard the history file and any audit chain you saved to
  remove all persisted state.
- **Portability**: the history and the audit chain are plain JSON and portable by
  construction.

If you choose component identifiers that contain personal data, that flow is
governed by your own privacy program, not by BayesPredicts.

---

## 5. Security disclosure

See [`SECURITY.md`](./SECURITY.md) for vulnerability reports and the threat
model. The author can be reached at **davcavalcante@proton.me** (preferred) or
**say@takk.ag** (Takk relay) with the `[SECURITY]` prefix.

---

## 6. Children

BayesPredicts is developer infrastructure with no user-facing surface and no
features directed at children. It is not intended for direct use by children
under 13.

---

## 7. Changes to this notice

This file is versioned in git alongside the code. Material changes are announced
in [`CHANGELOG.md`](./CHANGELOG.md) and in the next release notes on GitHub.

---

## 8. Contact

- General (author): **davcavalcante@proton.me**
- Takk relay: **say@takk.ag**
- LinkedIn: <https://linkedin.com/in/hellodav>
- Security: **davcavalcante@proton.me** (or **say@takk.ag**) with the
  `[SECURITY]` prefix (see [`SECURITY.md`](./SECURITY.md)).
