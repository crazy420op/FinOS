import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gstr3bMock = vi.hoisted(() => vi.fn(() => ({ rows: [] })));
const incomeStatementMock = vi.hoisted(() => vi.fn(() => ({ netProfit: "0" })));

vi.mock("./_lib", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./_lib")>()),
  requireApiOrSession: async () => ({ businessId: "biz-1", business: {} }),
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
});
