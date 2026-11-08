import { describe, expect, it } from "vitest";
import {
  buildExplanation,
  explainGst,
  explainLedgerBalance,
  explainLockedPeriod,
  explainOutstanding,
  explainTax,
} from "./explain";
import { buildProviderContext, buildRedactedContext } from "./context";

describe("explainLedgerBalance", () => {
  it("computes debit-minus-credit", () => {
    const e = explainLedgerBalance({ accountCode: "1010", accountName: "Cash", totalDebitPaise: 15000, totalCreditPaise: 4000, lineCount: 3 });
    expect(e.summary).toContain("₹110.00");
    expect(e.bullets.join(" ")).toContain("₹150.00");
    expect(e.footnote).toMatch(/read-only/i);
  });
  it("handles zero lines deterministically", () => {
    const e = explainLedgerBalance({ accountCode: "1010", totalDebitPaise: 0, totalCreditPaise: 0, lineCount: 0 });
    expect(e.summary).toContain("₹0.00");
  });
});

describe("explainOutstanding / tax / gst / lockedPeriod", () => {
  it("outstanding summarizes counts", () => {
    const e = explainOutstanding({ invoiceCount: 5, overdueCount: 2, totalOutstandingPaise: 50000, totalPaidPaise: 20000 });
    expect(e.summary).toContain("₹500.00");
    expect(e.summary).toContain("5 invoices");
    expect(e.summary).toContain("2 overdue");
  });
  it("tax splits CGST/SGST/IGST", () => {
    const e = explainTax({ period: "2026-01", taxablePaise: 100000, cgstPaise: 9000, sgstPaise: 9000, igstPaise: 0 });
    expect(e.summary).toContain("2026-01");
    expect(e.bullets.join(" ")).toContain("CGST");
  });
  it("gst reports readiness flags", () => {
    const e = explainGst({ period: "2026-01", invoiceCount: 4, billCount: 3, gstr1Ready: true, gstr3bReady: false });
    expect(e.summary).toContain("GSTR-1 export is ready");
    expect(e.summary).toContain("GSTR-3B is not ready yet");
  });
  it("lockedPeriod open vs locked", () => {
    expect(explainLockedPeriod({ period: "2026-01", locked: false }).title).toMatch(/open/i);
    const locked = explainLockedPeriod({ period: "2026-01", locked: true, reason: "audit" });
    expect(locked.title).toMatch(/locked/i);
    expect(locked.summary).toContain("audit");
  });
  it("dispatch builder delegates", () => {
    const e = buildExplanation("tax", { period: "2026-01", taxablePaise: 100, cgstPaise: 0, sgstPaise: 0, igstPaise: 18 });
    expect(e.title).toContain("2026-01");
  });
});

describe("buildRedactedContext", () => {
  it("keeps allowlisted fields, drops PII fields", () => {
    const ctx = buildRedactedContext({
      activeModule: "sales",
      selectedPeriod: "2026-01",
      permissions: ["sales.view", "totally-fake"],
      businessName: "Acme",
      gstin: "27ABCDE1234F1Z5",
      periodLocks: {
        "2026-01": { locked: true, lockedBy: "a@b.com", reason: "see 27ABCDE1234F1Z5" },
      },
    });
    expect(ctx.activeModule).toBe("sales");
    expect(ctx.selectedPeriod).toBe("2026-01");
    expect(ctx.permissions).toEqual(["sales.view"]); // fake dropped
    expect(JSON.stringify(ctx)).not.toContain("Acme");
    expect(JSON.stringify(ctx)).not.toContain("27ABCDE1234F1Z5");
    expect(ctx.periodLocks["2026-01"]?.lockedBy).toContain("[REDACTED_EMAIL]");
  });
  it("rejects invalid period/module", () => {
    const ctx = buildRedactedContext({ activeModule: "nope", selectedPeriod: "not-a-period" });
    expect(ctx.activeModule).toBeNull();
    expect(ctx.selectedPeriod).toBe("2026-01");
  });
  it("handles boolean lock shorthand", () => {
    const ctx = buildRedactedContext({ periodLocks: { "2026-01": true } });
    expect(ctx.periodLocks["2026-01"]?.locked).toBe(true);
  });
  it("buildProviderContext is minimal", () => {
    const pc = buildProviderContext({
      activeModule: "sales",
      selectedPeriod: "2026-01",
      permissions: ["sales.view"],
      periodLocks: { "2026-01": { locked: true, reason: "a@b.com" } },
    });
    expect(Object.keys(pc).sort()).toEqual(["activeModule", "locale", "locked", "permissionCount", "selectedPeriod"]);
    expect(JSON.stringify(pc)).not.toContain("a@b.com");
  });
});
