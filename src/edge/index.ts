// The edge entry point. The entire core is already node-free, so an edge or
// browser runtime can use the full public surface; this subpath re-exports it
// under an explicit name that signals the constraint and gives bundlers a clear
// target that is guaranteed never to reach for a Node built-in. Hashing for the
// audit chain uses Web Crypto, which edge runtimes provide, so the audit log
// works here too.

export * from "../index.js";
