// Audit writer for the Next.js server.
//
// The audit trail lives in `finos.audit_events` (created by migration 001). The
// runtime role may only SELECT and INSERT there — history is immutable from
// the app. A consent change and its audit row are written in the SAME
// transaction (`appendAuditEvent` inside the caller's `withBusiness` block),
// so a consent that is visible in the DB always has its audit record, and a
// failed audit write fails the consent write too.

import type { PoolClient } from "pg";
import { pg } from "./pg";

export type { AuditEvent } from "@finos/domain";

export interface AuditEventInput {
  businessId: string;
  actorId?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  correlationId?: string | null;
}

function serialize(value: unknown): string | null {
  return value === undefined ? null : JSON.stringify(value);
}

/** Append one audit row on an open transaction client (atomic with the caller's writes). */
export async function appendAuditEvent(client: PoolClient, event: AuditEventInput): Promise<void> {
  await client.query(
    `INSERT INTO finos.audit_events (business_id, actor_id, action, target_type, target_id, reason, before, after, correlation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)`,
    [
      event.businessId,
      event.actorId ?? null,
      event.action,
      event.targetType,
      event.targetId,
      event.reason ?? null,
      serialize(event.before),
      serialize(event.after),
      event.correlationId ?? null,
    ],
  );
}

/** Convenience for callers that do not already hold a transaction. */
export async function createAuditEvent(event: AuditEventInput): Promise<void> {
  await pg().withBusiness(event.businessId, async (client) => {
    await appendAuditEvent(client, event);
  });
}
