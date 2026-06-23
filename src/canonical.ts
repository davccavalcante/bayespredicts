// Deterministic JSON for hashing. Object keys are emitted in sorted order so
// the same logical value always serializes to the same string, regardless of
// insertion order. This is what makes the audit hash-chain reproducible.

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(source).sort()) {
      out[k] = sortValue(source[k]);
    }
    return out;
  }
  return value;
}

export function canonicalize(value: unknown): string {
  return JSON.stringify(sortValue(value));
}
