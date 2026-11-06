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

/** New UUID identifier; prefix is optional and cosmetic (used in tests). */
export function newId(prefix?: string): string {
  const id = randomUUID();
  return prefix ? `${prefix}_${id}` : id;
}

export function isValidId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}
