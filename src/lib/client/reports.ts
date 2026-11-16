"use client";

import { useCallback, useEffect, useState } from "react";
import { formatINR } from "@/lib/money";
import { readApiResponse } from "./apiResponse";

/**
 * Client access layer for the server ReportService at GET /api/v1/reports/<key>.
 *
 * Wire notes: server `Money` serializes as a rupee decimal string,
 * so every money field is read through paise().
 * The client never re-derives authoritative totals — only sums displayed rows.
 */

// ---------------------------------------------------------------------------
// Wire DTOs (mirrors packages/domain/src/reporting/reportService.ts)
// ---------------------------------------------------------------------------

// NOTE: Money serialises via Money.toJSON() as a rupee decimal string (e.g.
// "1234.56"), NOT as `{ paise }`. Keep this in sync with the server's
// jsonSafe(Money) output.
export type WireMoney = string;

export type WireAccountType = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";

export interface WireAccount {
  code: string;
  name: string;
  type: WireAccountType;
  control: string | null;
  normalSide: "DEBIT" | "CREDIT";
  active: boolean;
}

export interface WireAccountBalance {
  account: WireAccount;
  debitTotal: WireMoney;
  creditTotal: WireMoney;
  balance: WireMoney;
}

export interface WireTrialBalance {
  businessId: string;
  accounts: WireAccountBalance[];
  totalDebit: WireMoney;
  totalCredit: WireMoney;
  balanced: boolean;
}

export interface WireIncomeStatement {
  businessId: string;
  from: string;
  to: string;
  income: WireAccountBalance[];
  expenses: WireAccountBalance[];
  totalIncome: WireMoney;
  totalExpenses: WireMoney;
  netProfit: WireMoney;
}

export interface WireBalanceSheet {
  businessId: string;
  asOf: string;
  assets: WireAccountBalance[];
  liabilities: WireAccountBalance[];
  equity: WireAccountBalance[];
  totalAssets: WireMoney;
  totalLiabilities: WireMoney;
  totalEquity: WireMoney;
  currentEarnings: WireMoney;
  totalLiabilitiesAndEquity: WireMoney;
  balanced: boolean;
}

export interface WireAgingBucket {
  label: string;
  amount: WireMoney;
}

export interface WirePartyAging {
  partyId: string;
  partyName: string;
  total: WireMoney;
  buckets: WireAgingBucket[];
}

export interface WireStockRow {
  itemId: string;
  itemName?: string;
  locationId: string;
  quantity: string;
  averageCost: WireMoney;
  value: WireMoney;
}

export interface WireException {
  kind: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  message: string;
  referenceId?: string;
  date?: string;
  amount?: WireMoney;
}

export interface WireGeneralLedgerRow {
  date: string;
  journalId: string;
  sourceKind: string;
  description: string;
  debit: WireMoney;
  credit: WireMoney;
  balance: WireMoney;
}

export interface WirePartyStatementLine {
  date: string;
  description: string;
  kind: string;
  accountCode: string;
  debit: WireMoney;
  credit: WireMoney;
  balance: WireMoney;
}

/**
 * CashBankBookRow from packages/domain/src/reporting/reportService.ts.
 * `balance` is a debit-positive running balance scoped to `accountCode` and to
 * the requested `from`/`to` window (the server resets it per account).
 */
export interface WireCashBankBookRow {
  date: string;
  accountCode: string;
  accountName: string;
  description: string;
  debit: WireMoney;
  credit: WireMoney;
  balance: WireMoney;
}

export interface WirePeriod {
  periodKey: string;
  financialYear?: string;
  status?: "OPEN" | "CLOSED";
}

// ---------------------------------------------------------------------------
// Money + date helpers
// ---------------------------------------------------------------------------

/** Convert a rupee decimal string ("1234.56") into paise (123456) exactly. */
function rupeesStringToPaise(value: string): number {
  const cleaned = value.replace(/,/g, "").trim();
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(cleaned)) throw new Error(`Invalid report money value: ${value}`);
  const negative = cleaned.startsWith("-");
  const abs = negative ? cleaned.slice(1) : cleaned;
  const [whole = "0", frac = ""] = abs.split(".");
  const fracPadded = (frac + "00").slice(0, 2);
  // Pad whole to avoid NaN on empty
  const wholeNum = whole === "" ? 0 : Number(whole);
  const fracNum = fracPadded === "" ? 0 : Number(fracPadded);
  if (!Number.isSafeInteger(wholeNum) || !Number.isSafeInteger(fracNum)) throw new Error("Report money exceeds the supported range");
  const total = wholeNum * 100 + fracNum;
  if (!Number.isSafeInteger(total)) throw new Error("Report money exceeds the supported range");
  return negative ? -total : total;
}

/** Read a wire Money value into paise (number). Server Money serialises as a
 *  rupee decimal string, so convert via rupeesStringToPaise. Legacy `{ paise }`
 *  shapes are still tolerated. */
export function paise(money: WireMoney | undefined | null | unknown): number {
  if (money === undefined || money === null) return 0;
  if (typeof money === "string") return rupeesStringToPaise(money);
  if (typeof money === "number") return Number.isFinite(money) ? money : 0;
  if (typeof money === "object") {
    const value = (money as { paise?: unknown }).paise;
    if (value === undefined || value === null) return 0;
    if (typeof value === "string") {
      const n = Number.parseFloat(value);
      return Number.isFinite(n) ? n : 0;
    }
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  }
  return 0;
}

export function formatWireINR(money: WireMoney | undefined | null): string {
  return formatINR(paise(money));
}

/** First business date of a "YYYY-MM" period. */
export function monthStart(period: string): string {
  return `${period}-01`;
}

/** Last business date of a "YYYY-MM" period (works across month lengths). */
export function monthEnd(period: string): string {
  const [year, month] = period.split("-").map(Number);
  if (!year || !month || month < 1 || month > 12) return "";
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "2026-10" → "October 2026" for headings. Deterministic across server and client timezones. */
export function periodLabel(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (match) {
    const year = match[1];
    const monthIdx = Number(match[2]) - 1;
    if (monthIdx >= 0 && monthIdx < 12) {
      return `${MONTH_NAMES[monthIdx]} ${year}`;
    }
  }
  const date = new Date(`${period}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return period;
  return date.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** Server aging bucket label ("current", "1-30", …) → display label. */
export function bucketLabel(label: string): string {
  return label === "current" ? "Current" : label;
}

// ---------------------------------------------------------------------------
// Period options (GET /api/v1/periods with a derived fallback)
// ---------------------------------------------------------------------------

export interface PeriodOption {
  periodKey: string;
  financialYear?: string;
  status?: "OPEN" | "CLOSED";
  /** true when synthesized locally because the server list was empty. */
  derived?: boolean;
}

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

function isValidPeriod(period: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
}

function mergePeriodOptions(rows: WirePeriod[], fallback: string): PeriodOption[] {
  const options = new Map<string, PeriodOption>();
  const defined = isValidPeriod(fallback) ? fallback : currentMonth();
  options.set(defined, { periodKey: defined });
  for (const row of rows ?? []) {
    if (!row?.periodKey || !isValidPeriod(row.periodKey)) continue;
    options.set(row.periodKey, { periodKey: row.periodKey, financialYear: row.financialYear, status: row.status });
  }
  // Newest period first for the selector.
  return [...options.values()].sort((a, b) => b.periodKey.localeCompare(a.periodKey));
}

export async function readApi<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: "no-store" });
  return (await readApiResponse<T>(response)).data;
}

export function usePeriodOptions(defaultPeriod: string): {
  options: PeriodOption[];
  loading: boolean;
  error: string | null;
} {
  const [options, setOptions] = useState<PeriodOption[]>(() =>
    mergePeriodOptions([], defaultPeriod).map((o) => ({ ...o, derived: true })),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    readApi<WirePeriod[]>("/api/v1/periods")
      .then((rows) => {
        if (cancelled) return;
        const merged = mergePeriodOptions(rows ?? [], defaultPeriod);
        const serverKeys = new Set((rows ?? []).map((r) => r?.periodKey).filter(Boolean));
        if (merged.every((o) => serverKeys.has(o.periodKey))) {
          setOptions(merged);
        } else {
          // Keep the selector usable even if the server list is empty.
          setOptions(merged.map((o) => (serverKeys.has(o.periodKey) ? o : { ...o, derived: true })));
        }
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setOptions(mergePeriodOptions([], defaultPeriod).map((o) => ({ ...o, derived: true })));
        setError(err instanceof Error ? err.message : "Unable to load accounting periods");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [defaultPeriod]);

  return { options, loading, error };
}

// ---------------------------------------------------------------------------
// Report fetching hook
// ---------------------------------------------------------------------------

export function useReport<T>(path: string | null): {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!path) {
      setData(null);
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    readApi<T>(path)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Report failed to load");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, tick]);

  return { data, loading, error, reload };
}
