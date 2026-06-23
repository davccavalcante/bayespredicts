// A tamper-evident audit log for predictions. When a forecast or a restart
// decision drives an automated action, the record of why must be impossible to
// edit after the fact without detection. Each entry hashes its payload together
// with the previous entry's hash, so the entries form a chain: altering any past
// entry changes its hash and breaks every link after it. Hashing uses Web Crypto
// (SHA-256), which is present in Node, the browser, and edge runtimes alike, so
// the log carries no Node dependency and runs wherever a prediction is made.

import { canonicalize } from "../canonical.js";
import { invariant } from "../errors.js";

// The previous-hash value of the first entry: 64 hex zeros.
export const GENESIS_HASH = "0".repeat(64);

export interface AuditEntry {
  // Position in the chain, starting at zero.
  readonly index: number;
  // The structured payload being attested, for example a forecast or a
  // recommendation.
  readonly payload: unknown;
  // Optional caller-supplied timestamp. Time is not read inside the library so
  // that hashing stays deterministic and reproducible.
  readonly timestamp: string | null;
  // Hash of the preceding entry, or the genesis hash for the first entry.
  readonly previousHash: string;
  // SHA-256 over the canonical form of this entry's index, payload, timestamp,
  // and previousHash.
  readonly hash: string;
}

export interface AppendOptions {
  readonly timestamp?: string;
}

// Encode text into a fresh ArrayBuffer-backed buffer. Copying into a dedicated
// ArrayBuffer keeps the type a plain ArrayBuffer (never a SharedArrayBuffer), so
// it satisfies the Web Crypto digest signature without a cast.
function toBuffer(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  const buffer = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(buffer).set(encoded);
  return buffer;
}

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

function requireSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  invariant(
    subtle !== undefined,
    "INVALID_STATE",
    "Web Crypto (globalThis.crypto.subtle) is unavailable in this runtime.",
  );
  return subtle;
}

// SHA-256 of a string, returned as lowercase hex.
export async function sha256Hex(input: string): Promise<string> {
  const digest = await requireSubtle().digest("SHA-256", toBuffer(input));
  return toHex(digest);
}

// The bytes that are hashed for an entry: everything except the hash itself, in
// canonical form.
function entryPreimage(
  index: number,
  payload: unknown,
  timestamp: string | null,
  previousHash: string,
): string {
  return canonicalize({ index, payload, previousHash, timestamp });
}

// An append-only, tamper-evident chain of audit entries.
export class AuditChain {
  private readonly entries: AuditEntry[] = [];

  constructor(entries: readonly AuditEntry[] = []) {
    this.entries = [...entries];
  }

  get length(): number {
    return this.entries.length;
  }

  // The hash at the tip of the chain, or the genesis hash when empty.
  get head(): string {
    const last = this.entries[this.entries.length - 1];
    return last === undefined ? GENESIS_HASH : last.hash;
  }

  // Append a payload, linking it to the current tip.
  async append(payload: unknown, options: AppendOptions = {}): Promise<AuditEntry> {
    const index = this.entries.length;
    const timestamp = options.timestamp ?? null;
    const previousHash = this.head;
    const hash = await sha256Hex(entryPreimage(index, payload, timestamp, previousHash));
    const entry: AuditEntry = { index, payload, timestamp, previousHash, hash };
    this.entries.push(entry);
    return entry;
  }

  // A defensive copy of every entry, suitable for serialization.
  toArray(): AuditEntry[] {
    return this.entries.map((entry) => ({ ...entry }));
  }
}

export interface VerificationResult {
  readonly valid: boolean;
  // Index of the first entry that failed verification, when invalid.
  readonly brokenAt?: number;
}

// Recompute every hash and link, returning the first index that fails. A chain
// is valid when each entry's hash matches its contents and its previousHash
// matches the prior entry's hash.
export async function verifyChain(entries: readonly AuditEntry[]): Promise<VerificationResult> {
  let expectedPrevious = GENESIS_HASH;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] as AuditEntry;
    if (entry.index !== i || entry.previousHash !== expectedPrevious) {
      return { valid: false, brokenAt: i };
    }
    const recomputed = await sha256Hex(
      entryPreimage(entry.index, entry.payload, entry.timestamp, entry.previousHash),
    );
    if (recomputed !== entry.hash) {
      return { valid: false, brokenAt: i };
    }
    expectedPrevious = entry.hash;
  }
  return { valid: true };
}
