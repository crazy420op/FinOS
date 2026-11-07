import { describe, expect, it } from "vitest";
import { verifyHmacSha256, normalizeWebhookEvent } from "../src/webhook.js";
import { createHmac } from "node:crypto";
import { parseSettlementCsv } from "../src/settlementCsv.js";
import { parseBankStatementCsv } from "../src/bankStatementCsv.js";
import { parseNumberCell } from "../src/csv.js";
import { parseTallyXml } from "../src/tallyXml.js";

describe("webhook signature verification", () => {
  it("accepts a valid signature and rejects a tampered body", () => {
    const secret = "whsec_test";
    const body = '{"event":"payment.captured"}';
    const sig = createHmac("sha256", secret).update(body).digest("hex");
    expect(verifyHmacSha256(body, sig, secret)).toBe(true);
    expect(verifyHmacSha256(body + "x", sig, secret)).toBe(false);
  });

  it("rejects a signature of the wrong length", () => {
    const secret = "whsec_test";
    const body = '{"event":"payment.captured"}';
    const sig = createHmac("sha256", secret).update(body).digest("hex");
    expect(verifyHmacSha256(body, sig.slice(2), secret)).toBe(false);
  });
});

describe("webhook event normalization", () => {
  it("normalizes a genuine Razorpay body using the caller-supplied event id", () => {
    // Razorpay signs/ids the event via the X-Razorpay-Event-Id header; the
    // body itself carries only the event type and payload.
    const body = {
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_1", amount: 118000 } } },
    };
    const event = normalizeWebhookEvent(body, "acct_1", "evt_HEADER123");
    expect(event.eventId).toBe("evt_HEADER123");
    expect(event.eventType).toBe("payment.captured");
    expect(event.payload).toEqual(body);
    expect(event.providerAccountId).toBe("acct_1");
  });

  it("still requires an event id when the body and caller both have none", () => {
    expect(() => normalizeWebhookEvent({ event: "payment.captured" }, "acct_1")).toThrow(
      /event id/i,
    );
  });

  it("uses a body-supplied id in preference to the fallback", () => {
    const event = normalizeWebhookEvent({ id: "evt_body" }, "acct_1", "evt_header");
    expect(event.eventId).toBe("evt_body");
  });

  it("accepts a nested event object without stringifying it", () => {
    const event = normalizeWebhookEvent(
      { event: { id: "evt_n1", type: "invoice.paid" } },
      "acct_1",
    );
    expect(event.eventId).toBe("evt_n1");
    expect(event.eventType).toBe("invoice.paid");
  });

  it("never renders an object-valued event field as [object Object]", () => {
    const event = normalizeWebhookEvent({ event: { type: "weird" }, id: "evt_x" }, "acct_1");
    expect(event.eventType).not.toBe("[object Object]");
    expect(event.eventType).toBe("weird");
  });

  it("falls back to unknown only when no usable event type exists", () => {
    expect(normalizeWebhookEvent({ id: "evt_x" }, "acct_1").eventType).toBe("unknown");
    expect(normalizeWebhookEvent({ event: { other: 1 }, id: "evt_x" }, "acct_1").eventType).toBe(
      "unknown",
    );
    // An object typed at `event` must not become "[object Object]".
    expect(normalizeWebhookEvent({ event: { other: 1 }, id: "evt_x" }, "acct_1").eventType).not.toBe(
      "[object Object]",
    );
  });
});

describe("settlement CSV parser", () => {
  it("parses gross/fee/tax/net columns", () => {
    const csv = "UTR,Amount,Fees,GST,Net Amount\nUT123,11800.00,20.00,3.60,11776.40\n";
    const result = parseSettlementCsv(csv);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      utr: "UT123",
      amountPaise: 1180000n,
      feePaise: 2000n,
      feeTaxPaise: 360n,
      netPaise: 1177640n,
    });
  });

  it("does not import a Service Fee Percentage rate as a tax amount (P0-1)", () => {
    // 18 is a percentage rate; importing it as feeTaxPaise 1800n corrupts money.
    const csv = "UTR,Amount,Service Fee Percentage,Net Amount\nUT1,1000.00,18,820.00\n";
    const result = parseSettlementCsv(csv);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ utr: "UT1", amountPaise: 100000n, feeTaxPaise: 0n });
  });

  it("maps a Service Tax header to feeTax (P0-1)", () => {
    const csv = "UTR,Amount,Service Tax,Net Amount\nUT1,1000.00,36.00,964.00\n";
    const result = parseSettlementCsv(csv);
    expect(result.errors).toEqual([]);
    expect(result.rows[0]!.feeTaxPaise).toBe(3600n);
  });

  it("maps a Service Tax Amount header to feeTax (P0-1)", () => {
    const csv = "UTR,Amount,Service Tax Amount,Net Amount\nUT1,1000.00,36.00,964.00\n";
    const result = parseSettlementCsv(csv);
    expect(result.rows[0]!.feeTaxPaise).toBe(3600n);
  });

  it("maps a Payment Id column to paymentId, never into the UTR key space", () => {
    // UTRs (bank transfer references) and provider payment ids are distinct key
    // spaces; feeding payment ids into `utr` lets them collide in dedup.
    const paymentOnly = parseSettlementCsv("Payment Id,Amount\npay_ABC123,1000.00\n");
    expect(paymentOnly.errors).toEqual([]);
    expect(paymentOnly.rows).toHaveLength(1);
    expect(paymentOnly.rows[0]).toMatchObject({ paymentId: "pay_ABC123", amountPaise: 100000n, netPaise: 100000n });
    expect(paymentOnly.rows[0]!.utr).toBeUndefined();

    const utrOnly = parseSettlementCsv("UTR,Amount\nUT123,1000.00\n");
    expect(utrOnly.errors).toEqual([]);
    expect(utrOnly.rows[0]).toMatchObject({ utr: "UT123", amountPaise: 100000n });
    expect(utrOnly.rows[0]!.paymentId).toBeUndefined();

    const both = parseSettlementCsv("UTR,Payment Id,Amount\nUT9,pay_X,1000.00\n");
    expect(both.rows[0]).toMatchObject({ utr: "UT9", paymentId: "pay_X" });
  });

  it("reports unparseable amounts and fees instead of zero-filling or dropping them", () => {
    const csv = "UTR,Amount,Fees,Net Amount\nUT1,Rs. 1200,abc,\n";
    const result = parseSettlementCsv(csv);
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toMatch(/row 2/);
    expect(result.errors[0]).toMatch(/Rs\. 1200/);
    expect(result.errors[1]).toMatch(/row 2/);
    expect(result.errors[1]).toMatch(/abc/);
  });

  it("keeps valid rows alongside reported ones", () => {
    const csv = "UTR,Amount,Fees,Net Amount\nUT1,1000.00,20.00,980.00\nUT2,1.2.3,0,0\n";
    const result = parseSettlementCsv(csv);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.utr).toBe("UT1");
    expect(result.errors).toEqual(["row 3: Amount value \"1.2.3\" is not a valid amount"]);
  });

  it("reports a missing Amount or UTR per row", () => {
    const csv = "UTR,Amount\n,100.00\nUT2,\n";
    const result = parseSettlementCsv(csv);
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toEqual(["row 2: missing UTR or Payment Id", "row 3: missing Amount"]);
  });

  it("reports a headerless CSV instead of returning nothing silently", () => {
    const result = parseSettlementCsv("UT1,1000.00,20.00\n");
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/row 1/);
    expect(result.errors[0]).toMatch(/header/i);
  });

  it("keeps parsing Indian formats: rupee sign, grouping, quotes and BOM", () => {
    const csv = "\uFEFFUTR,Amount\nUT1,\"₹1,18,000.00\"\nUT2,\"1 180,00 nope\"\n";
    const result = parseSettlementCsv(csv);
    // The second row is corrupt text and must be reported, not zero-filled.
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.amountPaise).toBe(11800000n);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/row 3/);
  });
});

describe("parseNumberCell", () => {
  it("parses parenthesized negatives as negatives", () => {
    expect(parseNumberCell("(1,234.50)")).toBe(-123450n);
    expect(parseNumberCell("₹(500)")).toBe(-50000n);
  });

  it("rounds half-up on the third decimal instead of truncating (P1-4)", () => {
    expect(parseNumberCell("1.005")).toBe(101n);
    expect(parseNumberCell("1.004")).toBe(100n);
    expect(parseNumberCell("1.999")).toBe(200n);
    expect(parseNumberCell("-1.005")).toBe(-101n);
    expect(parseNumberCell("2")).toBe(200n);
    expect(parseNumberCell("0.005")).toBe(1n);
  });

  it("parses rupee signs, grouping and NBSP grouping", () => {
    expect(parseNumberCell("₹1,18,000.00")).toBe(11800000n);
    expect(parseNumberCell("1 000.50")).toBe(100050n); // NBSP grouping
    expect(parseNumberCell("11800")).toBe(1180000n);
  });

  it("returns undefined for non-numeric text", () => {
    expect(parseNumberCell("1000.00 Dr")).toBeUndefined();
    expect(parseNumberCell("Rs. 1200")).toBeUndefined();
    expect(parseNumberCell("")).toBeUndefined();
  });
});

describe("bank statement CSV parser", () => {
  it("separates withdrawals and deposits", () => {
    const csv = "Date,Reference,Withdrawal,Deposit,Balance\n2026-11-01,UPI/CUST,0.00,11800.00,11800.00\n";
    const result = parseBankStatementCsv(csv);
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({ date: "2026-11-01", withdrawalPaise: 0n, depositPaise: 1180000n });
  });

  it("reports '1000.00 Dr' style cells instead of creating a phantom 0n row (P0-2)", () => {
    const csv =
      "Date,Reference,Withdrawal,Deposit,Balance\n2026-11-01,UPI/CUST,1000.00 Dr,,\n";
    const result = parseBankStatementCsv(csv);
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/row 2/);
    expect(result.errors[0]).toMatch(/1000\.00 Dr/);
  });

  it("reports rows with no movement amount rather than emitting zero rows", () => {
    const csv = "Date,Reference,Withdrawal,Deposit\n2026-11-01,OPENING,,\n";
    const result = parseBankStatementCsv(csv);
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0]).toMatch(/row 2/);
    expect(result.errors[0]).toMatch(/Withdrawal/);
    expect(result.errors[0]).toMatch(/Deposit/);
  });

  it("reports a headerless CSV", () => {
    const result = parseBankStatementCsv("2026-11-01,UPI/CUST,1000.00,,\n");
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/row 1/);
    expect(result.errors[0]).toMatch(/header/i);
  });

  it("still parses valid rows next to reported ones", () => {
    const csv =
      "Date,Reference,Withdrawal,Deposit,Balance\n" +
      "2026-11-01,GOOD,,500.00,\n" +
      "2026-11-02,BAD,Rs. 1200,,\n";
    const result = parseBankStatementCsv(csv);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.depositPaise).toBe(50000n);
    expect(result.errors).toEqual(['row 3: Withdrawal value "Rs. 1200" is not a valid amount']);
  });
});

describe("Tally XML importer", () => {
  it("extracts ledgers and stock items, and rejects XXE", () => {
    const xml = `<ENVELOPE><BODY><IMPORTDATA><TALLYMESSAGE>
      <LEDGER NAME="Acme"><NAME>Acme</NAME><GSTIN>27ABCDE1234F1Z5</GSTIN><OPENINGBALANCE>5000.00</OPENINGBALANCE></LEDGER>
      <STOCKITEM NAME="Widget"><NAME>Widget</NAME><BASEUNITS>NOS</BASEUNITS><GSTDETAILS><HSNCODE>8479</HSNCODE></GSTDETAILS></STOCKITEM>
    </TALLYMESSAGE></IMPORTDATA></BODY></ENVELOPE>`;
    const result = parseTallyXml(xml);
    expect(result.ledgers).toHaveLength(1);
    expect(result.ledgers[0]).toMatchObject({ name: "Acme", gstin: "27ABCDE1234F1Z5" });
    expect(result.stockItems[0]).toMatchObject({ name: "Widget", hsn: "8479" });

    expect(() => parseTallyXml('<!DOCTYPE foo [<!ENTITY x SYSTEM "file:///etc/passwd">]>')).toThrow(/external entities/i);
  });

  it("does not duplicate OPENINGBALANCE into openingValue (P1-5)", () => {
    const xml = `<ENVELOPE><BODY><IMPORTDATA><TALLYMESSAGE>
      <STOCKITEM NAME="Widget"><NAME>Widget</NAME><OPENINGBALANCE>10 Nos</OPENINGBALANCE></STOCKITEM>
    </TALLYMESSAGE></IMPORTDATA></BODY></ENVELOPE>`;
    const result = parseTallyXml(xml);
    expect(result.stockItems[0]!.openingQuantity).toBe("10 Nos");
    expect(result.stockItems[0]!.openingValue).toBeUndefined();
  });

  it("reads openingValue from an explicit OPENINGVALUE tag", () => {
    const xml = `<ENVELOPE><BODY><IMPORTDATA><TALLYMESSAGE>
      <STOCKITEM NAME="Widget"><NAME>Widget</NAME><OPENINGBALANCE>10 Nos</OPENINGBALANCE><OPENINGVALUE>2500.00</OPENINGVALUE></STOCKITEM>
    </TALLYMESSAGE></IMPORTDATA></BODY></ENVELOPE>`;
    const result = parseTallyXml(xml);
    expect(result.stockItems[0]).toMatchObject({
      openingQuantity: "10 Nos",
      openingValue: "2500.00",
    });
  });

  it("trims names and skips ledgers with empty names (P2)", () => {
    const xml = `<ENVELOPE><BODY><IMPORTDATA><TALLYMESSAGE>
      <LEDGER NAME="A"><NAME>  Acme Ltd  </NAME></LEDGER>
      <LEDGER NAME="B"><NAME></NAME></LEDGER>
      <LEDGER NAME="C"><NAME>   </NAME></LEDGER>
    </TALLYMESSAGE></IMPORTDATA></BODY></ENVELOPE>`;
    const result = parseTallyXml(xml);
    expect(result.ledgers).toHaveLength(1);
    expect(result.ledgers[0]!.name).toBe("Acme Ltd");
  });
});
