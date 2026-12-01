import { validationError } from "./errors.js";

/**
 * Business dates are Asia/Kolkata calendar dates (YYYY-MM-DD) and are kept
 * distinct from UTC ingestion/posting timestamps. A device clock never
 * decides posting order or a financial period.
 */

export type BusinessDate = string; // "YYYY-MM-DD"
export type Instant = string; // ISO-8601 UTC, e.g. "2026-11-01T06:00:00.000Z"

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const KOLKATA_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Current business date ("YYYY-MM-DD") in the Asia/Kolkata calendar. */
export function kolkataToday(now: Date = new Date()): BusinessDate {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new RangeError("Invalid instant for Asia/Kolkata business date");
  }
  const parts = KOLKATA_DATE_FORMATTER.formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) {
    throw new RangeError(`Unable to format Asia/Kolkata date for ${now.toISOString()}`);
  }
  return `${year}-${month}-${day}`;
}

export interface DateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function parseBusinessDate(value: string): DateParts {
  const match = DATE_RE.exec(value);
  if (!match) throw new RangeError(`Invalid business date: ${JSON.stringify(value)}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // Reject year 0000 and dates that do not exist in the calendar
  // (e.g. 2026-02-31) rather than accepting the regex shape alone.
  if (year < 1 || month < 1 || month > 12) {
    throw new RangeError(`Invalid business date: ${JSON.stringify(value)}`);
  }
  const maxDay = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1]!;
  if (day < 1 || day > maxDay) {
    throw new RangeError(`Invalid business date: ${JSON.stringify(value)}`);
  }
  return { year, month, day };
}

export function isValidBusinessDate(value: string): boolean {
  try {
    parseBusinessDate(value);
    return true;
  } catch {
    return false;
  }
}

/** Validate a calendar business date at domain entry, throwing a 422 DomainError. */
export function assertBusinessDate(value: string, field = "businessDate"): BusinessDate {
  if (!isValidBusinessDate(value)) {
    throw validationError(field, `${field} must be a valid YYYY-MM-DD business date`);
  }
  return value;
}

/** Indian financial year runs 1 April – 31 March. */
export interface FinancialYear {
  start: BusinessDate;
  end: BusinessDate;
  /** e.g. "FY2026-27" for 2026-04-01..2027-03-31 */
  label: string;
}

export function financialYearOf(date: BusinessDate): FinancialYear {
  const { year, month } = parseBusinessDate(date);
  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  const label = `FY${String(startYear).slice(2)}-${String(endYear).slice(2)}`;
  return {
    start: `${startYear}-04-01`,
    end: `${endYear}-03-31`,
    label,
  };
}

/** Accounting period key: calendar month "YYYY-MM". */
export function accountingPeriodOf(date: BusinessDate): string {
  const { year, month } = parseBusinessDate(date);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

/** Compare two business dates lexicographically (safe for YYYY-MM-DD). */
export function compareBusinessDate(a: BusinessDate, b: BusinessDate): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Number of whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: BusinessDate, to: BusinessDate): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const a = Date.UTC(fy!, fm! - 1, fd!);
  const b = Date.UTC(ty!, tm! - 1, td!);
  return Math.round((b - a) / 86_400_000);
}
