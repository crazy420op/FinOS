import { isValidPeriod } from "@/lib/copilot/types";
import type { AssistantExplanation, AssistantReportKind } from "./types";

// Read-only report loading for the local assistant.
//
// Boundaries enforced here:
// - only fixed, relative GET endpoints; no caller-supplied paths or methods;
// - every request is same-origin, uncached, business-scoped and abortable;
// - permissions are read from the server session and checked again locally;
// - response money is kept as the server's decimal string, never coerced;
// - only bounded, non-identifying projections reach the explanation.

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_BUSINESS_ID_LENGTH = 200;
const MONEY_PATTERN = /^-?\d+\.\d{2}$/;
const REPORT_KINDS: readonly AssistantReportKind[] = [
  "profit-loss",
  "receivables",
  "ledger",
  "tax",
  "exceptions",
  "period",
];

const SESSION_EXPIRED = "Your session is no longer valid. Sign in and try again.";
const SESSION_UNVERIFIED = "Your session could not be verified. Sign in and try again.";
const SESSION_BUSINESS_MISMATCH = "Your session does not match this business. Refresh and try again.";
const SESSION_DENIED = "You do not have access to this business.";
const ACCESS_DENIED = "Your role cannot read this report.";
const REPORT_UNAVAILABLE = "The report could not be loaded. Try again.";
const REPORT_MALFORMED = "The report returned an unexpected response. Refresh and try again.";
const REPORT_BUSINESS_MISMATCH = "The report response did not match this business. Refresh and try again.";
const INVALID_REQUEST = "This report cannot be loaded for the selected period.";

type JsonRecord = Record<string, unknown>;
type Severity = "INFO" | "WARNING" | "CRITICAL";

const SEVERITIES = new Set<string>(["INFO", "WARNING", "CRITICAL"]);

// Fixed, non-identifying descriptions for the exception kinds the report
// service can return. Unknown kinds are grouped by a fixed label.
const EXCEPTION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  UNMATCHED_BANK_ROW: "Unmatched bank statement rows",
  UNALLOCATED_RECEIPT: "Unallocated customer receipts",
  UNMATCHED_SETTLEMENT: "Unmatched provider settlements",
  PENDING_PAYMENT_REQUEST: "Pending payment requests",
  UNKNOWN_PAYOUT: "Payouts with unknown outcome",
  OVERDUE_RECEIVABLE: "Overdue receivables",
  OVERDUE_PAYABLE: "Overdue payables",
  UNBALANCED_TRIAL_BALANCE: "Unbalanced trial balance",
});

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown): JsonRecord {
  if (!isRecord(value)) throw new Error(REPORT_MALFORMED);
  return value;
}

function requireArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error(REPORT_MALFORMED);
  return value;
}

function requireString(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(REPORT_MALFORMED);
  return value;
}

function requireMoney(value: unknown): string {
  if (typeof value !== "string" || !MONEY_PATTERN.test(value)) throw new Error(REPORT_MALFORMED);
  return value;
}

function requireBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error(REPORT_MALFORMED);
  return value;
}

function assertBusinessId(value: unknown, businessId: string): void {
  if (value !== undefined && value !== businessId) throw new Error(REPORT_BUSINESS_MISMATCH);
}

function readEnvelope(body: unknown): { data: unknown; meta: JsonRecord | null } {
  const root = requireRecord(body);
  if (!Object.hasOwn(root, "data")) throw new Error(REPORT_MALFORMED);
  return {
    data: root.data,
    meta: root.meta === undefined ? null : requireRecord(root.meta),
  };
}

function readReportData(body: unknown, businessId: string): unknown {
  const { data, meta } = readEnvelope(body);
  if (meta !== null) assertBusinessId(meta.businessId, businessId);
  return data;
}

function isAssistantReportKind(value: unknown): value is AssistantReportKind {
  return typeof value === "string" && (REPORT_KINDS as readonly string[]).includes(value);
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

function isAbortLike(error: unknown): boolean {
  return isRecord(error) && (error.name === "AbortError" || error.name === "TimeoutError");
}

function throwRequestError(error: unknown, signal: AbortSignal, fallback: string): never {
  if (signal.aborted) throw abortReason(signal);
  if (isAbortLike(error)) throw error;
  throw new Error(fallback);
}

/** Race a body read against the request signal, so an abort also stops body parsing. */
function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => undefined);
    return Promise.reject(abortReason(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

async function fetchJson(
  path: string,
  businessId: string,
  signal: AbortSignal,
  fetchFn: typeof fetch,
  messages: { unavailable: string; malformed: string; denied: string },
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(path, {
      method: "GET",
      headers: { "x-business-id": businessId },
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      signal,
    });
  } catch (error) {
    throwRequestError(error, signal, messages.unavailable);
  }

  if (!response.ok) {
    if (response.status === 401) throw new Error(SESSION_EXPIRED);
    if (response.status === 403) throw new Error(messages.denied);
    throw new Error(messages.unavailable);
  }

  try {
    return await raceWithAbort(response.json(), signal);
  } catch (error) {
    throwRequestError(error, signal, messages.malformed);
  }
}

function readSessionPermissions(body: unknown, businessId: string): string[] {
  const root = isRecord(body) ? body : null;
  const data = root !== null && Object.hasOwn(root, "data") && isRecord(root.data) ? root.data : null;
  const business = data !== null && isRecord(data.business) ? data.business : null;
  if (data === null || business === null || typeof business.id !== "string" || business.id.length === 0) {
    throw new Error(SESSION_UNVERIFIED);
  }
  if (business.id !== businessId) throw new Error(SESSION_BUSINESS_MISMATCH);
  const permissions = data.permissions;
  if (!Array.isArray(permissions) || !permissions.every((permission) => typeof permission === "string")) {
    throw new Error(SESSION_UNVERIFIED);
  }
  return permissions as string[];
}

function monthRange(period: string): { from: string; to: string } {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  // Day zero of the following month is the last day of the selected month.
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${period}-01`, to: `${period}-${String(lastDay).padStart(2, "0")}` };
}

function reportPath(kind: AssistantReportKind, range: { from: string; to: string }): string {
  switch (kind) {
    case "profit-loss":
      return `/api/v1/reports/profit-loss?from=${range.from}&to=${range.to}`;
    case "receivables":
    case "ledger":
      return `/api/v1/reports/trial-balance?to=${range.to}`;
    case "exceptions":
      return `/api/v1/reports/exceptions?to=${range.to}`;
    case "tax":
      return `/api/v1/gst?kind=gstr3b&from=${range.from}&to=${range.to}`;
    case "period":
      return "/api/v1/periods";
  }
}

function explanation(
  title: string,
  summary: string,
  facts: string[],
  period: string,
  fetchedAt: string,
  label: string,
  path: string,
  module: AssistantExplanation["source"]["module"],
): AssistantExplanation {
  return { title, summary, facts, period, fetchedAt, source: { label, path, module } };
}

function explainProfitLoss(
  data: unknown,
  businessId: string,
  period: string,
  path: string,
  fetchedAt: string,
): AssistantExplanation {
  const record = requireRecord(data);
  assertBusinessId(record.businessId, businessId);
  const totalIncome = requireMoney(record.totalIncome);
  const totalExpenses = requireMoney(record.totalExpenses);
  const netProfit = requireMoney(record.netProfit);
  return explanation(
    `Profit and loss for ${period}`,
    `Profit and loss for ${period}: net profit ${netProfit}.`,
    [`Total income: ${totalIncome}`, `Total expenses: ${totalExpenses}`, `Net profit: ${netProfit}`],
    period,
    fetchedAt,
    "Profit and loss report",
    path,
    "reports",
  );
}

function explainReceivables(
  data: unknown,
  businessId: string,
  period: string,
  path: string,
  fetchedAt: string,
): AssistantExplanation {
  const record = requireRecord(data);
  assertBusinessId(record.businessId, businessId);
  const accounts = requireArray(record.accounts);
  const controlBalances: string[] = [];
  for (const item of accounts) {
    const entry = requireRecord(item);
    // The report service serializes AccountBalance with a nested account
    // object; the wire shape is { account, debitTotal, creditTotal, balance }.
    const account = requireRecord(entry.account);
    if (account.control != null && typeof account.control !== "string") throw new Error(REPORT_MALFORMED);
    if (account.control === "RECEIVABLES") controlBalances.push(requireMoney(entry.balance));
  }

  if (controlBalances.length === 0) {
    return explanation(
      `Outstanding receivables for ${period}`,
      `The receivables control account was not present in the trial balance for ${period}; no balance is reported.`,
      ["The RECEIVABLES control account was not present in the returned trial balance."],
      period,
      fetchedAt,
      "Receivables control account (trial balance)",
      path,
      "collections",
    );
  }
  if (controlBalances.length > 1) {
    throw new Error("More than one receivables control account was returned. Open Reports to review the trial balance.");
  }

  const balance = controlBalances[0];
  return explanation(
    `Outstanding receivables for ${period}`,
    `Receivables control-account balance for ${period}: ${balance}.`,
    [`Receivables control account balance: ${balance}`],
    period,
    fetchedAt,
    "Receivables control account (trial balance)",
    path,
    "collections",
  );
}

function explainLedger(
  data: unknown,
  businessId: string,
  period: string,
  path: string,
  fetchedAt: string,
): AssistantExplanation {
  const record = requireRecord(data);
  assertBusinessId(record.businessId, businessId);
  // Structural check only; ledger facts use the server totals, never a recomputation.
  for (const item of requireArray(record.accounts)) requireRecord(requireRecord(item).account);
  const totalDebit = requireMoney(record.totalDebit);
  const totalCredit = requireMoney(record.totalCredit);
  const balanced = requireBoolean(record.balanced);
  return explanation(
    `Trial balance for ${period}`,
    `Trial balance for ${period}: total debits ${totalDebit}, total credits ${totalCredit}.`,
    [
      `Total debits: ${totalDebit}`,
      `Total credits: ${totalCredit}`,
      `Trial balance balanced: ${balanced ? "yes" : "no"}`,
    ],
    period,
    fetchedAt,
    "Trial balance",
    path,
    "accounting",
  );
}

function explainExceptions(
  data: unknown,
  period: string,
  path: string,
  fetchedAt: string,
): AssistantExplanation {
  const items = requireArray(data);
  const counts = new Map<string, number>();
  let info = 0;
  let warning = 0;
  let critical = 0;

  for (const item of items) {
    const record = requireRecord(item);
    const kind = requireString(record.kind);
    if (typeof record.severity !== "string" || !SEVERITIES.has(record.severity)) throw new Error(REPORT_MALFORMED);
    const severity = record.severity as Severity;
    if (severity === "INFO") info += 1;
    else if (severity === "WARNING") warning += 1;
    else critical += 1;
    const label = EXCEPTION_LABELS[kind] ?? "Unrecognized exception kinds";
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  // Keep the projection bounded: at most five fixed labels/counts, no messages,
  // references, dates, amounts or record rows.
  const ordered = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const facts = ordered.slice(0, 4).map(([label, count]) => `${label}: ${count}`);
  if (ordered.length > 4) {
    const remaining = ordered.slice(4).reduce((sum, entry) => sum + entry[1], 0);
    facts.push(`Additional exception kinds: ${remaining}`);
  }

  const total = items.length;
  const summary = total === 0
    ? `No reconciliation exceptions were reported for ${period}.`
    : `${total} reconciliation exception${total === 1 ? "" : "s"} reported for ${period}: ` +
      `${warning} warning${warning === 1 ? "" : "s"}, ${critical} critical, ${info} info.`;

  return explanation(
    `Reconciliation exceptions for ${period}`,
    summary,
    facts,
    period,
    fetchedAt,
    "Reconciliation exceptions",
    path,
    "reports",
  );
}

function explainTax(
  data: unknown,
  businessId: string,
  period: string,
  path: string,
  fetchedAt: string,
): AssistantExplanation {
  const record = requireRecord(data);
  assertBusinessId(record.businessId, businessId);
  const outwardTaxableValue = requireMoney(record.outwardTaxableValue);
  const outwardTax = requireMoney(record.outwardTax);
  const inputTaxableValue = requireMoney(record.inputTaxableValue);
  const inputTax = requireMoney(record.inputTax);
  const netTaxPayable = requireMoney(record.netTaxPayable);
  const reconciliation = requireRecord(record.reconciliation);
  const balanced = requireBoolean(reconciliation.balanced);
  return explanation(
    `GST summary for ${period}`,
    `GSTR-3B preparation for ${period}: net tax payable ${netTaxPayable}.`,
    [
      `Outward taxable value: ${outwardTaxableValue}`,
      `Outward tax: ${outwardTax}`,
      `Input taxable value: ${inputTaxableValue}`,
      `Input tax: ${inputTax}`,
      `Net tax payable: ${netTaxPayable}`,
      `GST control reconciliation: ${balanced ? "balanced" : "does not balance"}`,
    ],
    period,
    fetchedAt,
    "GSTR-3B preparation",
    path,
    "gst",
  );
}

function explainPeriod(
  data: unknown,
  businessId: string,
  period: string,
  path: string,
  fetchedAt: string,
): AssistantExplanation {
  const items = requireArray(data);
  let selected: JsonRecord | null = null;
  let matches = 0;

  for (const item of items) {
    const record = requireRecord(item);
    const periodKey = requireString(record.periodKey);
    requireString(record.financialYear);
    if (record.status !== "OPEN" && record.status !== "CLOSED") throw new Error(REPORT_MALFORMED);
    assertBusinessId(record.businessId, businessId);
    if (periodKey === period) {
      selected = record;
      matches += 1;
    }
  }
  if (matches > 1) throw new Error(REPORT_MALFORMED);

  if (selected === null) {
    return explanation(
      `Period ${period}: not listed`,
      `The selected period ${period} is not listed in the period register; its lock state is not reported.`,
      ["No period record was returned for the selected month."],
      period,
      fetchedAt,
      "Accounting periods",
      path,
      "accounting",
    );
  }

  const status = selected.status as "OPEN" | "CLOSED";
  const financialYear = requireString(selected.financialYear);
  const closed = status === "CLOSED";
  return explanation(
    `Period ${period}: ${closed ? "closed" : "open"}`,
    closed
      ? `Period ${period} is closed; entries are read-only until it is reopened.`
      : `Period ${period} is open; documents can be created and posted.`,
    [`Status: ${status}`, `Financial year: ${financialYear}`],
    period,
    fetchedAt,
    "Accounting periods",
    path,
    "accounting",
  );
}

/**
 * Whether the caller's effective permissions allow the report. Every report
 * needs reports.view; this mirrors the existing copilot action mappings and
 * fails closed for unknown kinds or malformed permission arrays.
 */
export function canReadAssistantReport(kind: AssistantReportKind, permissions: readonly string[]): boolean {
  if (!Array.isArray(permissions)) return false;
  const held = new Set<string>();
  for (const permission of permissions) {
    if (typeof permission !== "string") return false;
    held.add(permission);
  }
  if (!held.has("reports.view")) return false;

  switch (kind) {
    case "profit-loss":
    case "exceptions":
      return true;
    case "receivables":
      return held.has("sales.view") || held.has("collect.view");
    case "ledger":
      return held.has("journals.manage") || held.has("reports.view");
    case "tax":
      return held.has("gst.view");
    case "period":
      return held.has("periods.manage") || held.has("audit.view") || held.has("settings.view");
    default:
      return false;
  }
}

/**
 * Load one read-only assistant explanation for the selected month.
 * The caller owns cancellation; the same signal is passed to every fetch and
 * body read. Rejections never echo server or customer text.
 */
export async function loadAssistantReport(
  kind: AssistantReportKind,
  period: string,
  businessId: string,
  signal: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<AssistantExplanation> {
  if (
    !isAssistantReportKind(kind) ||
    !isValidPeriod(period) ||
    typeof businessId !== "string" ||
    businessId.length === 0 ||
    businessId.length > MAX_BUSINESS_ID_LENGTH
  ) {
    throw new Error(INVALID_REQUEST);
  }
  if (!signal || typeof signal.aborted !== "boolean") throw new Error(INVALID_REQUEST);
  signal.throwIfAborted();
  if (typeof fetchFn !== "function") throw new Error(REPORT_UNAVAILABLE);

  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);

  const sessionBody = await fetchJson(
    "/api/auth/session",
    businessId,
    requestSignal,
    fetchFn,
    { unavailable: SESSION_UNVERIFIED, malformed: SESSION_UNVERIFIED, denied: SESSION_DENIED },
  );
  const permissions = readSessionPermissions(sessionBody, businessId);
  if (!canReadAssistantReport(kind, permissions)) throw new Error(ACCESS_DENIED);

  const range = monthRange(period);
  const path = reportPath(kind, range);
  const body = await fetchJson(
    path,
    businessId,
    requestSignal,
    fetchFn,
    { unavailable: REPORT_UNAVAILABLE, malformed: REPORT_MALFORMED, denied: ACCESS_DENIED },
  );
  const data = readReportData(body, businessId);
  const fetchedAt = new Date().toISOString();

  switch (kind) {
    case "profit-loss":
      return explainProfitLoss(data, businessId, period, path, fetchedAt);
    case "receivables":
      return explainReceivables(data, businessId, period, path, fetchedAt);
    case "ledger":
      return explainLedger(data, businessId, period, path, fetchedAt);
    case "exceptions":
      return explainExceptions(data, period, path, fetchedAt);
    case "tax":
      return explainTax(data, businessId, period, path, fetchedAt);
    case "period":
      return explainPeriod(data, businessId, period, path, fetchedAt);
  }
}
