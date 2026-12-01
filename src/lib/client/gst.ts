"use client";

// Wire types and read helpers for the server GST workpapers.
// Money and decimals arrive as strings (Money.toJSON / Decimal.toJSON) and are
// converted to paise only here for rendering. The server remains the source of
// truth for every GST total.

import { postCommand } from "@/lib/commandClient";
import { readApiResponse } from "./apiResponse";

export type GstSnapshotKind = "GSTR1" | "GSTR3B";

export interface GstTaxBucket {
  component: string;
  rate: string;
  taxableValue: string;
  taxAmount: string;
  documentCount: number;
}

export interface GstTaxLine {
  component: string;
  rate: string;
  amount: string;
}

/**
 * Evidence that a source fact could not be attributed to an exact rate base
 * (legacy merged tax lines). Included in totals, excluded from buckets.
 */
export interface GstUnresolvedFact {
  documentType: string;
  documentId: string;
  hsn: string;
  reason: string;
  taxableValue: string;
  taxAmount: string;
}

export interface GstRegisterRow {
  documentType: "INVOICE" | "CREDIT_NOTE" | "BILL" | "PURCHASE_RETURN" | "SETTLEMENT";
  documentId: string;
  documentNumber?: string;
  documentDate: string;
  partyId?: string;
  partyName?: string;
  partyGstin?: string;
  supplyType: "INTRASTATE" | "INTERSTATE";
  placeOfSupplyState: string;
  hsn: string;
  taxableValue: string;
  taxLines: GstTaxLine[];
  taxAmount: string;
  documentTotal: string;
}

export interface GstRegister {
  businessId: string;
  from: string;
  to: string;
  rows: GstRegisterRow[];
  taxableValue: string;
  taxAmount: string;
  buckets: GstTaxBucket[];
  unresolved: GstUnresolvedFact[];
}

/** Stable identity for an HSN-granular GST register row. */
export function gstRegisterRowKey(
  row: Pick<GstRegisterRow, "documentType" | "documentId" | "hsn">,
): string {
  return `${row.documentType}:${row.documentId}:${row.hsn}`;
}

export interface GstReconciliation {
  outputTaxWorkpaper: string;
  outputTaxLedger: string;
  outputVariance: string;
  inputTaxWorkpaper: string;
  inputTaxLedger: string;
  inputVariance: string;
  balanced: boolean;
}

export interface GstSummary {
  businessId: string;
  from: string;
  to: string;
  generatedAt: string;
  outwardTaxableValue: string;
  outwardTax: string;
  inputTaxableValue: string;
  inputTax: string;
  netTaxPayable: string;
  outwardBuckets: GstTaxBucket[];
  inputBuckets: GstTaxBucket[];
  netBuckets: GstTaxBucket[];
  reconciliation: GstReconciliation;
  unresolved: GstUnresolvedFact[];
  limitations: string[];
}

export interface GstSnapshot {
  id: string;
  kind: GstSnapshotKind;
  periodKey: string;
  from: string;
  to: string;
  status: "PREPARED" | "REVIEWED";
  generatedAt: string;
  generatedBy?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  taxableValue: string;
  taxAmount: string;
  netTaxPayable: string;
  buckets: GstTaxBucket[];
  documentIds: string[];
  unresolved?: GstUnresolvedFact[];
  calculationVersion?: "SOURCE_FACT_V2";
}

export interface GstPeriod {
  periodKey: string;
  financialYear: string;
  status: "OPEN" | "CLOSED";
  closedAt?: string;
  closedBy?: string;
  closeReason?: string;
}

async function readApi<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: "no-store", credentials: "same-origin" });
  return (await readApiResponse<T>(response)).data;
}

export function fetchPeriods(): Promise<GstPeriod[]> {
  return readApi<GstPeriod[]>("/api/v1/periods");
}

export function fetchGstRegister(period: string, kind: "gstr1" | "purchase" = "gstr1"): Promise<GstRegister> {
  const { from, to } = periodRange(period);
  const query = new URLSearchParams({ kind, from, to });
  return readApi<GstRegister>(`/api/v1/gst?${query.toString()}`);
}

export function fetchGstSummary(period: string): Promise<GstSummary> {
  const { from, to } = periodRange(period);
  const query = new URLSearchParams({ kind: "gstr3b", from, to });
  return readApi<GstSummary>(`/api/v1/gst?${query.toString()}`);
}

export function fetchGstSnapshots(period?: string): Promise<GstSnapshot[]> {
  const query = period ? `?period=${encodeURIComponent(period)}` : "";
  return readApi<GstSnapshot[]>(`/api/v1/gst/snapshots${query}`);
}

export function createGstSnapshot(input: { kind: GstSnapshotKind; period: string; review?: boolean }): Promise<{ snapshot: GstSnapshot }> {
  const { from, to } = periodRange(input.period);
  return postCommand<{ snapshot: GstSnapshot }>("/api/v1/gst/snapshots", {
    kind: input.kind,
    from,
    to,
    review: input.review === true,
  });
}

export function reviewGstSnapshot(id: string): Promise<{ snapshot: GstSnapshot }> {
  return postCommand<{ snapshot: GstSnapshot }>(
    `/api/v1/gst/snapshots/${encodeURIComponent(id)}/review`,
    {},
  );
}

export function fetchPortalReturn<T = unknown>(kind: "gstr1" | "gstr3b", period: string): Promise<T> {
  return readApi<T>(`/api/v1/${kind}?period=${encodeURIComponent(period)}`);
}

/** Convert a server money string ("1234.56") to integer paise. */
export function paiseFromMoney(value: string | null | undefined): number {
  if (!value) return 0;
  const text = value.trim();
  const negative = text.startsWith("-");
  const [whole, fraction = ""] = text.replace(/^-/, "").split(".");
  const rupees = Number(whole || "0");
  const paise = Number((fraction + "00").slice(0, 2));
  if (!Number.isFinite(rupees) || !Number.isFinite(paise)) return 0;
  return (negative ? -1 : 1) * (rupees * 100 + paise);
}

/** Convert a server decimal rate ("0.09") to a percentage (9). */
export function taxRatePercent(rate: string): number {
  const value = Number(rate);
  return Number.isFinite(value) ? Number((value * 100).toFixed(2)) : 0;
}

export function periodRange(period: string): { from: string; to: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month >= 1 && month <= 12) {
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      return { from: `${period}-01`, to: `${period}-${String(lastDay).padStart(2, "0")}` };
    }
  }
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const key = `${year}-${String(month).padStart(2, "0")}`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${key}-01`, to: `${key}-${String(lastDay).padStart(2, "0")}` };
}

const GST_MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function periodLabel(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return period || "—";
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  if (monthIdx >= 0 && monthIdx < 12) {
    return `${GST_MONTH_NAMES[monthIdx]} ${year}`;
  }
  return new Date(Date.UTC(Number(year), monthIdx, 1)).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** GSTR-3B monthly due date: the 20th of the following month. */
export function gstrDueDate(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return "—";
  const year = Number(match[1]);
  const month = Number(match[2]);
  return new Date(Date.UTC(year, month, 20)).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
