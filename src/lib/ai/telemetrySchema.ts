/**
 * Privacy-safe AI telemetry schema.
 *
 * Strict enum-only schema:
 * - NO prompts
 * - NO completions
 * - NO PII
 * - NO currency or money values
 * - NO entity IDs or names (customers, vendors, items, accounts, users)
 * - Bounded request size and batch capacity
 */

export const AI_TELEMETRY_EVENT_NAMES = Object.freeze([
  "ai.card.viewed",
  "ai.card.dismissed",
  "ai.card.action_clicked",
  "ai.narration.requested",
  "ai.narration.served",
  "ai.narration.fallback",
  "ai.freshness.stale_hidden",
] as const);

export type AiTelemetryEventName = (typeof AI_TELEMETRY_EVENT_NAMES)[number];

export const AI_TELEMETRY_CATEGORIES = Object.freeze([
  "receivables.overdue",
  "money.unmatched",
  "stock.low",
  "payables.due",
  "period.close",
] as const);

export type AiTelemetryCategory = (typeof AI_TELEMETRY_CATEGORIES)[number];

export const AI_TELEMETRY_SOURCES = Object.freeze(["template", "provider"] as const);
export type AiTelemetrySource = (typeof AI_TELEMETRY_SOURCES)[number];

export const AI_TELEMETRY_LOCALES = Object.freeze(["en", "hi"] as const);
export type AiTelemetryLocale = (typeof AI_TELEMETRY_LOCALES)[number];

export const AI_TELEMETRY_FALLBACK_REASONS = Object.freeze([
  "timeout",
  "malformed",
  "banned_verb",
  "banned_claim",
  "hallucinated_digit",
  "circuit_open",
  "rate_limited",
  "error",
] as const);
export type AiTelemetryFallbackReason = (typeof AI_TELEMETRY_FALLBACK_REASONS)[number];

export interface AiTelemetryEvent {
  name: AiTelemetryEventName;
  category?: AiTelemetryCategory;
  locale?: AiTelemetryLocale;
  source?: AiTelemetrySource;
  fallbackReason?: AiTelemetryFallbackReason;
}

export const MAX_TELEMETRY_BATCH_SIZE = 20;
export const MAX_TELEMETRY_BODY_BYTES = 4096;

const ALLOWED_KEYS = new Set(["name", "category", "locale", "source", "fallbackReason"]);

export function validateSingleTelemetryEvent(
  raw: unknown,
): { valid: true; event: AiTelemetryEvent } | { valid: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Event must be a non-null object" };
  }

  const keys = Object.keys(raw);
  for (const k of keys) {
    if (!ALLOWED_KEYS.has(k)) {
      return { valid: false, error: `Disallowed telemetry field: ${k}` };
    }
  }

  const record = raw as Record<string, unknown>;

  if (typeof record.name !== "string" || !AI_TELEMETRY_EVENT_NAMES.includes(record.name as AiTelemetryEventName)) {
    return { valid: false, error: `Invalid event name: ${String(record.name)}` };
  }

  if (
    record.category !== undefined &&
    (typeof record.category !== "string" ||
      !AI_TELEMETRY_CATEGORIES.includes(record.category as AiTelemetryCategory))
  ) {
    return { valid: false, error: `Invalid event category: ${String(record.category)}` };
  }

  if (
    record.locale !== undefined &&
    (typeof record.locale !== "string" || !AI_TELEMETRY_LOCALES.includes(record.locale as AiTelemetryLocale))
  ) {
    return { valid: false, error: `Invalid event locale: ${String(record.locale)}` };
  }

  if (
    record.source !== undefined &&
    (typeof record.source !== "string" || !AI_TELEMETRY_SOURCES.includes(record.source as AiTelemetrySource))
  ) {
    return { valid: false, error: `Invalid event source: ${String(record.source)}` };
  }

  if (
    record.fallbackReason !== undefined &&
    (typeof record.fallbackReason !== "string" ||
      !AI_TELEMETRY_FALLBACK_REASONS.includes(record.fallbackReason as AiTelemetryFallbackReason))
  ) {
    return { valid: false, error: `Invalid fallback reason: ${String(record.fallbackReason)}` };
  }

  return {
    valid: true,
    event: {
      name: record.name as AiTelemetryEventName,
      ...(record.category ? { category: record.category as AiTelemetryCategory } : {}),
      ...(record.locale ? { locale: record.locale as AiTelemetryLocale } : {}),
      ...(record.source ? { source: record.source as AiTelemetrySource } : {}),
      ...(record.fallbackReason ? { fallbackReason: record.fallbackReason as AiTelemetryFallbackReason } : {}),
    },
  };
}

export function validateTelemetryPayload(
  raw: unknown,
): { valid: true; events: AiTelemetryEvent[] } | { valid: false; error: string } {
  if (Array.isArray(raw)) {
    if (raw.length === 0) {
      return { valid: false, error: "Batch cannot be empty" };
    }
    if (raw.length > MAX_TELEMETRY_BATCH_SIZE) {
      return { valid: false, error: `Batch size exceeds maximum of ${MAX_TELEMETRY_BATCH_SIZE}` };
    }
    const events: AiTelemetryEvent[] = [];
    for (let i = 0; i < raw.length; i++) {
      const res = validateSingleTelemetryEvent(raw[i]);
      if (!res.valid) {
        return { valid: false, error: `Item ${i}: ${res.error}` };
      }
      events.push(res.event);
    }
    return { valid: true, events };
  }

  // Single event
  const single = validateSingleTelemetryEvent(raw);
  if (!single.valid) {
    return { valid: false, error: single.error };
  }
  return { valid: true, events: [single.event] };
}
