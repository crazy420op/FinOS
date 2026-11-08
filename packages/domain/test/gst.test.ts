import { describe, expect, it } from "vitest";
import { Decimal } from "../src/money/decimal.js";
import { BIZ, makeFinos, rs } from "./helpers.js";

describe("GST register row identity", () => {
  it("consolidates source lines by document and HSN without changing totals", () => {
    const finos = makeFinos();
    const fact = (hsn: string, taxable: string, tax: string) => ({
      businessId: BIZ,
      documentType: "INVOICE" as const,
      documentId: "invoice-multi-hsn",
      documentDate: "2026-11-05" as const,
      ruleId: "rule-18-inter",
      supplyType: "INTERSTATE" as const,
      placeOfSupplyState: "07",
      hsn,
      taxableValue: rs(taxable),
      taxLines: [
        {
          component: "IGST" as const,
          rate: Decimal.fromString("0.18"),
          amount: rs(tax),
        },
      ],
    });

    finos.store.insertTaxFact(fact("7208", "100.00", "18.00"));
    finos.store.insertTaxFact(fact("7208", "200.00", "36.00"));
    finos.store.insertTaxFact(fact("7217", "50.00", "9.00"));

    const register = finos.gst.gstr1(BIZ, "2026-11-01", "2026-11-30");

    expect(register.rows).toHaveLength(2);
    expect(register.rows.map((row) => row.hsn).sort()).toEqual(["7208", "7217"]);
    expect(register.rows.find((row) => row.hsn === "7208")?.taxableValue).toEqual(
      rs("300.00"),
    );
    expect(register.rows.find((row) => row.hsn === "7208")?.taxAmount).toEqual(
      rs("54.00"),
    );
    expect(register.taxableValue).toEqual(rs("350.00"));
    expect(register.taxAmount).toEqual(rs("63.00"));
  });
});
