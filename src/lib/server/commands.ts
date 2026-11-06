import { createHash } from "node:crypto";
import { parseDecimal, parseMoney } from "../../../packages/contracts/dist/parse.js";
import { Decimal, Money } from "@finos/domain";

export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Request body must be a JSON object");
  return body as Record<string, unknown>;
}
export function requiredString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`${key} is required`);
  return value.trim();
}
export function optionalString(body: Record<string, unknown>, key: string): string | undefined { return typeof body[key] === "string" && body[key] ? String(body[key]) : undefined; }
export function money(value: unknown): Money {
  if (typeof value === "number" && Number.isSafeInteger(value)) return Money.fromPaise(BigInt(value));
  if (typeof value !== "string") throw new Error("Money must be a rupee string such as 1000.00");
  return Money.fromPaise(parseMoney(value).paise);
}
export function decimal(value: unknown): Decimal {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") throw new Error("Decimal value is required");
  const parsed = parseDecimal(value);
  return Decimal.fromString(value, parsed.scale);
}
export function requestHash(body: unknown): string { return createHash("sha256").update(JSON.stringify(body)).digest("hex"); }
export function idempotencyKey(request: Request): string | undefined { return request.headers.get("idempotency-key") ?? request.headers.get("x-idempotency-key") ?? undefined; }
export function expectedVersion(request: Request, body?: Record<string, unknown>): bigint | null {
  const value = request.headers.get("x-workspace-version") ?? (typeof body?.version === "string" || typeof body?.version === "number" ? String(body.version) : undefined);
  return value === undefined ? null : BigInt(value);
}
export function jsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_key, item: unknown) => typeof item === "bigint" ? item.toString() : item)) as T;
}
