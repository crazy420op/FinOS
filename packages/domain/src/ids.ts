import { randomUUID } from "node:crypto";

export type BusinessId = string;
export type UserId = string;
export type DocumentId = string;
export type JournalId = string;
export type AccountCode = string;
export type PartyId = string;
export type ItemId = string;
export type ReceiptId = string;
export type AllocationId = string;

/** New UUID identifier. The prefix is accepted for call-site readability but
 * is intentionally ignored so identifiers stay valid `uuid` column values in
 * Postgres (the plan treats IDs as opaque UUID strings). */
export function newId(_prefix?: string): string {
  return randomUUID();
}

export function isValidId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}
