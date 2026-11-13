import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as invoice, OPTIONS as invoiceOptions } from "./invoices/route";
import { POST as bill, OPTIONS as billOptions } from "./bills/route";
import { POST as receipt, OPTIONS as receiptOptions } from "./receipts/route";
import { POST as billPayments, OPTIONS as paymentOptions } from "./bill-payments/route";

const domainMutation = vi.hoisted(() => vi.fn());
vi.mock("./_lib", async importOriginal => ({ ...await importOriginal<typeof import("./_lib")>(), requireApiOrSession: async () => ({ businessId: "test", business: {} }) }));
vi.mock("@/lib/server/workspace", () => ({
  loadWorkspace: vi.fn(),
  runCommand: async (_business: string, _version: unknown, execute: (workspace: unknown) => unknown) => ({
    result: execute({ services: { purchasing: { postBill: domainMutation, recordBillPayment: domainMutation }, payments: { recordReceipt: domainMutation } } }),
    version: BigInt(1),
  }),
}));

beforeEach(() => domainMutation.mockReset());
const line = { description: "Test", hsn: "8479", quantity: "1", unit: "NOS", unitPrice: "100.00" };
const sale = { partyId: "party", invoiceDate: "2026-11-01", placeOfSupply: "27", supplyType: "INTRASTATE", lines: [line] };
const purchase = { supplierPartyId: "party", billDate: "2026-11-01", lines: [line] };
const incoming = { amount: "10.00", method: "CASH", businessDate: "2026-11-01" };
const outgoing = { items: [{ billId: "bill", amount: "10.00" }], method: "CASH", businessDate: "2026-11-01" };

describe("financial route input errors", () => {
  it.each([
    { name: "invoice", options: invoiceOptions }, { name: "bill", options: billOptions },
    { name: "receipt", options: receiptOptions }, { name: "bill payments", options: paymentOptions },
  ])("exposes the existing CORS policy for $name preflight without running a mutation", async ({ options }) => {
    const response = options();
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Headers")).toContain("x-workspace-version");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
    expect(domainMutation).not.toHaveBeenCalled();
  });

  it.each([
    { name: "invoice", route: invoice, body: { ...sale, invoiceDate: "2026-99-99" } },
    { name: "bill", route: bill, body: { ...purchase, billDate: "2026-99-99" } },
    { name: "receipt", route: receipt, body: { ...incoming, businessDate: "2026-99-99" } },
    { name: "bill payments", route: billPayments, body: { ...outgoing, businessDate: "2026-99-99" } },
    { name: "invoice due date", route: invoice, body: { ...sale, dueDate: "2026-02-30" } },
    { name: "null invoice line", route: invoice, body: { ...sale, lines: [null] } },
    { name: "null bill line", route: bill, body: { ...purchase, lines: [null] } },
  ])("rejects $name before calling a domain mutation", async ({ route, body }) => {
    const response = await route(new Request("http://localhost/api/v1/test", { method: "POST", body: JSON.stringify(body) }));
    expect(response.status).toBe(400);
    expect(domainMutation).not.toHaveBeenCalled();
  });
});
