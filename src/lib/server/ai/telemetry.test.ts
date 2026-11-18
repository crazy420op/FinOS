import { beforeEach, describe, expect, it } from "vitest";
import {
  validateSingleTelemetryEvent,
  validateTelemetryPayload,
  type AiTelemetryEvent,
} from "@/lib/ai/telemetrySchema";
import {
  recordAiTelemetry,
  getTenantAiTelemetryCounters,
  getGlobalAiTelemetryCounters,
  __resetAiTelemetryForTest,
  __getAiTelemetryBucketCount,
  TELEMETRY_RETENTION_MS,
  TELEMETRY_MAX_BUCKETS,
  TELEMETRY_RATE_LIMIT_MAX_PER_MINUTE,
} from "./telemetry";

describe("Strict aggregate enum-only AI telemetry", () => {
  beforeEach(() => {
    __resetAiTelemetryForTest();
  });

  describe("Schema validation & Privacy guarantees", () => {
    it("accepts valid enum-only events", () => {
      const valid: AiTelemetryEvent = {
        name: "ai.card.viewed",
        category: "receivables.overdue",
        locale: "en",
      };
      const result = validateSingleTelemetryEvent(valid);
      expect(result.valid).toBe(true);
      if (result.valid) {
        expect(result.event).toEqual(valid);
      }
    });

    it("accepts valid batch up to limit", () => {
      const batch: AiTelemetryEvent[] = [
        { name: "ai.card.viewed", category: "money.unmatched", locale: "hi" },
        { name: "ai.narration.requested", category: "stock.low", locale: "en" },
        { name: "ai.narration.served", category: "stock.low", locale: "en", source: "provider" },
      ];
      const result = validateTelemetryPayload(batch);
      expect(result.valid).toBe(true);
      if (result.valid) {
        expect(result.events).toHaveLength(3);
      }
    });

    it("strictly rejects disallowed fields (prompts, completions, PII, IDs, amounts)", () => {
      const piiLeaked = {
        name: "ai.card.viewed",
        prompt: "Show me overdue receivables for Acme",
      };
      expect(validateSingleTelemetryEvent(piiLeaked).valid).toBe(false);

      const amountLeaked = {
        name: "ai.card.viewed",
        amountPaise: 14160000,
      };
      expect(validateSingleTelemetryEvent(amountLeaked).valid).toBe(false);

      const customerLeaked = {
        name: "ai.card.viewed",
        customerName: "Acme Corp",
      };
      expect(validateSingleTelemetryEvent(customerLeaked).valid).toBe(false);

      const idLeaked = {
        name: "ai.card.viewed",
        invoiceId: "inv-1234",
      };
      expect(validateSingleTelemetryEvent(idLeaked).valid).toBe(false);
    });

    it("rejects non-allowlisted event names, categories, or locales", () => {
      expect(validateSingleTelemetryEvent({ name: "ai.unauthorized.action" }).valid).toBe(false);
      expect(validateSingleTelemetryEvent({ name: "ai.card.viewed", category: "gst.readiness" as any }).valid).toBe(false);
      expect(validateSingleTelemetryEvent({ name: "ai.card.viewed", locale: "fr" as any }).valid).toBe(false);
    });

    it("rejects batches exceeding maximum batch limit", () => {
      const hugeBatch = Array.from({ length: 25 }, () => ({
        name: "ai.card.viewed",
      }));
      const res = validateTelemetryPayload(hugeBatch);
      expect(res.valid).toBe(false);
      expect((res as any).error).toContain("exceeds maximum of 20");
    });
  });

  describe("In-memory collector & Tenant isolation", () => {
    it("isolates counters per tenant and isolates cross-tenant reads", () => {
      const tenantA = "biz-aaaa-1111";
      const tenantB = "biz-bbbb-2222";

      recordAiTelemetry(tenantA, { name: "ai.card.viewed", category: "receivables.overdue", locale: "en" });
      recordAiTelemetry(tenantA, { name: "ai.card.viewed", category: "receivables.overdue", locale: "en" });
      recordAiTelemetry(tenantB, { name: "ai.card.viewed", category: "receivables.overdue", locale: "en" });

      const countersA = getTenantAiTelemetryCounters(tenantA);
      const countersB = getTenantAiTelemetryCounters(tenantB);

      const key = "ai.card.viewed|receivables.overdue|en||";
      expect(countersA[key]).toBe(2);
      expect(countersB[key]).toBe(1);
    });

    it("global export sums across tenants with ZERO business IDs or tenant identifiers", () => {
      const tenantA = "biz-aaaa-1111";
      const tenantB = "biz-bbbb-2222";

      recordAiTelemetry(tenantA, { name: "ai.narration.served", category: "stock.low", locale: "en", source: "provider" });
      recordAiTelemetry(tenantB, { name: "ai.narration.served", category: "stock.low", locale: "en", source: "provider" });

      const globalCounters = getGlobalAiTelemetryCounters();
      const key = "ai.narration.served|stock.low|en|provider|";

      expect(globalCounters[key]).toBe(2);

      // Verify no business IDs leaked in keys or properties
      const serialized = JSON.stringify(globalCounters);
      expect(serialized).not.toContain("biz-aaaa");
      expect(serialized).not.toContain("biz-bbbb");
      expect(serialized).not.toContain("businessId");
    });
  });

  describe("90-day retention and capacity bounds", () => {
    it("prunes buckets older than 90 days", () => {
      const tenant = "biz-tenant-1";
      const now = Date.UTC(2026, 10, 15); // Nov 15, 2026
      const oldTime = now - (TELEMETRY_RETENTION_MS + 24 * 60 * 60 * 1000); // 91 days ago

      // Record in past
      recordAiTelemetry(tenant, { name: "ai.card.viewed", category: "money.unmatched" }, oldTime);
      expect(__getAiTelemetryBucketCount()).toBe(1);

      // Querying as of now should prune the old bucket
      const counters = getTenantAiTelemetryCounters(tenant, now);
      expect(Object.keys(counters)).toHaveLength(0);
      expect(__getAiTelemetryBucketCount()).toBe(0);
    });

    it("enforces rate limit per business", () => {
      const tenant = "biz-flooder";
      const now = Date.now();

      for (let i = 0; i < TELEMETRY_RATE_LIMIT_MAX_PER_MINUTE; i++) {
        const ok = recordAiTelemetry(tenant, { name: "ai.card.viewed" }, now);
        expect(ok).toBe(true);
      }

      // Next call within same minute should be rejected
      const blocked = recordAiTelemetry(tenant, { name: "ai.card.viewed" }, now + 100);
      expect(blocked).toBe(false);
    });
  });
});
