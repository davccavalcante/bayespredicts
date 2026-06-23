// The single error type raised across BayesPredicts. A discriminated `code` keeps
// programmatic handling stable while the message stays human readable.

export type BayesPredictsErrorCode =
  | "INVALID_CONFIG"
  | "INVALID_PRIOR"
  | "INVALID_OBSERVATION"
  | "INVALID_COMPONENT"
  | "INVALID_STATE"
  | "INVALID_SNAPSHOT"
  | "NUMERIC";

export class BayesPredictsError extends Error {
  override readonly name = "BayesPredictsError";
  readonly code: BayesPredictsErrorCode;

  constructor(code: BayesPredictsErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export function invariant(
  condition: unknown,
  code: BayesPredictsErrorCode,
  message: string,
): asserts condition {
  if (!condition) {
    throw new BayesPredictsError(code, message);
  }
}
