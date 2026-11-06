/**
 * Domain error model. Domain services throw `DomainError` with a stable
 * `code`. The web layer maps codes to HTTP statuses and field-level errors.
 */

export type ErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "VERSION_CONFLICT"
  | "IDEMPOTENCY_CONFLICT"
  | "PERIOD_CLOSED"
  | "INSUFFICIENT_STOCK"
  | "UNBALANCED_JOURNAL"
  | "DUPLICATE_POSTING"
  | "INVALID_STATE_TRANSITION"
  | "ALLOCATION_EXCEEDS_AMOUNT"
  | "DUPLICATE_BILL"
  | "INVALID_IDEMPOTENCY_KEY"
  | "RATE_LIMITED"
  | "INVARIANT_VIOLATION"
  | "UNKNOWN_PROVIDER_OUTCOME";

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 422,
  NOT_FOUND: 404,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  VERSION_CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  PERIOD_CLOSED: 409,
  INSUFFICIENT_STOCK: 409,
  UNBALANCED_JOURNAL: 409,
  DUPLICATE_POSTING: 409,
  INVALID_STATE_TRANSITION: 409,
  ALLOCATION_EXCEEDS_AMOUNT: 409,
  DUPLICATE_BILL: 409,
  INVALID_IDEMPOTENCY_KEY: 409,
  RATE_LIMITED: 429,
  INVARIANT_VIOLATION: 409,
  UNKNOWN_PROVIDER_OUTCOME: 422,
};

export interface FieldError {
  field: string;
  code: string;
  message: string;
}

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fields?: FieldError[];

  constructor(code: ErrorCode, message: string, fields?: FieldError[]) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.fields = fields;
  }
}

export function domainError(
  code: ErrorCode,
  message: string,
  fields?: FieldError[],
): DomainError {
  return new DomainError(code, message, fields);
}

export function validationError(field: string, message: string): DomainError {
  return new DomainError("VALIDATION_ERROR", message, [
    { field, code: "INVALID", message },
  ]);
}
