import { describe, expect, it } from "vitest";
import { canReadAssistantReport, loadAssistantReport } from "./reports";
import type { AssistantReportKind } from "./types";

const BUSINESS_ID = "biz_alpha";
const PERIOD = "2026-02";
const FIXED_PATHS: Record<AssistantReportKind, string> = {
  "profit-loss": "/api/v1/reports/profit-loss?from=2026-02-01&to=2026-02-28",
  receivables: "/api/v1/reports/trial-balance?to=2026-02-28",
  ledger: "/api/v1/reports/trial-balance?to=2026-02-28",
  exceptions: "/api/v1/reports/exceptions?to=2026-02-28",
  tax: "/api/v1/gst?kind=gstr3b&from=2026-02-01&to=2026-02-28",
  period: "/api/v1/periods",
};

type FakeHandler = Response | ((init?: RequestInit) => Response | Promise<Response>);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fakeFetch(handlers: FakeHandler[]): { calls: Array<{ input: RequestInfo | URL; init?: RequestInit }>; fetchFn: typeof fetch } {
  const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ input, init });
    const handler = handlers.shift();
    if (!handler) throw new Error("unexpected fetch");
    return typeof handler === "function" ? handler(init) : handler;
  }) as typeof fetch;
  return { calls, fetchFn };
}

function sessionBody(permissions: string[], businessId = BUSINESS_ID) {
  return {
    data: {
      user: { id: "user_1", name: "Test User", email: "test@example.test" },
      business: { id: businessId, name: "Test Business" },
      role: "ACCOUNTANT",
      permissions,
      memberships: [{ businessId, businessName: "Test Business", role: "ACCOUNTANT" }],
      csrfToken: "csrf",
      expiresAt: "2026-02-28T00:00:00.000Z",
    },
  };
}

function accountEntry(control: string, balance: string, code = control === "RECEIVABLES" ? "1300" : "1000") {
  return {
    account: { code, name: control, type: "ASSET", control, normalSide: "DEBIT", active: true },
    debitTotal: balance,
    creditTotal: "0.00",
    balance,
  };
}

function trialBalanceBody(
  accounts: Array<Record<string, unknown>> = [accountEntry("RECEIVABLES", "250.00")],
  totals: { totalDebit?: string; totalCredit?: string; balanced?: boolean } = {},
) {
  return {
    data: {
      businessId: BUSINESS_ID,
      accounts,
      totalDebit: totals.totalDebit ?? "1000.00",
      totalCredit: totals.totalCredit ?? "1000.00",
      balanced: totals.balanced ?? true,
    },
    meta: { businessId: BUSINESS_ID, from: "2026-02-01", to: "2026-02-28" },
  };
}

function profitLossBody(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      businessId: BUSINESS_ID,
      from: "2026-02-01",
      to: "2026-02-28",
      income: [],
      expenses: [],
      totalIncome: "100.00",
      totalExpenses: "40.00",
      netProfit: "60.00",
      ...overrides,
    },
    meta: { businessId: BUSINESS_ID, from: "2026-02-01", to: "2026-02-28" },
  };
}

function gstBody(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      businessId: BUSINESS_ID,
      from: "2026-02-01",
      to: "2026-02-28",
      generatedAt: "2026-02-28T00:00:00.000Z",
      outwardTaxableValue: "1000.00",
      outwardTax: "180.00",
      inputTaxableValue: "500.00",
      inputTax: "90.00",
      netTaxPayable: "90.00",
      outwardBuckets: [],
      inputBuckets: [],
      netBuckets: [],
      reconciliation: {
        outputTaxWorkpaper: "180.00",
        outputTaxLedger: "180.00",
        outputVariance: "0.00",
        inputTaxWorkpaper: "90.00",
        inputTaxLedger: "90.00",
        inputVariance: "0.00",
        balanced: true,
      },
      limitations: [],
      ...overrides,
    },
    meta: { from: "2026-02-01", to: "2026-02-28" },
  };
}

function exceptionsBody(items: unknown[] = []) {
  return { data: items, meta: { businessId: BUSINESS_ID, from: "2026-02-01", to: "2026-02-28" } };
}

function periodsBody(items: unknown[] = []) {
  return { data: items, meta: { businessId: BUSINESS_ID } };
}

function bodyFor(kind: AssistantReportKind): unknown {
  switch (kind) {
    case "profit-loss": return profitLossBody();
    case "receivables":
    case "ledger": return trialBalanceBody();
    case "exceptions": return exceptionsBody();
    case "tax": return gstBody();
    case "period": return periodsBody([
      { businessId: BUSINESS_ID, periodKey: PERIOD, financialYear: "FY25-26", status: "CLOSED", closedAt: "2026-03-01T00:00:00.000Z", closedBy: "user_private", closeReason: "customer text" },
    ]);
  }
}

const ALL_REPORT_PERMISSIONS = ["reports.view", "sales.view", "gst.view", "audit.view", "journals.manage"];

describe("canReadAssistantReport", () => {
  it("requires reports.view for every report kind", () => {
    expect(canReadAssistantReport("profit-loss", [])).toBe(false);
    expect(canReadAssistantReport("profit-loss", ["sales.view", "gst.view", "audit.view"])).toBe(false);
    expect(canReadAssistantReport("exceptions", ["reports.view"])).toBe(true);
  });

  it("mirrors the existing action permission mappings", () => {
    expect(canReadAssistantReport("receivables", ["reports.view", "sales.view"])).toBe(true);
    expect(canReadAssistantReport("receivables", ["reports.view", "collect.view"])).toBe(true);
    expect(canReadAssistantReport("receivables", ["reports.view"])).toBe(false);
    expect(canReadAssistantReport("ledger", ["reports.view"])).toBe(true);
    expect(canReadAssistantReport("tax", ["reports.view", "gst.view"])).toBe(true);
    expect(canReadAssistantReport("tax", ["reports.view"])).toBe(false);
    expect(canReadAssistantReport("period", ["reports.view", "audit.view"])).toBe(true);
    expect(canReadAssistantReport("period", ["reports.view", "periods.manage"])).toBe(true);
    expect(canReadAssistantReport("period", ["reports.view"])).toBe(false);
    expect(canReadAssistantReport("period", ["audit.view"])).toBe(false);
  });

  it("fails closed for unknown kinds and malformed permission arrays", () => {
    expect(canReadAssistantReport("unknown" as AssistantReportKind, ["reports.view"])).toBe(false);
    expect(canReadAssistantReport("profit-loss", [42] as unknown as string[])).toBe(false);
    expect(canReadAssistantReport("profit-loss", null as unknown as string[])).toBe(false);
  });
});

describe("loadAssistantReport", () => {
  it.each(Object.keys(FIXED_PATHS) as AssistantReportKind[])(
    "loads %s through a fixed same-origin GET only",
    async (kind) => {
      const { calls, fetchFn } = fakeFetch([
        jsonResponse(sessionBody(ALL_REPORT_PERMISSIONS)),
        jsonResponse(bodyFor(kind)),
      ]);

      const result = await loadAssistantReport(kind, PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn);

      expect(result.source.path).toBe(FIXED_PATHS[kind]);
      expect(calls.map((call) => call.input)).toEqual(["/api/auth/session", FIXED_PATHS[kind]]);
      for (const call of calls) {
        expect(call.init?.method).toBe("GET");
        expect(call.init?.body).toBeUndefined();
        expect(call.init?.cache).toBe("no-store");
        expect(call.init?.credentials).toBe("same-origin");
        expect(call.init?.headers).toEqual({ "x-business-id": BUSINESS_ID });
        expect(call.init?.signal).toBeInstanceOf(AbortSignal);
        expect(String(call.input)).not.toMatch(/^https?:/i);
      }
      expect(result.period).toBe(PERIOD);
      expect(Number.isNaN(Date.parse(result.fetchedAt))).toBe(false);
    },
  );

  it("denies a role without reports.view before any report read", async () => {
    const { calls, fetchFn } = fakeFetch([jsonResponse(sessionBody(["sales.view", "gst.view", "audit.view"]))]);

    await expect(loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn))
      .rejects.toThrow(/role cannot read/i);
    expect(calls).toHaveLength(1);
  });

  it("denies a report-specific permission before any report read", async () => {
    const { calls, fetchFn } = fakeFetch([jsonResponse(sessionBody(["reports.view"]))]);

    await expect(loadAssistantReport("tax", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn))
      .rejects.toThrow(/role cannot read/i);
    expect(calls).toHaveLength(1);
  });

  it("denies a session for a different business before any report read", async () => {
    const { calls, fetchFn } = fakeFetch([jsonResponse(sessionBody(["reports.view"], "biz_other"))]);

    await expect(loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn))
      .rejects.toThrow(/does not match this business/i);
    expect(calls).toHaveLength(1);
  });

  it.each([401, 403])("fails closed when the session endpoint returns %i", async (status) => {
    const { calls, fetchFn } = fakeFetch([jsonResponse({ error: { code: "X", message: "raw server text" } }, status)]);

    await expect(loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn))
      .rejects.toThrow();
    expect(calls).toHaveLength(1);
    expect(calls.map((call) => call.input)).toEqual(["/api/auth/session"]);
  });

  it("rejects a session with malformed permissions before any report read", async () => {
    const { calls, fetchFn } = fakeFetch([jsonResponse({ data: { business: { id: BUSINESS_ID }, permissions: "reports.view" } })]);

    await expect(loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn))
      .rejects.toThrow(/session could not be verified/i);
    expect(calls).toHaveLength(1);
  });

  it.each([401, 403])("fails closed when the report endpoint returns %i", async (status) => {
    const { calls, fetchFn } = fakeFetch([
      jsonResponse(sessionBody(["reports.view"])),
      jsonResponse({ error: { code: "X", message: "raw server text" } }, status),
    ]);

    await expect(loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn))
      .rejects.toThrow();
    expect(calls).toHaveLength(2);
  });

  it("rejects an empty HTTP response body", async () => {
    const { fetchFn } = fakeFetch([
      jsonResponse(sessionBody(["reports.view"])),
      new Response("", { status: 200 }),
    ]);

    await expect(loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn))
      .rejects.toThrow(/unexpected response/i);
  });

  it("rejects a response without a data envelope", async () => {
    const { fetchFn } = fakeFetch([jsonResponse(sessionBody(["reports.view"])), jsonResponse({ ok: true })]);

    await expect(loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn))
      .rejects.toThrow(/unexpected response/i);
  });

  it("rejects numeric money and missing required profit-and-loss fields", async () => {
    const numericMoney = profitLossBody({ netProfit: 60 });
    const { fetchFn } = fakeFetch([jsonResponse(sessionBody(["reports.view"])), jsonResponse(numericMoney)]);
    await expect(loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn))
      .rejects.toThrow(/unexpected response/i);

    const missing = profitLossBody();
    delete (missing.data as Record<string, unknown>).totalIncome;
    const second = fakeFetch([jsonResponse(sessionBody(["reports.view"])), jsonResponse(missing)]);
    await expect(loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, new AbortController().signal, second.fetchFn))
      .rejects.toThrow(/unexpected response/i);
  });

  it("rejects malformed trial-balance, exception, GST and period fields", async () => {
    const badTrial = trialBalanceBody([{ account: { code: "1300", control: "RECEIVABLES" } }]);
    const trial = fakeFetch([jsonResponse(sessionBody(["reports.view", "sales.view"])), jsonResponse(badTrial)]);
    await expect(loadAssistantReport("receivables", PERIOD, BUSINESS_ID, new AbortController().signal, trial.fetchFn))
      .rejects.toThrow(/unexpected response/i);

    const badException = exceptionsBody([{ kind: "UNMATCHED_BANK_ROW", message: "raw customer note" }]);
    const exception = fakeFetch([jsonResponse(sessionBody(["reports.view"])), jsonResponse(badException)]);
    await expect(loadAssistantReport("exceptions", PERIOD, BUSINESS_ID, new AbortController().signal, exception.fetchFn))
      .rejects.toThrow(/unexpected response/i);

    const badGst = gstBody({ netTaxPayable: 90 });
    const gst = fakeFetch([jsonResponse(sessionBody(["reports.view", "gst.view"])), jsonResponse(badGst)]);
    await expect(loadAssistantReport("tax", PERIOD, BUSINESS_ID, new AbortController().signal, gst.fetchFn))
      .rejects.toThrow(/unexpected response/i);

    const badPeriod = periodsBody([{ periodKey: PERIOD }]);
    const period = fakeFetch([jsonResponse(sessionBody(["reports.view", "audit.view"])), jsonResponse(badPeriod)]);
    await expect(loadAssistantReport("period", PERIOD, BUSINESS_ID, new AbortController().signal, period.fetchFn))
      .rejects.toThrow(/unexpected response/i);
  });

  it("rejects a report response for a different business", async () => {
    const body = profitLossBody({ businessId: "biz_other" });
    const { fetchFn } = fakeFetch([jsonResponse(sessionBody(["reports.view"])), jsonResponse(body)]);

    await expect(loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn))
      .rejects.toThrow(/did not match this business/i);
  });

  it.each(["2026-13", "2026-1", "2026-00", "1999-12", "not-a-period"])(
    "rejects invalid period %s without any fetch",
    async (period) => {
      const { calls, fetchFn } = fakeFetch([]);
      await expect(loadAssistantReport("profit-loss", period, BUSINESS_ID, new AbortController().signal, fetchFn))
        .rejects.toThrow(/selected period/i);
      expect(calls).toHaveLength(0);
    },
  );

  it("rejects an unknown kind without any fetch", async () => {
    const { calls, fetchFn } = fakeFetch([]);
    await expect(loadAssistantReport("unknown" as AssistantReportKind, PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn))
      .rejects.toThrow(/selected period/i);
    expect(calls).toHaveLength(0);
  });

  it("renders an authoritative huge negative money string exactly", async () => {
    const huge = "-9007199254740993.01";
    const { fetchFn } = fakeFetch([
      jsonResponse(sessionBody(["reports.view"])),
      jsonResponse(profitLossBody({ totalIncome: huge, totalExpenses: "0.01", netProfit: huge })),
    ]);

    const result = await loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn);

    expect(result.facts).toContain(`Net profit: ${huge}`);
    expect(result.facts).toContain(`Total income: ${huge}`);
    expect(result.summary).toContain(huge);
    expect(result.summary).not.toContain("-9007199254740992");
  });

  it("uses server-provided trial-balance totals without recomputing them", async () => {
    const huge = "-9007199254740993.01";
    const { fetchFn } = fakeFetch([
      jsonResponse(sessionBody(["reports.view"])),
      jsonResponse(trialBalanceBody(
        [accountEntry("RECEIVABLES", "1.00")],
        { totalDebit: huge, totalCredit: "1.00", balanced: false },
      )),
    ]);

    const result = await loadAssistantReport("ledger", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn);

    expect(result.facts).toContain(`Total debits: ${huge}`);
    expect(result.facts).toContain("Total credits: 1.00");
    expect(result.facts).toContain("Trial balance balanced: no");
  });

  it("uses the RECEIVABLES control account balance and does not invent a zero", async () => {
    const trial = trialBalanceBody([
      accountEntry("CASH", "999.99"),
      accountEntry("RECEIVABLES", "-123.45"),
    ]);
    const withAccount = fakeFetch([jsonResponse(sessionBody(["reports.view", "sales.view"])), jsonResponse(trial)]);
    const result = await loadAssistantReport("receivables", PERIOD, BUSINESS_ID, new AbortController().signal, withAccount.fetchFn);
    expect(result.facts).toContain("Receivables control account balance: -123.45");
    expect(result.summary).toContain("-123.45");

    const missing = fakeFetch([
      jsonResponse(sessionBody(["reports.view", "sales.view"])),
      jsonResponse(trialBalanceBody([accountEntry("CASH", "999.99")])),
    ]);
    const absent = await loadAssistantReport("receivables", PERIOD, BUSINESS_ID, new AbortController().signal, missing.fetchFn);
    const projected = [absent.summary, ...absent.facts].join(" ");
    expect(projected).toMatch(/not present/i);
    expect(projected).not.toContain("0.00");
  });

  it("projects exception counts and severities without raw messages, references or amounts", async () => {
    const body = exceptionsBody([
      {
        kind: "UNMATCHED_BANK_ROW",
        severity: "WARNING",
        message: "customer Alice has a private note",
        referenceId: "ref_secret_123",
        date: "2026-02-10",
        amount: "123.45",
      },
      { kind: "UNKNOWN_PAYOUT", severity: "CRITICAL", message: "payout provider raw text", referenceId: "payout_secret" },
      { kind: "NEW_UNKNOWN_KIND", severity: "INFO", message: "another raw note" },
    ]);
    const { fetchFn } = fakeFetch([jsonResponse(sessionBody(["reports.view"])), jsonResponse(body)]);

    const result = await loadAssistantReport("exceptions", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn);
    const projected = [result.title, result.summary, ...result.facts].join(" ");

    expect(result.facts).toContain("Unmatched bank statement rows: 1");
    expect(result.facts).toContain("Payouts with unknown outcome: 1");
    expect(result.summary).toContain("1 warning");
    expect(result.summary).toContain("1 critical");
    expect(projected).not.toContain("Alice");
    expect(projected).not.toContain("ref_secret_123");
    expect(projected).not.toContain("payout_secret");
    expect(projected).not.toContain("123.45");
  });

  it("projects period status without closed-by identifiers or reasons", async () => {
    const { fetchFn } = fakeFetch([
      jsonResponse(sessionBody(["reports.view", "audit.view"])),
      jsonResponse(periodsBody([
        { businessId: BUSINESS_ID, periodKey: PERIOD, financialYear: "FY25-26", status: "CLOSED", closedBy: "user_private", closeReason: "customer text" },
      ])),
    ]);

    const result = await loadAssistantReport("period", PERIOD, BUSINESS_ID, new AbortController().signal, fetchFn);
    const projected = [result.title, result.summary, ...result.facts].join(" ");

    expect(result.facts).toContain("Status: CLOSED");
    expect(result.facts).toContain("Financial year: FY25-26");
    expect(projected).not.toContain("user_private");
    expect(projected).not.toContain("customer text");
  });

  it("propagates a caller abort to the in-flight report fetch", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled by caller");
    let markStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });

    const { calls, fetchFn } = fakeFetch([
      jsonResponse(sessionBody(["reports.view"])),
      (init) => new Promise<Response>((_resolve, reject) => {
        markStarted();
        const signal = init?.signal;
        if (!signal) {
          reject(new Error("missing abort signal"));
          return;
        }
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    ]);

    const pending = loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, controller.signal, fetchFn);
    await started;
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
    expect(calls).toHaveLength(2);
  });

  it("stops reading the response body when the caller aborts", async () => {
    const controller = new AbortController();
    const reason = new Error("body read cancelled");
    let markStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });

    const hangingResponse = {
      ok: true,
      status: 200,
      json: () => {
        markStarted();
        return new Promise<unknown>(() => undefined);
      },
    } as unknown as Response;
    const { fetchFn } = fakeFetch([jsonResponse(sessionBody(["reports.view"])), hangingResponse]);

    const pending = loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, controller.signal, fetchFn);
    await started;
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
  });

  it("does not fetch when the caller signal is already aborted", async () => {
    const controller = new AbortController();
    const reason = new Error("already cancelled");
    controller.abort(reason);
    const { calls, fetchFn } = fakeFetch([]);

    await expect(loadAssistantReport("profit-loss", PERIOD, BUSINESS_ID, controller.signal, fetchFn)).rejects.toBe(reason);
    expect(calls).toHaveLength(0);
  });
});
