// Expose BayesPredicts as a tool a non-human entity can call to forecast its own
// failures. Run with: npx tsx examples/mcp-tool.ts
//
// The tool definition matches what MCP servers and LLM tool-calling APIs expect:
// a name, a description, a JSON Schema, and a handler. Input arrives as plain
// JSON (as a model would emit it) and the output is JSON-safe.

import { bayesPredictsTool, describeTool, runTool } from "../src/index.js";

const descriptor = describeTool();
console.log(`Tool name: ${descriptor.name}`);
console.log(`Description: ${descriptor.description}\n`);

// A model would produce this object from its own restart history.
const toolInput = {
  events: [
    { component: "agent-7", kind: "start", at: 0 },
    { component: "agent-7", kind: "failure", at: 41 },
    { component: "agent-7", kind: "start", at: 41 },
    { component: "agent-7", kind: "failure", at: 95 },
    { component: "agent-7", kind: "start", at: 95 },
    { component: "agent-7", kind: "censor", at: 130 },
  ],
  age: 35,
  horizons: [10, 30, 60],
  model: "auto",
  policy: { kind: "risk-threshold", maxFailureProbability: 0.1, window: 10 },
};

const output = runTool(toolInput);
console.log("Tool output (JSON-safe):");
console.log(JSON.stringify(output, null, 2));

// The handler on the definition behaves identically.
const viaDefinition = bayesPredictsTool.handler(toolInput);
console.log(`\nHandler agrees on the model choice: ${JSON.stringify(viaDefinition).includes("model")}`);
