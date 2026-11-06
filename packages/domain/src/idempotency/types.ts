import type { Instant } from "../dates.js";
import type { BusinessId } from "../ids.js";

export interface IdempotencyRecord {
  businessId: BusinessId;
  operation: string;
  key: string;
  requestHash: string;
  response: unknown;
  createdAt: Instant;
  expiresAt: Instant;
}

export interface IdempotencyStore {
  getRecord(businessId: BusinessId, operation: string, key: string): IdempotencyRecord | undefined;
  putRecord(record: IdempotencyRecord): void;
}
