import { describe, expect, it } from "vitest";
import { makeFinos, makeItem, qty, price, BIZ } from "./helpers.js";
import type { Finos } from "./helpers.js";

// Regression test for the workspace wiring bug: the app layer must pass the
// business's real GST state code (`finos.businesses.state_code`) into
// SalesService/PurchasingService as `sellerState`. When it is omitted the
// domain falls back to Maharashtra ("27"), so every non-Maharashtra tenant had
// its correctly derived invoices rejected with "Supply type ... conflicts with
// seller state 27". These tests pin the contract the app wiring relies on:
// supply-type validation follows the seller state the app passes.

const KARNATAKA = "29"; // the business's own registration state in these tests

function makeParty(finos: Finos, name: string, kind: "CUSTOMER" | "SUPPLIER", stateCode: string) {
  return finos.parties.create(
    {
      businessId: BIZ,
      name,
      gstin: `${stateCode}ABCDE1234F1Z5`,
      kind,
      addresses: [{ line1: "1 Main Street", city: "City", stateCode, pincode: "560001" }],
    },
    "2026-11-01",
  );
}

function invoiceInput(f: Finos, buyerPartyId: string, placeOfSupply: string, supplyType: "INTRASTATE" | "INTERSTATE") {
  const item = makeItem(f, `SKU-${placeOfSupply}-${supplyType}`, "Widget");
  return {
    businessId: BIZ,
    buyerPartyId,
    invoiceDate: "2026-11-05",
    placeOfSupply,
    supplyType,
    lines: [
      {
        id: `il-${placeOfSupply}-${supplyType}`,
        itemId: item.id,
        description: "Widget",
        hsn: "8479",
        quantity: qty("1"),
        unit: "NOS",
        unitPrice: price("10000"),
        discountRate: qty("0"),
      },
    ],
  };
}

describe("seller state wiring (business profile -> domain services)", () => {
  it("validates invoices against the business's real state, not the Maharashtra default", () => {
    const f = makeFinos({ sellerState: KARNATAKA });
    const localBuyer = makeParty(f, "Bengaluru Buyer", "CUSTOMER", KARNATAKA);
    const outOfStateBuyer = makeParty(f, "Mumbai Buyer", "CUSTOMER", "27");

    // Same state as the seller -> intrastate (CGST + SGST).
    const intrastate = f.sales.createDraft(invoiceInput(f, localBuyer.id, KARNATAKA, "INTRASTATE"));
    const intrastateComponents = intrastate.lines.flatMap((l) => l.taxLines.map((t) => t.component)).sort();
    expect(intrastateComponents).toEqual(["CGST", "SGST"]);

    // Different state from the seller -> interstate (IGST).
    const interstate = f.sales.createDraft(invoiceInput(f, outOfStateBuyer.id, "27", "INTERSTATE"));
    const interstateComponents = interstate.lines.flatMap((l) => l.taxLines.map((t) => t.component));
    expect(interstateComponents).toEqual(["IGST"]);

    // A supply type that contradicts the real seller state is still rejected.
    expect(() => f.sales.createDraft(invoiceInput(f, localBuyer.id, KARNATAKA, "INTERSTATE"))).toThrowError(
      new RegExp(`conflicts with seller state ${KARNATAKA} and place of supply ${KARNATAKA}`),
    );
    expect(() => f.sales.createDraft(invoiceInput(f, outOfStateBuyer.id, "27", "INTRASTATE"))).toThrowError(
      new RegExp(`conflicts with seller state ${KARNATAKA} and place of supply 27`),
    );
  });

  it("derives bill supply type from the business's real state", () => {
    const f = makeFinos({ sellerState: KARNATAKA });
    const localSupplier = makeParty(f, "Bengaluru Supplier", "SUPPLIER", KARNATAKA);
    const outOfStateSupplier = makeParty(f, "Mumbai Supplier", "SUPPLIER", "27");

    const localBill = f.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: localSupplier.id,
      supplierRef: `SUP-${KARNATAKA}-1`,
      billDate: "2026-11-02",
      lines: [
        { id: `bl-${KARNATAKA}`, itemId: makeItem(f, `SKU-BILL-${KARNATAKA}`, "Widget").id, description: "Widget", hsn: "8479", quantity: qty("1"), unitPrice: price("700") },
      ],
    });
    expect(localBill.lines.flatMap((l) => l.taxLines.map((t) => t.component)).sort()).toEqual(["CGST", "SGST"]);

    const interstateBill = f.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: outOfStateSupplier.id,
      supplierRef: "SUP-27-1",
      billDate: "2026-11-02",
      lines: [
        { id: "bl-27", itemId: makeItem(f, "SKU-BILL-27", "Widget").id, description: "Widget", hsn: "8479", quantity: qty("1"), unitPrice: price("700") },
      ],
    });
    expect(interstateBill.lines.flatMap((l) => l.taxLines.map((t) => t.component))).toEqual(["IGST"]);

    // An explicit supply type contradicting the real seller state is rejected.
    expect(() =>
      f.purchasing.postBill({
        businessId: BIZ,
        supplierPartyId: localSupplier.id,
        supplyType: "INTERSTATE",
        supplierRef: `SUP-${KARNATAKA}-2`,
        billDate: "2026-11-03",
        lines: [
          { id: `bl-${KARNATAKA}-2`, itemId: makeItem(f, `SKU-BILL-${KARNATAKA}-2`, "Widget").id, description: "Widget", hsn: "8479", quantity: qty("1"), unitPrice: price("700") },
        ],
      }),
    ).toThrowError(new RegExp(`conflicts with seller state ${KARNATAKA}`));
  });

  it("keeps Maharashtra as the default so unwired callers must opt in to their real state", () => {
    // Without sellerState the domain assumes "27" — this is the exact failure
    // the app had: a Karnataka business's correctly derived intrastate invoice
    // bounced against the default. If this test starts failing, the default
    // changed and every caller passing the real state must be re-checked.
    const f = makeFinos();
    const buyer = makeParty(f, "Bengaluru Buyer", "CUSTOMER", KARNATAKA);
    expect(() => f.sales.createDraft(invoiceInput(f, buyer.id, KARNATAKA, "INTRASTATE"))).toThrowError(
      /conflicts with seller state 27 and place of supply 29/,
    );
  });
});
