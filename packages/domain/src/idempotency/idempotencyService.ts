import type { Instant } from "../dates.js";
import { domainError } from "../errors.js";
import type { IdempotencyRecord, IdempotencyStore } from "./types.js";

export interface IdempotencyServiceDeps {
  store: IdempotencyStore;
  clock: { now(): Instant };
  /** Retention window in milliseconds (default 90 days). */
  retentionMs?: number;
}

const DEFAULT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Command idempotency scoped to business + operation + key, bound to a request
 * hash. Identical retries return the committed result; the same key with a
 * different body conflicts.
 */
export class IdempotencyService {
  constructor(private readonly deps: IdempotencyServiceDeps) {}

  run<T>(
    businessId: string,
    operation: string,
    key: string,
    requestHash: string,
    fn: () => T,
  ): { result: T; replayed: boolean } {
    const existing = this.deps.store.getRecord(businessId, operation, key);
    const now = this.deps.clock.now();
    if (existing) {
      if (existing.expiresAt < now) {
        // Expired: treat as new.
      } else if (existing.requestHash !== requestHash) {
        throw domainError("IDEMPOTENCY_CONFLICT", `Idempotency key ${key} reused with a different request`);
      } else {
        return { result: existing.response as T, replayed: true };
      }
    }
    const result = fn();
    const record: IdempotencyRecord = {
      businessId,
      operation,
      key,
      requestHash,
      response: result,
      createdAt: now,
      expiresAt: new Date(new Date(now).getTime() + (this.deps.retentionMs ?? DEFAULT_RETENTION_MS)).toISOString(),
    };
    this.deps.store.putRecord(record);
    return { result, replayed: false };
  }
}
