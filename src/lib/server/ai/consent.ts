// Durable, per-business AI consent on PostgreSQL with row-level security.
//
// The owner's consent is a durable row in `finos.ai_consent` (migration 025),
// read and written only through the RLS-scoped runtime role. There is no
// in-memory fallback: if the database is unavailable, consent checks fail
// closed. A consent change and its audit row are committed in the SAME
// transaction (migration 025 + finos.audit_events), so an audit record always
// exists for the consent state that became visible.
//
// Narration egress is category/locale only; the egress allowlist is enforced
// by the schema CHECK. Enabling the provider requires a pinned model id and
// narration consent — a consent to an unpinned provider is rejected here,
// not just in the UI.

import { pg } from "../pg";
import { appendAuditEvent } from "../audit";

/** The only narration egress classes this build can disclose. */
export const NARRATION_EGRESS_CLASSES: readonly string[] = Object.freeze(["category", "locale"]);

export interface AiConsent {
  businessId: string;
  narrationEnabled: boolean;
  providerEnabled: boolean;
  /** Disclosed egress categories the owner consented to. */
  egressClasses: string[];
  /** Pinned provider model id recorded at consent time; null when provider is off. */
  modelId: string | null;
  version: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface SetAiConsentInput {
  businessId: string;
  narrationEnabled: boolean;
  providerEnabled: boolean;
  /** Caller-supplied actor id (the owner who changed consent). */
  actorId: string;
  /** Pinned provider model id (from server env); required to enable the provider. */
  modelId?: string | null;
}

interface ConsentRow {
  business_id: string;
  narration_enabled: boolean;
  provider_enabled: boolean;
  egress_classes: string[];
  model_id: string | null;
  version: number;
  created_at: Date | null;
  updated_at: Date | null;
}

function consentFromRow(row: ConsentRow | undefined): AiConsent {
  if (!row) {
    // Absent row: local-only defaults. Never written on read; the durable row
    // is materialized by the first owner save.
    return {
      businessId: "",
      narrationEnabled: false,
      providerEnabled: false,
      egressClasses: [],
      modelId: null,
      version: 0,
      createdAt: null,
      updatedAt: null,
    };
  }
  return {
    businessId: row.business_id,
    narrationEnabled: row.narration_enabled,
    providerEnabled: row.provider_enabled,
    egressClasses: row.egress_classes ?? [],
    modelId: row.model_id,
    version: row.version,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

export function validateConsentState(input: { narrationEnabled: boolean; providerEnabled: boolean; modelId?: string | null }): string | null {
  if (input.providerEnabled && !input.narrationEnabled) {
    return "Provider narration requires narration consent.";
  }
  if (input.providerEnabled && !(typeof input.modelId === "string" && input.modelId.trim().length > 0)) {
    return "Provider narration requires a pinned model.";
  }
  return null;
}

export async function getAiConsent(businessId: string): Promise<AiConsent> {
  return pg().withBusiness(businessId, async (client) => {
    const result = await client.query<ConsentRow>(
      `SELECT business_id, narration_enabled, provider_enabled, egress_classes, model_id, version, created_at, updated_at
         FROM finos.ai_consent
        WHERE business_id = $1`,
      [businessId],
    );
    const consent = consentFromRow(result.rows[0]);
    return { ...consent, businessId };
  });
}

export async function setAiConsent(input: SetAiConsentInput): Promise<AiConsent> {
  const modelId = input.providerEnabled ? (input.modelId ?? "").trim() : null;
  const invalid = validateConsentState({
    narrationEnabled: input.narrationEnabled,
    providerEnabled: input.providerEnabled,
    modelId,
  });
  if (invalid) throw new Error(invalid);
  // Provider egress is the disclosed minimal set; narration-only stays empty.
  const egressClasses = input.providerEnabled ? [...NARRATION_EGRESS_CLASSES] : [];

  return pg().withBusiness(input.businessId, async (client) => {
    const previous = await client.query<ConsentRow>(
      `SELECT business_id, narration_enabled, provider_enabled, egress_classes, model_id, version, created_at, updated_at
         FROM finos.ai_consent
        WHERE business_id = $1`,
      [input.businessId],
    );
    const before = consentFromRow(previous.rows[0]);

    const result = await client.query<ConsentRow>(
      `INSERT INTO finos.ai_consent
         (business_id, narration_enabled, provider_enabled, egress_classes, model_id, updated_by, version)
       VALUES ($1, $2, $3, $4::text[], $5, $6, 1)
       ON CONFLICT (business_id) DO UPDATE SET
         narration_enabled = EXCLUDED.narration_enabled,
         provider_enabled = EXCLUDED.provider_enabled,
         egress_classes = EXCLUDED.egress_classes,
         model_id = EXCLUDED.model_id,
         updated_by = EXCLUDED.updated_by,
         version = finos.ai_consent.version + 1,
         updated_at = now()
       RETURNING business_id, narration_enabled, provider_enabled, egress_classes, model_id, version, created_at, updated_at`,
      [input.businessId, input.narrationEnabled, input.providerEnabled, egressClasses, modelId, input.actorId],
    );
    const after = consentFromRow(result.rows[0]);

    // Same transaction as the consent write: the audit row is atomic with it.
    await appendAuditEvent(client, {
      businessId: input.businessId,
      actorId: input.actorId,
      action: "ai.consent.update",
      targetType: "ai_consent",
      targetId: input.businessId,
      before: before.version === 0 ? null : {
        narrationEnabled: before.narrationEnabled,
        providerEnabled: before.providerEnabled,
        egressClasses: before.egressClasses,
        modelId: before.modelId,
        version: before.version,
      },
      after: {
        narrationEnabled: after.narrationEnabled,
        providerEnabled: after.providerEnabled,
        egressClasses: after.egressClasses,
        modelId: after.modelId,
        version: after.version,
      },
    });

    return { ...after, businessId: input.businessId };
  });
}

/** Owner kill switch: back to all-off, versioned, audited. The row is kept. */
export async function revokeAiConsent(businessId: string, actorId: string): Promise<AiConsent> {
  return pg().withBusiness(businessId, async (client) => {
    const previous = await client.query<ConsentRow>(
      `SELECT business_id, narration_enabled, provider_enabled, egress_classes, model_id, version, created_at, updated_at
         FROM finos.ai_consent
        WHERE business_id = $1`,
      [businessId],
    );
    const before = consentFromRow(previous.rows[0]);

    const result = await client.query<ConsentRow>(
      `UPDATE finos.ai_consent SET
         narration_enabled = false,
         provider_enabled = false,
         egress_classes = '{}',
         model_id = NULL,
         updated_by = $2,
         version = version + 1,
         updated_at = now()
       WHERE business_id = $1
       RETURNING business_id, narration_enabled, provider_enabled, egress_classes, model_id, version, created_at, updated_at`,
      [businessId, actorId],
    );
    const after = consentFromRow(result.rows[0]);
    if (!after.businessId) {
      // Nothing to revoke: consent was never granted. The state is already safe.
      return { ...before, businessId };
    }

    await appendAuditEvent(client, {
      businessId,
      actorId,
      action: "ai.consent.revoke",
      targetType: "ai_consent",
      targetId: businessId,
      before: before.version === 0 ? null : {
        narrationEnabled: before.narrationEnabled,
        providerEnabled: before.providerEnabled,
        egressClasses: before.egressClasses,
        modelId: before.modelId,
        version: before.version,
      },
      after: {
        narrationEnabled: false,
        providerEnabled: false,
        egressClasses: [],
        modelId: null,
        version: after.version,
      },
    });

    return { ...after, businessId };
  });
}
