import { randomUUID } from "node:crypto";
import { Decimal, MemoryStore, Money } from "@finos/domain";
import { buildUiSnapshot } from "./uiSnapshot";
import type { Workspace } from "./workspace";

// Exercise the actual domain -> UI mapper, including qty/rate and paise.
export function irnFixture() {
  const businessId = randomUUID(), invoiceId = randomUUID(), partyId = randomUUID(), itemId = randomUUID();
  const store = new MemoryStore();
  const profile = { id: businessId, name: "Fixture Seller", legalName: "Fixture Seller Ltd", gstin: "27AAPFU0939F1ZV", address: "7 Industrial Road", city: "Pune", stateCode: "27", placeOfSupply: "27" };
  store.insertParty({ id: partyId, businessId, name: "Fixture Buyer", gstin: "27AAPFU0939F1ZV", kind: "CUSTOMER", addresses: [{ line1: "8 Market Road", city: "Pune", stateCode: "27", pincode: "411001" }], creditDays: 0, active: true, version: 1, createdAt: "2026-11-13", updatedAt: "2026-11-13" });
  store.insertItem({ id: itemId, businessId, sku: "FIX", name: "Catalogue widget", hsn: "7208", baseUnit: "NOS", taxCategoryId: randomUUID(), reorderLevel: 0, active: true, version: 1 });
  store.insertInvoice({ id: invoiceId, businessId, seriesId: randomUUID(), number: "INV-1", status: "POSTED", version: 1, buyerPartyId: partyId, placeOfSupply: "27", supplyType: "INTRASTATE", invoiceDate: "2026-11-13", lines: [{ id: randomUUID(), itemId, description: "Widget line", hsn: "7208", quantity: Decimal.fromString("2"), unit: "NOS", unitPrice: Decimal.fromString("500"), discountRate: Decimal.zero(), taxableValue: Money.fromRupees("1000"), taxLines: [{ component: "CGST", rate: Decimal.fromString("0.09"), amount: Money.fromRupees("90") }, { component: "SGST", rate: Decimal.fromString("0.09"), amount: Money.fromRupees("90") }], taxAmount: Money.fromRupees("180"), lineTotal: Money.fromRupees("1180") }], totals: { taxable: Money.fromRupees("1000"), tax: Money.fromRupees("180"), total: Money.fromRupees("1180") }, journalIds: [], createdAt: "2026-11-13T00:00:00Z" });
  const workspace = { businessId, version: BigInt(1), store } as Workspace;
  const state = buildUiSnapshot(workspace, profile);
  return { businessId, invoiceId, partyId, profile, workspace, state, inv: state.invoices[0], party: state.parties[0], business: state.business, items: state.items, context: { businessId, invoiceId, idempotencyKey: randomUUID(), expectedVersion: BigInt(1), body: { invoiceId } } };
}
