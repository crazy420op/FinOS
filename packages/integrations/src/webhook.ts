import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verify a provider webhook signature over raw bytes. Razorpay (and most
 * payment providers) sign the raw request body with HMAC-SHA256 using the
 * webhook secret, hex-encoded in the signature header. Verification must
 * happen before any parsing or acknowledgement.
 */
export function verifyHmacSha256(
  rawBody: Buffer | string,
  signatureHex: string,
  secret: string,
): boolean {
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(signatureHex, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** An authenticated, deduplicable webhook event. */
export interface WebhookEvent {
  providerAccountId: string;
  eventId: string;
  eventType: string;
  payload: unknown;
  receivedAt: string;
}

/**
 * Minimal structural validation of a provider event payload. Returns the
 * fields needed for durable storage and deduplication by provider event id.
 *
 * Providers differ in where the event id and type live. Razorpay sends the
 * type as a string on `event` (e.g. "payment.captured") and the id only in a
 * transport header, so `fallbackEventId` carries that header value (e.g.
 * X-Razorpay-Event-Id) and is used only when the body has no id of its own.
 * Other providers nest `{ id, type }` under `event`, which is also accepted.
 */
export function normalizeWebhookEvent(
  raw: unknown,
  providerAccountId: string,
  fallbackEventId?: string,
): WebhookEvent {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Webhook body must be a JSON object");
  }
  const body = raw as Record<string, unknown>;
  const eventField = body.event;
  const nestedEvent =
    typeof eventField === "object" && eventField !== null
      ? (eventField as Record<string, unknown>)
      : undefined;

  const nestedId = nestedEvent?.id;
  const eventId =
    typeof nestedId === "string" && nestedId.length > 0
      ? nestedId
      : typeof body.id === "string" && body.id.length > 0
        ? body.id
        : typeof body.event_id === "string" && body.event_id.length > 0
          ? body.event_id
          : fallbackEventId;
  if (typeof eventId !== "string" || eventId.length === 0) {
    throw new Error("Webhook event id is required");
  }

  // The event type is a string on `event` (Razorpay) or under a nested `event`
  // object; typeof guards keep an object-valued field from being stringified
  // into "[object Object]".
  const nestedType = nestedEvent?.type;
  const rawType =
    typeof nestedType === "string" || typeof nestedType === "number"
      ? nestedType
      : typeof eventField === "string" || typeof eventField === "number"
        ? eventField
        : typeof body.event_type === "string" || typeof body.event_type === "number"
          ? body.event_type
          : undefined;
  const eventType = rawType === undefined ? "unknown" : String(rawType);

  return {
    providerAccountId,
    eventId,
    eventType,
    payload: body,
    receivedAt: new Date().toISOString(),
  };
}
