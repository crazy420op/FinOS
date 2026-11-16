// AI consent management
// Implements per-business owner consent for narration, audit trail, and provider access
// Consent is stored in business settings, audited, and revocable by owner

import type { Prisma } from "@/types/prisma";
import { db } from "@/lib/server/db";
import { AuditEvent } from "@/lib/server/audit";
import { createAuditEvent } from "@/lib/server/auditHelper";

export interface AiConsent {
  businessId: string;
  narrationEnabled: boolean; // Whether remote AI narration is active
  providerEnabled: boolean; // Whether external provider calls are allowed
  dataClasses: string[]; // Which data classes the business consents to expose
  providerId: string | null; // Current provider identifier
  createdAt: Date;
  updatedAt: Date;
  version: number; // For optimistic concurrency
}

export async function getAiConsent(businessId: string): Promise<AiConsent> {
  const consent = await db.aiConsent.findUnique({
    where: { businessId },
  });
  if (!consent) {
    // Default: local-only, no narration, no provider
    return {
      businessId,
      narrationEnabled: false,
      providerEnabled: false,
      dataClasses: [],
      providerId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      version: 0,
    };
  }
  return consent;
}

export async function setAiConsent(
  businessId: string,
  narrationEnabled: boolean,
  providerEnabled: boolean,
  dataClasses: string[],
  actorId: string,
): Promise<AiConsent> {
  const result = await db.aiConsent.upsert({
    where: { businessId },
    update: {
      narrationEnabled,
      providerEnabled,
      dataClasses,
      providerId: providerEnabled ? `openai-${Date.now()}` : null,
      updatedAt: new Date(),
      version: { increment: 1 },
    },
    create: {
      businessId,
      narrationEnabled,
      providerEnabled,
      dataClasses,
      providerId: providerEnabled ? `openai-${Date.now()}` : null,
      createdAt: new Date(),
      updatedAt: new Date(),
      version: 0,
    },
  });

  // Audit the consent change
  await createAuditEvent({
    businessId,
    actorId,
    action: "ai_consent_update",
    payload: {
      narrationEnabled,
      providerEnabled,
      dataClasses,
      previousVersion: result.version - 1,
    },
  });

  return result;
}

export async function revokeAiConsent(businessId: string, actorId: string): Promise<void> {
  await db.aiConsent.update({
    where: { businessId },
    data: {
      narrationEnabled: false,
      providerEnabled: false,
      dataClasses: [],
      providerId: null,
      updatedAt: new Date(),
      version: { increment: 1 },
    },
  });

  await createAuditEvent({
    businessId,
    actorId,
    action: "ai_consent_revoke",
    payload: {},
  });
}

// Consent checker for API routes
export function canAccessNarration(consent: AiConsent, businessId: string): boolean {
  return consent.narrationEnabled && consent.businessId === businessId;
}

export function canAccessProvider(consent: AiConsent, businessId: string, actorRole: string): boolean {
  return consent.providerEnabled &&
         consent.businessId === businessId &&
         actorRole === "OWNER" &&
         consent.dataClasses.length > 0;
}

export const migration = {
  up: async () => {
    await db.$executeRaw(`CREATE TABLE ai_consent (
      business_id VARCHAR(36) PRIMARY KEY,
      narration_enabled BOOLEAN NOT NULL DEFAULT false,
      provider_enabled BOOLEAN NOT NULL DEFAULT false,
      data_classes JSON NOT NULL DEFAULT '{}',
      provider_id VARCHAR(255),
      created_at TIMESTAMP NOT NULL DEFAULT now(),
      updated_at TIMESTAMP NOT NULL DEFAULT now(),
      version INTEGER NOT NULL DEFAULT 0,
      CONSTRAINT ai_consent_business_fk FOREIGN KEY (business_id) REFERENCES finos.business(id) ON DELETE CASCADE
    );`);
    await db.$executeRaw('CREATE INDEX idx_ai_consent_business ON ai_consent(business_id);');
  },
  down: async () => {
    await db.$executeRaw('DROP TABLE ai_consent;');
  },
};