import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as invoice, OPTIONS as invoiceOptions } from "./invoices/route";
import { POST as invoicePost } from "./invoices/[id]/post/route";
import { POST as creditNote } from "./invoices/[id]/credit-notes/route";
import { POST as preview } from "./invoices/preview/route";
import { POST as bill, OPTIONS as billOptions } from "./bills/route";
import { POST as billPayment } from "./bills/[id]/payments/route";
import { POST as billReturn } from "./bills/[id]/returns/route";
import { POST as receipt, OPTIONS as receiptOptions } from "./receipts/route";
import { POST as billPayments, OPTIONS as paymentOptions } from "./bill-payments/route";
import { POST as journal } from "./journals/route";
import { POST as allocation } from "./allocations/route";
import { POST as item } from "./items/route";
import { POST as party } from "./parties/route";
import { POST as supplierAdjustment } from "./supplier-adjustments/route";
import { POST as gstSnapshot } from "./gst/snapshots/route";
import { POST as gstReview } from "./gst/snapshots/[id]/review/route";
import { POST as openingBalances } from "./imports/opening-balances/route";
import { POST as bankAccount } from "./bank/accounts/route";
import { POST as bankStatement } from "./bank/statements/route";
import { POST as bankMatch } from "./bank/match/route";
import { POST as bankExclude } from "./bank/rows/[id]/exclude/route";
import { POST as bankUnmatch } from "./bank/rows/[id]/unmatch/route";

const mocks = vi.hoisted(() => ({ loadWorkspace: vi.fn(), runCommand: vi.fn() }));
vi.mock("./_lib", async importOriginal => ({
  ...await importOriginal<typeof import("./_lib")>(),
  requireApiOrSession: async () => ({ businessId: "test", business: {}, auth: { userId: "user-1" } }),
}));
vi.mock("@/lib/server/workspace", () => ({ loadWorkspace: mocks.loadWorkspace, runCommand: mocks.runCommand }));

const line = { description: "Test", hsn: "8479", quantity: "1", unit: "NOS", unitPrice: "100.00" };
const sale = { partyId: "party", invoiceDate: "2026-11-01", placeOfSupply: "27", supplyType: "INTRASTATE", lines: [line] };
const purchase = { supplierPartyId: "party", billDate: "2026-11-01", lines: [line] };
const incoming = { amount: "10.00", method: "CASH", businessDate: "2026-11-01" };
const outgoing = { items: [{ billId: "bill", amount: "10.00" }], method: "CASH", businessDate: "2026-11-01" };
const ctx = { params: Promise.resolve({ id: "row-1" }) };
type Route = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
const version = { "x-workspace-version": "1" };

const call = (route: Route, body: unknown, headers: Record<string, string> = {}) =>
  route(new Request("http://localhost/api/v1/test", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  }), ctx);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.runCommand.mockRejectedValue(new Error("a rejected request must not run a domain command"));
});

describe("financial route input errors", () => {
  it.each([
    { name: "invoice", options: invoiceOptions }, { name: "bill", options: billOptions },
    { name: "receipt", options: receiptOptions }, { name: "bill payments", options: paymentOptions },
  ])("exposes the existing CORS policy for $name preflight without running a mutation", async ({ options }) => {
    const response = options();
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Headers")).toContain("x-workspace-version");
    expect(response.headers.get("Access-Control-Allow-Headers")).toContain("idempotency-key");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
    expect(mocks.runCommand).not.toHaveBeenCalled();
  });

  it.each([
    { name: "invoice", route: invoice, body: { ...sale, invoiceDate: "2026-99-99" } },
    { name: "invoice due date", route: invoice, body: { ...sale, dueDate: "2026-02-30" } },
    { name: "bill", route: bill, body: { ...purchase, billDate: "2026-99-99" } },
    { name: "bill due date", route: bill, body: { ...purchase, dueDate: "2027-02-29" } },
    { name: "receipt", route: receipt, body: { ...incoming, businessDate: "2026-99-99" } },
    { name: "bill payments", route: billPayments, body: { ...outgoing, businessDate: "2026-99-99" } },
    { name: "bill payment", route: billPayment, body: { ...incoming, businessDate: "2026-02-30" } },
    { name: "bill return", route: billReturn, body: { businessDate: "2026-13-01", reason: "test", lines: [{ billLineId: "line", quantity: "1" }] } },
    { name: "credit note", route: creditNote, body: { businessDate: "not-a-date", reason: "test", lines: [{ invoiceLineId: "line", quantity: "1" }] } },
    { name: "journal", route: journal, body: { effectiveDate: "2026-04-31", description: "Test", reason: "Test", lines: [{ account: "a", debit: "1.00" }, { account: "b", credit: "1.00" }] } },
    { name: "allocation", route: allocation, body: { receiptId: "receipt", businessDate: "2026-02-30", items: [{ amount: "1.00", targetType: "INVOICE", targetId: "invoice" }] } },
    { name: "party", route: party, body: { name: "Test", kind: "CUSTOMER", address: "Line", city: "Pune", stateCode: "27", pincode: "411001", businessDate: "2026-02-30" } },
    { name: "supplier adjustment", route: supplierAdjustment, body: { kind: "DEBIT_NOTE", supplierPartyId: "party", amount: "1.00", reason: "Test", businessDate: "2026-02-30" } },
    { name: "GST snapshot", route: gstSnapshot, body: { kind: "GSTR1", from: "2026-02-30", to: "2026-03-31" } },
    { name: "opening balances", route: openingBalances, body: { cutoffDate: "2026-02-30", trialBalance: [{ account: "a", debit: "1.00" }] } },
    { name: "opening due date", route: openingBalances, body: { cutoffDate: "2026-04-01", trialBalance: [], openReceivables: [{ partyId: "p", reference: "r", amount: "1.00", dueDate: "2026-02-30" }] } },
    { name: "bank statement date", route: bankStatement, body: { bankAccountId: "account", rows: [{ valueDate: "2026-02-30", reference: "R", amount: "1.00" }] } },
    { name: "null invoice line", route: invoice, body: { ...sale, lines: [null] } },
    { name: "null bill line", route: bill, body: { ...purchase, lines: [null] } },
  ] as Array<{ name: string; route: Route; body: Record<string, unknown> }>)("rejects $name before calling a domain mutation", async ({ route, body }) => {
    const response = await call(route, body, version);
    expect(response.status).toBe(400);
    expect(mocks.runCommand).not.toHaveBeenCalled();
  });

  it.each([
    { name: "invoice", route: invoice, body: sale },
    { name: "invoice post", route: invoicePost, body: {} },
    { name: "credit note", route: creditNote, body: { businessDate: "2026-11-01", reason: "Test", lines: [{ invoiceLineId: "line", quantity: "1" }] } },
    { name: "bill", route: bill, body: purchase },
    { name: "bill payment", route: billPayment, body: incoming },
    { name: "bill return", route: billReturn, body: { businessDate: "2026-11-01", reason: "Test", lines: [{ billLineId: "line", quantity: "1" }] } },
    { name: "receipt", route: receipt, body: incoming },
    { name: "bill payments", route: billPayments, body: outgoing },
    { name: "journal", route: journal, body: { effectiveDate: "2026-11-01", description: "Test", reason: "Test", lines: [{ account: "a", debit: "1.00" }, { account: "b", credit: "1.00" }] } },
    { name: "allocation", route: allocation, body: { receiptId: "receipt", businessDate: "2026-11-01", items: [{ amount: "1.00", targetType: "INVOICE", targetId: "invoice" }] } },
    { name: "item", route: item, body: { sku: "SKU", name: "Item", hsn: "8479", baseUnit: "NOS", taxCategoryId: "tax" } },
    { name: "party", route: party, body: { name: "Test", kind: "CUSTOMER", address: "Line", city: "Pune", stateCode: "27", pincode: "411001", businessDate: "2026-11-01" } },
    { name: "supplier adjustment", route: supplierAdjustment, body: { kind: "DEBIT_NOTE", supplierPartyId: "party", amount: "1.00", reason: "Test", businessDate: "2026-11-01" } },
    { name: "GST snapshot", route: gstSnapshot, body: { kind: "GSTR1", from: "2026-11-01", to: "2026-11-30" } },
    { name: "GST snapshot review", route: gstReview, body: {} },
    { name: "opening balances", route: openingBalances, body: { cutoffDate: "2026-11-01", trialBalance: [] } },
    { name: "bank account", route: bankAccount, body: { name: "Bank", ledgerAccountCode: "bank", accountNumberMasked: "****1234", ifsc: "HDFC0000001" } },
    { name: "bank statement", route: bankStatement, body: { bankAccountId: "account", rows: [{ valueDate: "2026-11-01", reference: "R", amount: "1.00" }] } },
    { name: "bank match", route: bankMatch, body: { rowId: "row", targetType: "RECEIPT", targetId: "receipt" } },
    { name: "bank exclude", route: bankExclude, body: { reason: "Test" } },
    { name: "bank unmatch", route: bankUnmatch, body: { reason: "Test" } },
  ] as Array<{ name: string; route: Route; body: Record<string, unknown> }>)("requires the workspace version for $name (HTTP 428)", async ({ route, body }) => {
    const response = await call(route, body);
    expect(response.status).toBe(428);
    expect((await response.json()).error.code).toBe("PRECONDITION_REQUIRED");
    expect(mocks.runCommand).not.toHaveBeenCalled();
  });

  it("keeps invoice preview read-only without version or idempotency headers", async () => {
    mocks.loadWorkspace.mockResolvedValue({
      services: {
        sales: {
          computeLine: () => ({
            id: "preview-1", description: "Test",
            taxableValue: { paise: BigInt(10000) }, taxAmount: { paise: BigInt(1800) }, lineTotal: { paise: BigInt(11800) },
            taxLines: [{ component: "CGST", amount: { paise: BigInt(900) }, rate: "9" }],
          }),
        },
      },
    });
    const response = await call(preview, sale);
    expect(response.status).toBe(200);
    expect((await response.json()).data.lines).toEqual([
      { id: "preview-1", description: "Test", taxablePaise: "10000", taxPaise: "1800", totalPaise: "11800", taxLines: [{ component: "CGST", amountPaise: "900", rate: "9" }] },
    ]);
    expect(mocks.runCommand).not.toHaveBeenCalled();
  });
});
