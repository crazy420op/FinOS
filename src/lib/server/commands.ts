import { createHash } from "node:crypto";
import { parseDecimal, parseMoney } from "../../../packages/contracts/dist/parse.js";
import { Decimal, Money, isValidBusinessDate } from "@finos/domain";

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
export function optionalString(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}
export function optionalNonNegativeNumber(body: Record<string, unknown>, key: string): number | undefined {
  const value = body[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error(`${key} must be a non-negative number`);
  return value;
}
export function requiredEnum<T extends string>(body: Record<string, unknown>, key: string, allowed: readonly T[]): T {
  const value = requiredString(body, key).toUpperCase();
  if (!(allowed as readonly string[]).includes(value)) throw new Error(`${key} must be one of ${allowed.join(", ")}`);
  return value as T;
}
export function optionalEnum<T extends string>(body: Record<string, unknown>, key: string, allowed: readonly T[]): T | undefined {
  const raw = body[key];
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string") throw new Error(`${key} must be one of ${allowed.join(", ")}`);
  const value = raw.trim().toUpperCase();
  if (!value) return undefined;
  if (!(allowed as readonly string[]).includes(value)) throw new Error(`${key} must be one of ${allowed.join(", ")}`);
  return value as T;
}
export function businessDate(value: string, field: string): string {
  if (!isValidBusinessDate(value)) throw new Error(`${field} must be a valid YYYY-MM-DD business date`);
  return value;
}
export function requiredBusinessDate(body: Record<string, unknown>, key: string): string {
  return businessDate(requiredString(body, key), key);
}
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
/** Thrown when a state-changing route is called without the workspace version, mapped to HTTP 428 by the API error handler. */
export class MissingWorkspaceVersionError extends Error {
  constructor() {
    super("Missing workspace version: send the x-workspace-version header with the version your view was loaded at.");
    this.name = "MissingWorkspaceVersionError";
  }
}
/** Like {@link expectedVersion}, but mandatory: throws (HTTP 428) when the caller omits the version, so last-writer-wins interleaving cannot happen silently. */
export function requiredExpectedVersion(request: Request, body?: Record<string, unknown>): bigint {
  const version = expectedVersion(request, body);
  if (version === null) throw new MissingWorkspaceVersionError();
  return version;
}
export function jsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_key, item: unknown) => typeof item === "bigint" ? item.toString() : item)) as T;
}
