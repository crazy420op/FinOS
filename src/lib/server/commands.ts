import { createHash } from "node:crypto";
import { parseDecimal, parseMoney } from "../../../packages/contracts/dist/parse.js";
import { Decimal, Money, isValidBusinessDate } from "@finos/domain";
import { readLimitedText } from "./requestBody";

/** A deliberate boundary-validation error whose message is safe for callers. */
export class InputError extends Error {
  constructor(message: string) { super(message); this.name = "InputError"; }
}

export async function jsonBody(request: Request, { allowEmpty = false } = {}): Promise<Record<string, unknown>> {
  const text = await readLimitedText(request);
  if (allowEmpty && !text.trim()) return {};
  let body: unknown;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new InputError("Request body must be a JSON object");
  return body as Record<string, unknown>;
}
export function requiredString(body: Record<string, unknown>, key: string): string {
  const value = body?.[key];
  if (typeof value !== "string" || !value.trim()) throw new InputError(`${key} is required`);
  return value.trim();
}
export function optionalString(body: Record<string, unknown>, key: string): string | undefined {
  const value = body?.[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}
export function optionalNonNegativeNumber(body: Record<string, unknown>, key: string): number | undefined {
  const value = body?.[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new InputError(`${key} must be a non-negative number`);
  return value;
}
export function requiredEnum<T extends string>(body: Record<string, unknown>, key: string, allowed: readonly T[]): T {
  const value = requiredString(body, key).toUpperCase();
  if (!(allowed as readonly string[]).includes(value)) throw new InputError(`${key} must be one of ${allowed.join(", ")}`);
  return value as T;
}
export function optionalEnum<T extends string>(body: Record<string, unknown>, key: string, allowed: readonly T[]): T | undefined {
  const raw = body?.[key];
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string") throw new InputError(`${key} must be one of ${allowed.join(", ")}`);
  const value = raw.trim().toUpperCase();
  if (!value) return undefined;
  if (!(allowed as readonly string[]).includes(value)) throw new InputError(`${key} must be one of ${allowed.join(", ")}`);
  return value as T;
}
export function businessDate(value: string, field: string): string {
  if (!isValidBusinessDate(value)) throw new InputError(`${field} must be a valid YYYY-MM-DD business date`);
  return value;
}
export function requiredBusinessDate(body: Record<string, unknown>, key: string): string {
  return businessDate(requiredString(body, key), key);
}
export function optionalBusinessDate(body: Record<string, unknown>, key: string): string | undefined {
  const value = optionalString(body, key);
  return value ? businessDate(value, key) : undefined;
}
export function money(value: unknown): Money {
  if (typeof value === "number" && Number.isSafeInteger(value)) return Money.fromPaise(BigInt(value));
  if (typeof value !== "string") throw new InputError("Money must be a rupee string such as 1000.00");
  try { return Money.fromPaise(parseMoney(value).paise); }
  catch (error) { if (error instanceof RangeError) throw new InputError(error.message); throw error; }
}
export function decimal(value: unknown): Decimal {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") throw new InputError("Decimal value is required");
  try {
    const parsed = parseDecimal(value);
    return Decimal.fromString(value, parsed.scale);
  } catch (error) { if (error instanceof RangeError) throw new InputError(error.message); throw error; }
}
function stripTopLevelVersion(body: unknown): unknown {
  return body && typeof body === "object" && !Array.isArray(body)
    ? Object.fromEntries(Object.entries(body).filter(([key]) => key !== "version"))
    : body;
}
function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonicalizeJson(item)]),
    );
  }
  return value;
}
export function legacyRequestHash(body: unknown): string {
  // Pre-canonicalization SHA-256 digest retained for in-flight retries across deployments.
  return createHash("sha256").update(JSON.stringify(stripTopLevelVersion(body)) ?? "null").digest("hex");
}
export function requestHash(body: unknown): string {
  // Optimistic concurrency metadata is not part of the financial request identity.
  return createHash("sha256").update(JSON.stringify(canonicalizeJson(stripTopLevelVersion(body))) ?? "null").digest("hex");
}
export interface IdempotencyReplay {
  operation: string;
  key: string;
  requestHash: string;
  legacyRequestHash?: string;
}
export function idempotencyReplay(operation: string, key: string | undefined, body: unknown): IdempotencyReplay | undefined {
  return key
    ? { operation, key, requestHash: requestHash(body), legacyRequestHash: legacyRequestHash(body) }
    : undefined;
}
export function executeIdempotent<T>(
  workspace: {
    services: {
      idempotency: {
        run<R>(businessId: string, operation: string, key: string, requestHash: string, fn: () => R): { result: R; replayed: boolean };
      };
    };
    legacyReplay?: {
      operation: string;
      key: string;
      requestHash: string;
      legacyRequestHash: string;
    };
  },
  businessId: string,
  operation: string,
  key: string | undefined,
  body: unknown,
  execute: () => T,
): { result: T; replayed: boolean } {
  if (!key) return { result: execute(), replayed: false };
  const hash = requestHash(body);
  const storedHash = workspace.legacyReplay?.operation === operation
    && workspace.legacyReplay.key === key
    && workspace.legacyReplay.requestHash === hash
    ? workspace.legacyReplay.legacyRequestHash
    : hash;
  return workspace.services.idempotency.run(businessId, operation, key, storedHash, execute);
}
export function idempotencyKey(request: Request): string | undefined {
  const raw = request.headers.get("idempotency-key") ?? request.headers.get("x-idempotency-key");
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}
export function expectedVersion(request: Request, body?: Record<string, unknown>): bigint | null {
  const value = request.headers.get("x-workspace-version") ?? (typeof body?.version === "string" || typeof body?.version === "number" ? String(body.version) : undefined);
  if (value === undefined) return null;
  if (!/^[0-9]+$/.test(value)) throw new InputError("Workspace version must be a non-negative integer");
  return BigInt(value);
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
