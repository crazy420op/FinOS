import type { BusinessId } from "../ids.js";
import type { Instant } from "../dates.js";

export interface AuditEvent {
  id: string;
  businessId: BusinessId;
  actorId?: string;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string;
  before?: unknown;
  after?: unknown;
  at: Instant;
  correlationId?: string;
}

export interface AuditStore {
  appendAudit(event: AuditEvent): void;
  listAudit(businessId: BusinessId, targetType?: string, targetId?: string): AuditEvent[];
}

export function newAuditEvent(
  businessId: BusinessId,
  action: string,
  targetType: string,
  targetId: string,
  at: Instant,
  opts?: Partial<AuditEvent>,
): AuditEvent {
  return {
    id: opts?.id ?? `audit_${targetId}_${action}_${at}`,
    businessId,
    action,
    targetType,
    targetId,
    at,
    actorId: opts?.actorId,
    reason: opts?.reason,
    before: opts?.before,
    after: opts?.after,
    correlationId: opts?.correlationId,
  };
}
