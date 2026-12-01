import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const gstr3bMock = vi.hoisted(() => vi.fn(() => ({ rows: [] })));
const incomeStatementMock = vi.hoisted(() => vi.fn(() => ({ netProfit: "0" })));

vi.mock("./_lib", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./_lib")>()),
  requireApiOrSession: async () => ({ businessId: "biz-1", business: {} }),
  withAuth: async (_request: Request, handler: (snapshot: unknown) => Response) => handler({
    business: { gstin: "27AAPFU0939F1ZV" },
    invoices: [],
    bills: [],
    journals: [],
    accounts: [],
  }),
}));

vi.mock("@/lib/server/workspace", () => ({
  loadWorkspace: async () => ({
    services: {
      gst: { gstr1: vi.fn(), purchaseRegister: vi.fn(), gstr3b: gstr3bMock },
      reports: {
        trialBalance: vi.fn(),
        incomeStatement: incomeStatementMock,
        balanceSheet: vi.fn(),
        arAging: vi.fn(),
        apAging: vi.fn(),
        stockReport: vi.fn(),
        reconciliationExceptions: vi.fn(),
        generalLedger: vi.fn(),
        partyStatement: vi.fn(),
        cashBankBook: vi.fn(),
      },
    },
  }),
}));

const { GET: getGst } = await import("./gst/route");
const { GET: getReport } = await import("./reports/[report]/route");
const { GET: getGstr1 } = await import("./gstr1/route");
const { GET: getGstr3b } = await import("./gstr3b/route");

describe("GST and report GET defaults at Kolkata midnight and FY rollover", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses FY25-26 bounds immediately before Kolkata midnight on 31 March", async () => {
    vi.setSystemTime(new Date("2026-03-31T18:29:59.999Z"));

    const gstRes = await getGst(new Request("http://localhost/api/v1/gst"));
    expect(gstRes.status).toBe(200);
    expect(gstr3bMock).toHaveBeenCalledWith("biz-1", "2025-04-01", "2026-03-31");
    expect((await gstRes.json()).meta).toEqual({ from: "2025-04-01", to: "2026-03-31" });

    const reportRes = await getReport(
      new Request("http://localhost/api/v1/reports/profit-loss"),
      { params: Promise.resolve({ report: "profit-loss" }) },
    );
    expect(reportRes.status).toBe(200);
    expect(incomeStatementMock).toHaveBeenCalledWith("biz-1", "2025-04-01", "2026-03-31");
    expect((await reportRes.json()).meta).toEqual({
      businessId: "biz-1",
      from: "2025-04-01",
      to: "2026-03-31",
    });
  });

  it("rolls over to FY26-27 bounds after Kolkata midnight while UTC is still 31 March", async () => {
    vi.setSystemTime(new Date("2026-03-31T19:00:00.000Z"));

    const gstRes = await getGst(new Request("http://localhost/api/v1/gst"));
    expect(gstRes.status).toBe(200);
    expect(gstr3bMock).toHaveBeenCalledWith("biz-1", "2026-04-01", "2026-04-01");
    expect((await gstRes.json()).meta).toEqual({ from: "2026-04-01", to: "2026-04-01" });

    const reportRes = await getReport(
      new Request("http://localhost/api/v1/reports/profit-loss"),
      { params: Promise.resolve({ report: "profit-loss" }) },
    );
    expect(reportRes.status).toBe(200);
    expect(incomeStatementMock).toHaveBeenCalledWith("biz-1", "2026-04-01", "2026-04-01");
    expect((await reportRes.json()).meta).toEqual({
      businessId: "biz-1",
      from: "2026-04-01",
      to: "2026-04-01",
    });
  });

  it("derives omitted from from an explicit historical to bound", async () => {
    vi.setSystemTime(new Date("2026-03-31T19:00:00.000Z"));

    const gstRes = await getGst(new Request("http://localhost/api/v1/gst?to=2026-03-31"));
    expect(gstRes.status).toBe(200);
    expect(gstr3bMock).toHaveBeenCalledWith("biz-1", "2025-04-01", "2026-03-31");

    const reportRes = await getReport(
      new Request("http://localhost/api/v1/reports/profit-loss?to=2026-03-31"),
      { params: Promise.resolve({ report: "profit-loss" }) },
    );
    expect(reportRes.status).toBe(200);
    expect(incomeStatementMock).toHaveBeenCalledWith("biz-1", "2025-04-01", "2026-03-31");
  });

  it.each([
    ["2026-03-31T18:29:59.999Z", "", "032026"],
    ["2026-03-31T18:30:00.000Z", "", "042026"],
    ["2026-03-31T18:30:00.000Z", "?period=2026-02", "022026"],
  ])("uses the business month at %s with query %s", async (time, query, expected) => {
    vi.setSystemTime(new Date(time));
    const gstr1 = await getGstr1(new NextRequest(`http://localhost/api/v1/gstr1${query}`));
    const gstr3b = await getGstr3b(new NextRequest(`http://localhost/api/v1/gstr3b${query}`));
    expect((await gstr1.json()).data.fp).toBe(expected);
    expect((await gstr3b.json()).data.ret_period).toBe(expected);
  });
});
