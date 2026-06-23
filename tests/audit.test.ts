import { describe, expect, it } from "vitest";
import type { AuditEntry } from "../src/audit/index.js";
import { AuditChain, GENESIS_HASH, sha256Hex, verifyChain } from "../src/audit/index.js";

describe("sha256Hex", () => {
  it("matches the known digest of abc", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("AuditChain", () => {
  it("starts at the genesis hash", () => {
    const chain = new AuditChain();
    expect(chain.head).toBe(GENESIS_HASH);
    expect(chain.length).toBe(0);
  });

  it("chains entries together", async () => {
    const chain = new AuditChain();
    const first = await chain.append({ a: 1 });
    const second = await chain.append({ b: 2 });
    expect(first.previousHash).toBe(GENESIS_HASH);
    expect(second.previousHash).toBe(first.hash);
    expect(chain.head).toBe(second.hash);
    expect(chain.length).toBe(2);
  });

  it("verifies an intact chain", async () => {
    const chain = new AuditChain();
    await chain.append({ step: "forecast" });
    await chain.append({ step: "advise" }, { timestamp: "2026-06-23T00:00:00Z" });
    expect((await verifyChain(chain.toArray())).valid).toBe(true);
  });

  it("detects a tampered payload", async () => {
    const chain = new AuditChain();
    await chain.append({ value: 1 });
    await chain.append({ value: 2 });
    const tampered = chain
      .toArray()
      .map(
        (entry, index): AuditEntry => (index === 0 ? { ...entry, payload: { value: 999 } } : entry),
      );
    const result = await verifyChain(tampered);
    expect(result.valid).toBe(false);
    expect(result.brokenAt).toBe(0);
  });

  it("detects a broken link", async () => {
    const chain = new AuditChain();
    await chain.append({ value: 1 });
    await chain.append({ value: 2 });
    const broken = chain
      .toArray()
      .map(
        (entry, index): AuditEntry =>
          index === 1 ? { ...entry, previousHash: GENESIS_HASH } : entry,
      );
    const result = await verifyChain(broken);
    expect(result.valid).toBe(false);
    expect(result.brokenAt).toBe(1);
  });

  it("verifies an empty chain", async () => {
    expect((await verifyChain([])).valid).toBe(true);
  });
});
