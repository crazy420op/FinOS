// Tally XML export — generates Tally Prime import XML.
// Spec: Tally's "Import Data" accepts an XML envelope of <TALLYMESSAGE>
// elements containing <VOUCHER> and <LEDGER> objects.
//
// References:
//   - Tally Developer Network: TDL & XML import format
//   - Common Tally voucher sub-types: "Sales", "Purchase", "Receipt", "Payment", "Journal"
//
// All money in Tally is rupees (not paise), so we divide by 100 at export time.

import type {
  Account,
  Bill,
  Business,
  Invoice,
  Journal,
  Party,
  Receipt,
  Payment,
} from "./types";

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function tallyDate(iso: string): string {
  // Tally expects YYYYMMDD
  return iso.replace(/-/g, "");
}

function rupees(paise: number): string {
  return (Math.abs(paise) / 100).toFixed(2);
}

interface TallyParty {
  party: Party;
  ledgerName: string;
}

function partyLedgerName(p: Party, asSupplier = false): string {
  // A party can be both customer and supplier. Tally ledger names are unique,
  // so a "both" party needs two distinct ledgers — the creditor ledger gets a
  // suffix and purchase/payment vouchers reference it.
  return asSupplier && p.type === "both" ? `${p.name} — Creditors` : p.name;
}

// Build Tally master <LEDGER> entries for parties + chart of accounts.
export function buildTallyMastersXML(
  parties: Party[],
  accounts: Account[],
  business: Business,
): string {
  const lines: string[] = [];
  lines.push(`<ENVELOPE>`);
  lines.push(`  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>`);
  lines.push(`  <BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>All Masters</REPORTNAME></REQUESTDESC><REQUESTDATA>`);

  // Business as primary ledger (Sundry Debtors/Creditors get grouped separately).
  for (const p of parties) {
    const isCustomer = p.type === "customer" || p.type === "both";
    const isSupplier = p.type === "supplier" || p.type === "both";
    if (isCustomer) {
      lines.push(pushPartyLedger(p, "Sundry Debtors"));
    }
    if (isSupplier) {
      lines.push(pushPartyLedger(p, "Sundry Creditors", true));
    }
  }

  // Chart of accounts — skip control accounts already implied by parties:
  // 1300 = Trade Receivables control (party ledgers sit under Sundry Debtors),
  // 2000 = Trade Payables control (party ledgers sit under Sundry Creditors).
  for (const a of accounts) {
    if (a.isControl && (a.code === "1300" || a.code === "2000")) continue;
    lines.push(`
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <LEDGER NAME="${xmlEscape(a.name)}" RESERVEDNAME="">
          <NAME>${xmlEscape(a.name)}</NAME>
          <PARENT>${xmlEscape(parentGroupFor(a))}</PARENT>
          <OPENINGBALANCE>${a.openingBalance >= 0 ? "" : "-"}${rupees(a.openingBalance)}</OPENINGBALANCE>
          <ISPOSTPONED>No</ISPOSTPONED>
        </LEDGER>
      </TALLYMESSAGE>`);
  }

  lines.push(`</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`);
  return lines.join("\n");
}

function pushPartyLedger(p: Party, group: string, asSupplier = false): string {
  const opening = asSupplier ? p.openingPayable : p.openingReceivable;
  const ledgerName = partyLedgerName(p, asSupplier);
  return `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <LEDGER NAME="${xmlEscape(ledgerName)}" RESERVEDNAME="">
        <NAME>${xmlEscape(ledgerName)}</NAME>
        <PARENT>${group}</PARENT>
        <OPENINGBALANCE>${opening >= 0 ? "" : "-"}${rupees(opening)}</OPENINGBALANCE>
        <GSTREGISTRATIONTYPE>${p.gstin ? "Regular" : "Unregistered"}</GSTREGISTRATIONTYPE>
        <PARTYGSTIN>${p.gstin ?? ""}</PARTYGSTIN>
        <LEDGERPHONE>${p.phone ?? ""}</LEDGERPHONE>
        <LEDGEREMAIL>${p.email ?? ""}</LEDGEREMAIL>
        <COUNTRYNAME>India</COUNTRYNAME>
        <LEDGERSTATENAME>${xmlEscape(p.state)}</LEDGERSTATENAME>
      </LEDGER>
    </TALLYMESSAGE>`;
}

function parentGroupFor(a: Account): string {
  switch (a.type) {
    case "asset":
      return a.isControl ? "Current Assets" : "Current Assets";
    case "liability":
      return a.isControl ? "Current Liabilities" : "Current Liabilities";
    case "equity":
      return "Capital Account";
    case "income":
      return "Indirect Incomes";
    case "expense":
      return a.code.startsWith("5") ? "Direct Expenses" : "Indirect Expenses";
  }
}

// Build vouchers from invoices, bills, receipts, payments, and journals.
export function buildTallyVouchersXML(args: {
  invoices: Invoice[];
  bills: Bill[];
  receipts: Receipt[];
  payments: Payment[];
  journals: Journal[];
  parties: Party[];
  accounts: Account[];
}): string {
  const { invoices, bills, receipts, payments, journals, parties, accounts } = args;
  const partyById = new Map(parties.map((p) => [p.id, p]));
  const acctByCode = new Map(accounts.map((a) => [a.code, a]));
  const lines: string[] = [];
  lines.push(`<ENVELOPE>`);
  lines.push(`  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>`);
  lines.push(`  <BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>`);

  // Sales vouchers
  for (const inv of invoices) {
    const party = partyById.get(inv.partyId);
    if (!party) continue;
    const lines_xml: string[] = [];
    // Party debit (full invoice value incl. tax)
    lines_xml.push(`
      <ALLLEDGERENTRIES.LIST>
        <LEDGERNAME>${xmlEscape(partyLedgerName(party))}</LEDGERNAME>
        <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
        <AMOUNT>${rupees(inv.total)}</AMOUNT>
      </ALLLEDGERENTRIES.LIST>`);
    // Sales income (taxable)
    const salesAcct = acctByCode.get("4000");
    lines_xml.push(`
      <ALLLEDGERENTRIES.LIST>
        <LEDGERNAME>${xmlEscape(salesAcct?.name ?? "Sales")}</LEDGERNAME>
        <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
        <AMOUNT>-${rupees(inv.taxable)}</AMOUNT>
      </ALLLEDGERENTRIES.LIST>`);
    // Tax ledgers
    if (inv.cgst > 0 || inv.sgst > 0) {
      lines_xml.push(`
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>CGST</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <AMOUNT>-${rupees(inv.cgst)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`);
      lines_xml.push(`
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>SGST</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <AMOUNT>-${rupees(inv.sgst)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`);
    }
    if (inv.igst > 0) {
      lines_xml.push(`
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>IGST</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <AMOUNT>-${rupees(inv.igst)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`);
    }
    lines.push(`
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER REMOTEADDRESS="" VCHTYPE="Sales" ACTION="Create" OBJVIEW="Invoice Voucher View">
          <DATE>${tallyDate(inv.date)}</DATE>
          <PARTYNAME>${xmlEscape(partyLedgerName(party))}</PARTYNAME>
          <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${xmlEscape(inv.number)}</VOUCHERNUMBER>
          <PARTYLEDGERNAME>${xmlEscape(partyLedgerName(party))}</PARTYLEDGERNAME>
          <REFERENCE>${xmlEscape(inv.number)}</REFERENCE>
          <NARRATION>Sales invoice ${xmlEscape(inv.number)}</NARRATION>
          ${lines_xml.join("")}
        </VOUCHER>
      </TALLYMESSAGE>`);
  }

  // Purchase vouchers
  for (const bill of bills) {
    const party = partyById.get(bill.partyId);
    if (!party) continue;
    const supplierName = partyLedgerName(party, true);
    const lines_xml: string[] = [];
    lines_xml.push(`
      <ALLLEDGERENTRIES.LIST>
        <LEDGERNAME>${xmlEscape(supplierName)}</LEDGERNAME>
        <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
        <AMOUNT>-${rupees(bill.total)}</AMOUNT>
      </ALLLEDGERENTRIES.LIST>`);
    const purchAcct = acctByCode.get("5000");
    lines_xml.push(`
      <ALLLEDGERENTRIES.LIST>
        <LEDGERNAME>${xmlEscape(purchAcct?.name ?? "Purchases")}</LEDGERNAME>
        <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
        <AMOUNT>${rupees(bill.taxable)}</AMOUNT>
      </ALLLEDGERENTRIES.LIST>`);
    if (bill.cgst > 0 || bill.sgst > 0) {
      lines_xml.push(`
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Input CGST</LEDGERNAME>
          <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
          <AMOUNT>${rupees(bill.cgst)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`);
      lines_xml.push(`
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Input SGST</LEDGERNAME>
          <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
          <AMOUNT>${rupees(bill.sgst)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`);
    }
    if (bill.igst > 0) {
      lines_xml.push(`
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Input IGST</LEDGERNAME>
          <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
          <AMOUNT>${rupees(bill.igst)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`);
    }
    lines.push(`
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Purchase" ACTION="Create">
          <DATE>${tallyDate(bill.date)}</DATE>
          <PARTYNAME>${xmlEscape(supplierName)}</PARTYNAME>
          <VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${xmlEscape(bill.number)}</VOUCHERNUMBER>
          <REFERENCE>${xmlEscape(bill.number)}</REFERENCE>
          <NARRATION>Purchase bill ${xmlEscape(bill.number)}</NARRATION>
          ${lines_xml.join("")}
        </VOUCHER>
      </TALLYMESSAGE>`);
  }

  // Receipt vouchers (customer payments) — Dr: bank (asset in), Cr: party (AR down)
  for (const r of receipts) {
    const party = partyById.get(r.partyId);
    if (!party) continue;
    const bankAcct = acctByCode.get("1100");
    lines.push(`
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Receipt" ACTION="Create">
          <DATE>${tallyDate(r.date)}</DATE>
          <PARTYNAME>${xmlEscape(partyLedgerName(party))}</PARTYNAME>
          <VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${xmlEscape(r.number)}</VOUCHERNUMBER>
          <NARRATION>Receipt ${xmlEscape(r.number)} via ${xmlEscape(r.method)}</NARRATION>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${xmlEscape(bankAcct?.name ?? "Bank")}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>${rupees(r.amount)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${xmlEscape(partyLedgerName(party))}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>-${rupees(r.amount)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE>`);
  }

  // Payment vouchers (supplier payments) — Dr: supplier (AP down), Cr: bank (asset out)
  for (const pmt of payments) {
    const party = partyById.get(pmt.partyId);
    if (!party) continue;
    const supplierName = partyLedgerName(party, true);
    const bankAcct = acctByCode.get("1100");
    lines.push(`
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Payment" ACTION="Create">
          <DATE>${tallyDate(pmt.date)}</DATE>
          <PARTYNAME>${xmlEscape(supplierName)}</PARTYNAME>
          <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${xmlEscape(pmt.number)}</VOUCHERNUMBER>
          <NARRATION>Payment ${xmlEscape(pmt.number)} via ${xmlEscape(pmt.method)}</NARRATION>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${xmlEscape(supplierName)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>${rupees(pmt.amount)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${xmlEscape(bankAcct?.name ?? "Bank")}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>-${rupees(pmt.amount)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE>`);
  }

  // Misc journal vouchers (excludes those already covered by sales/purchase/receipt/payment)
  // Source strings must match exactly what the ledger service writes
  // (packages/domain: journal source "KIND.action" as rendered by uiSnapshot).
  // Mismatches cause duplicate vouchers in the exported Tally XML:
  //   - INVOICE.post  → duplicate of the Sales voucher
  //   - STOCK_MOVEMENT.cogs → NOT covered (real COGS journal, kept)
  //   - BILL.post     → duplicate of the Purchase voucher
  //   - RECEIPT.record / ALLOCATION.allocate → together they net to the
  //     Receipt voucher (Dr bank, Cr AR), so both are covered
  //   - PAYOUT.pay-bill → duplicate of the Payment voucher
  const coveredSources = new Set([
    // Legacy sources (seed-era writes, kept for safety)
    "sales.post",
    "sales.cogs",
    "purchase.post",
    "payments.receipt",
    "payments.payout",
    // Deep-engine sources (packages/domain)
    "INVOICE.post",
    "BILL.post",
    "RECEIPT.record",
    "ALLOCATION.allocate",
    "PAYOUT.pay-bill",
  ]);
  for (const j of journals) {
    if (coveredSources.has(j.source)) continue;
    const lines_xml = j.lines.map((l) => {
      const acct = acctByCode.get(l.accountCode);
      return `
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${xmlEscape(acct?.name ?? l.accountCode)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>${l.debit > 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
          <AMOUNT>${l.debit > 0 ? "" : "-"}${rupees(l.debit > 0 ? l.debit : l.credit)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`;
    });
    lines.push(`
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Journal" ACTION="Create">
          <DATE>${tallyDate(j.date)}</DATE>
          <VOUCHERTYPENAME>Journal</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${xmlEscape(j.number)}</VOUCHERNUMBER>
          <NARRATION>${xmlEscape(j.description)}</NARRATION>
          ${lines_xml.join("")}
        </VOUCHER>
      </TALLYMESSAGE>`);
  }

  lines.push(`</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`);
  return lines.join("\n");
}

// Build a Tally day book export — flat list of all journals for a date range.
export function buildTallyDaybookXML(args: {
  journals: Journal[];
  accounts: Account[];
  fromDate: string;
  toDate: string;
}): string {
  const { journals, accounts, fromDate, toDate } = args;
  const acctByCode = new Map(accounts.map((a) => [a.code, a]));
  const filtered = journals.filter(
    (j) => j.date >= fromDate && j.date <= toDate,
  );
  const lines: string[] = [];
  lines.push(`<ENVELOPE>`);
  lines.push(`  <HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>`);
  lines.push(`  <BODY><EXPORTDATA><REQUESTDESC><REPORTNAME>Day Book</REPORTNAME><STATICVARIABLES><SVFROMDATE TYPE="Date">${tallyDate(fromDate)}</SVFROMDATE><SVTODATE TYPE="Date">${tallyDate(toDate)}</SVTODATE></STATICVARIABLES></REQUESTDESC><REQUESTDATA>`);
  for (const j of filtered) {
    const lines_xml = j.lines.map((l) => {
      const acct = acctByCode.get(l.accountCode);
      return `
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${xmlEscape(acct?.name ?? l.accountCode)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>${l.debit > 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
          <AMOUNT>${l.debit > 0 ? "" : "-"}${rupees(l.debit > 0 ? l.debit : l.credit)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`;
    });
    lines.push(`
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Journal" ACTION="Create">
          <DATE>${tallyDate(j.date)}</DATE>
          <VOUCHERTYPENAME>Journal</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${xmlEscape(j.number)}</VOUCHERNUMBER>
          <NARRATION>${xmlEscape(j.description)}</NARRATION>
          ${lines_xml.join("")}
        </VOUCHER>
      </TALLYMESSAGE>`);
  }
  lines.push(`</REQUESTDATA></EXPORTDATA></BODY></ENVELOPE>`);
  return lines.join("\n");
}

// CSV import wizard — minimal stub showing the shape.
// Accepts a Tally-exported CSV (party master) and returns Party-like rows.
export function parseTallyPartyCSV(csv: string): Partial<Party>[] {
  const rows = csv
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (rows.length === 0) return [];
  // Heuristic: split on comma, strip quotes.
  return rows.slice(1).map((line) => {
    const cells = line.split(",").map((c) => c.replace(/^"|"$/g, "").trim());
    return {
      name: cells[0] ?? "",
      gstin: cells[1] ?? undefined,
      phone: cells[2] ?? undefined,
      city: cells[3] ?? "",
      state: cells[4] ?? "",
      placeOfSupply: cells[5] ?? "27-Maharashtra",
    } as Partial<Party>;
  });
}
