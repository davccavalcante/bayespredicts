import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Heavy survival-fit tests (cost-optimal restart search over a Weibull mixture) run well
    // under 2s locally but cross the default 5s budget under V8 coverage on slower CI runners.
    // A generous ceiling keeps coverage runs deterministic while still catching a true hang.
    testTimeout: 30000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/cli/index.ts", "src/types.ts"],
      thresholds: {
        statements: 80,
        branches: 80,
        functions: 80,
        lines: 80,
      },
    },
  },
});
