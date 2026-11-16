/**
 * Process-local in-memory telemetry store.
 *
 * Durability note:
 * This telemetry collector is strictly process-local and bounded in memory.
 * For pilot deployments (5-10 merchants), in-process aggregate counter storage avoids
 * persistent telemetry databases that could risk accumulating PII or metadata.
 * Counters are aggregated per (businessId, eventKey, bucketDay) with a strict
 * capacity cap (maximum 10,000 buckets per process, LRU eviction) and a 90-day retention window.
 *
 * Privacy guarantees:
 * - NO prompts, completions, or text are stored or accepted.
 * - NO financial amounts, balances, currency, or numbers are accepted.
 * - NO party names, GSTINs, phone numbers, or PII are accepted.
 * - Global reporting exports aggregate event counts across all businesses,
 *   never revealing tenant IDs, merchant names, or per-business activity.
 */

import type { AiTelemetryEvent } from "@/lib/ai/telemetrySchema";

export const TELEMETRY_RETENTION_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
export const TELEMETRY_MAX_BUCKETS = 10_000;
export const TELEMETRY_RATE_LIMIT_MAX_PER_MINUTE = 120;

interface BucketEntry {
  businessId: string;
  key: string;
  count: number;
  dayTimestamp: number;
  lastUpdated: number;
}

// Map: `${businessId}:${key}:${dayString}` -> BucketEntry
const buckets = new Map<string, BucketEntry>();

// Rate limit map: businessId -> { count: number; windowStart: number }
const rateLimitMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_ENTRIES = 10_000;

function pruneRateLimits(now: number): void {
  for (const [businessId, record] of rateLimitMap.entries()) {
    if (now - record.windowStart >= RATE_LIMIT_WINDOW_MS) {
      rateLimitMap.delete(businessId);
    }
  }
}

function checkRateLimit(businessId: string, now: number): boolean {
  pruneRateLimits(now);
  const record = rateLimitMap.get(businessId);
  if (!record || now - record.windowStart >= RATE_LIMIT_WINDOW_MS) {
    if (rateLimitMap.size >= RATE_LIMIT_MAX_ENTRIES) {
      const oldestKey = rateLimitMap.keys().next().value;
      if (oldestKey) rateLimitMap.delete(oldestKey);
    }
    rateLimitMap.set(businessId, { count: 1, windowStart: now });
    return true;
  }
  if (record.count >= TELEMETRY_RATE_LIMIT_MAX_PER_MINUTE) {
    return false;
  }
  record.count++;
  return true;
}

function getDayString(now: number): { dayString: string; dayTimestamp: number } {
  const d = new Date(now);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const dayString = `${year}-${month}-${day}`;
  const dayTimestamp = Date.UTC(year, d.getUTCMonth(), d.getUTCDate());
  return { dayString, dayTimestamp };
}

function pruneExpiredBuckets(now: number): void {
  const cutoff = now - TELEMETRY_RETENTION_MS;
  for (const [bucketId, entry] of buckets.entries()) {
    if (entry.dayTimestamp < cutoff) {
      buckets.delete(bucketId);
    }
  }
}

function enforceCapacity(): void {
  if (buckets.size <= TELEMETRY_MAX_BUCKETS) return;

  // Evict oldest updated buckets until under capacity
  const entries = Array.from(buckets.entries()).sort(
    (a, b) => a[1].lastUpdated - b[1].lastUpdated,
  );

  const evictCount = buckets.size - TELEMETRY_MAX_BUCKETS;
  for (let i = 0; i < evictCount; i++) {
    buckets.delete(entries[i]![0]);
  }
}

export function buildEventKey(event: AiTelemetryEvent): string {
  const parts = [
    event.name,
    event.category ?? "",
    event.locale ?? "",
    event.source ?? "",
    event.fallbackReason ?? "",
  ];
  return parts.join("|");
}

/**
 * Record an AI telemetry event. Returns true if recorded, false if rate limited.
 */
export function recordAiTelemetry(
  businessId: string,
  event: AiTelemetryEvent,
  now = Date.now(),
): boolean {
  if (!checkRateLimit(businessId, now)) {
    return false;
  }

  pruneExpiredBuckets(now);

  const { dayString, dayTimestamp } = getDayString(now);
  const key = buildEventKey(event);
  const bucketId = `${businessId}:${key}:${dayString}`;

  const existing = buckets.get(bucketId);
  if (existing) {
    existing.count++;
    existing.lastUpdated = now;
  } else {
    buckets.set(bucketId, {
      businessId,
      key,
      count: 1,
      dayTimestamp,
      lastUpdated: now,
    });
    enforceCapacity();
  }

  return true;
}

/**
 * Get tenant-isolated counters for the specified business.
 * Sums counts across active retention days.
 */
export function getTenantAiTelemetryCounters(
  businessId: string,
  now = Date.now(),
): Record<string, number> {
  pruneExpiredBuckets(now);
  const result: Record<string, number> = {};

  for (const entry of buckets.values()) {
    if (entry.businessId === businessId) {
      result[entry.key] = (result[entry.key] ?? 0) + entry.count;
    }
  }

  return result;
}

/**
 * Get global aggregate counters across all businesses.
 * Strictly strips any business IDs or tenant identifiers.
 */
export function getGlobalAiTelemetryCounters(now = Date.now()): Record<string, number> {
  pruneExpiredBuckets(now);
  const result: Record<string, number> = {};

  for (const entry of buckets.values()) {
    result[entry.key] = (result[entry.key] ?? 0) + entry.count;
  }

  return result;
}

/** Test helpers */
export function __resetAiTelemetryForTest(): void {
  buckets.clear();
  rateLimitMap.clear();
}

export function __getAiTelemetryBucketCount(): number {
  return buckets.size;
}

export function __setTelemetryCapacityForTest(customBuckets: Map<string, BucketEntry>): void {
  buckets.clear();
  for (const [k, v] of customBuckets.entries()) {
    buckets.set(k, v);
  }
}
