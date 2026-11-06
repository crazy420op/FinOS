import type { BusinessId } from "../ids.js";
import type { Instant } from "../dates.js";

export interface OutboxMessage {
  id: string;
  businessId: BusinessId;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
  createdAt: Instant;
  /** Sequence order within the business, used for ordered delivery. */
  sequence?: bigint;
}

export interface OutboxStore {
  appendOutbox(message: OutboxMessage): void;
  listOutbox(businessId: BusinessId): OutboxMessage[];
  /** Claim the next undelivered message (used by the worker). */
  peekOutbox(businessId: BusinessId, afterSequence?: bigint): OutboxMessage | undefined;
}

export function newOutboxMessage(
  businessId: BusinessId,
  aggregateType: string,
  aggregateId: string,
  eventType: string,
  createdAt: Instant,
  payload: unknown,
): OutboxMessage {
  return {
    id: `outbox_${aggregateId}_${eventType}_${createdAt}`,
    businessId,
    aggregateType,
    aggregateId,
    eventType,
    payload,
    createdAt,
  };
}
