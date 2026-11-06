/**
 * Wire contract for finOS. All money and fixed-scale decimal values are
 * serialised as strings (never JSON numbers) to avoid floating-point
 * coercion. These types are shared by web, mobile and integration tests.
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

export const HTTP_STATUS_BY_CODE: Record<ErrorCode, number> = {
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

export interface ApiError {
  error: {
    code: ErrorCode;
    message: string;
    fields?: FieldError[];
    correlationId?: string;
  };
}

export const IDEMPOTENCY_HEADER = "Idempotency-Key";
export const CORRELATION_HEADER = "X-Correlation-Id";

/** A money value serialised as a decimal rupees string, e.g. "11800.00". */
export type MoneyDto = string;
/** A fixed-scale decimal serialised as a string, e.g. "10", "0.09". */
export type DecimalDto = string;
export type BusinessDateDto = string; // YYYY-MM-DD
