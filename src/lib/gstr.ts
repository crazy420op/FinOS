// GSTR-1 and GSTR-3B JSON exports in the official GST portal schema.
// References:
//   - GST portal developer docs: https://developer.gst.gov.in
//   - "Returns" JSON schema v3.0.1 (GSTR-1)
//   - "GSTR-3B" offline utility schema
//
// All rupee amounts in the GST portal JSON are in rupees (not paise). We
// convert at export time.

import type { Business, Invoice, Bill, Journal, Account } from "./types";

function r(paise: number): number {
  return Math.round(paise / 100); // rupees, rounded
}

// ===================== GSTR-1 =====================

export interface Gstr1Json {
  gstin: string;
  fp: string; // fiscal period "MMYYYY"
  gt: number; // gross turnover (informational)
  cur_gt: number;
  b2b?: Gstr1B2B;
  b2cl?: Gstr1B2CL;
  b2cs?: Gstr1B2CS[];
  nil?: Gstr1Nil;
  doc_issue?: Gstr1DocIssue;
  hsn?: Gstr1HSN;
  cdnr?: Gstr1CDNR; // credit notes
}

interface Gstr1B2B {
  // in: invoice number → { inv: [...] }
  in: { inum: string; itms: Gstr1Item[]; idt: string; val: number; txval: number; iamt: number; camt: number; samt: number; pos: string; rchrg: string; inv_typ: string; etin?: string }[];
}

interface Gstr1B2CL {
  in: { inum: string; idt: string; val: number; pos: string; txval: number; iamt: number; camt: number; samt: number; itms: Gstr1Item[] }[];
}

interface Gstr1B2CS {
  typ: "OE" | "IN"; // online / intra-state
  pos: string;
  txval: number;
  iamt: number;
  camt: number;
  samt: number;
  rt: number;
}

interface Gstr1Item {
  num: number;
  itm_det: { rt: number; txval: number; iamt: number; camt: number; samt: number; csamt: number };
}

interface Gstr1Nil {
  nil_amt: number; // nil-rated supplies
  expt_amt: number; // exempt
  ngsup_amt: number; // non-GST
}

interface Gstr1DocIssue {
  doc_det: { doc_num: string; docs: [{ num: number; from: string; to: string; totnum: number; cancel: number; net_issue: number }] }[];
}

interface Gstr1HSN {
  data: { hsn: string; desc: string; uqc: string; qty: number; txval: number; iamt: number; camt: number; samt: number; rt: number }[];
}

interface Gstr1CDNR {
  nt: { nt_num: string; nt_dt: string; val: number; typ: "C" | "D"; pos: string; rchrg: string; itms: Gstr1Item[] }[];
}

export function buildGstr1JSON(
  business: Business,
  invoices: Invoice[],
  period: string, // "2026-10"
): Gstr1Json {
  // FP format: MMYYYY
  const fp = period.slice(5) + period.slice(0, 4);

  const inPeriod = invoices.filter(
    (i) => i.date.slice(0, 7) === period && i.status === "posted",
  );

  // B2B = invoices where buyer has GSTIN (registered)
  const b2bInvoices = inPeriod.filter((inv) => inv.partySnapshot.gstin);
  // B2CL = unregistered buyers, inter-state, value > 2.5 lakh
  const b2clInvoices = inPeriod.filter(
    (inv) =>
      !inv.partySnapshot.gstin &&
      inv.isInterState &&
      inv.total / 100 > 250000,
  );
  // B2CS = unregistered, small-value or intra-state
  const b2csInvoices = inPeriod.filter(
    (inv) =>
      !inv.partySnapshot.gstin &&
      (!inv.isInterState || inv.total / 100 <= 250000),
  );

  const b2bIn: Gstr1B2B["in"] = b2bInvoices.map((inv) => ({
    inum: inv.number,
    idt: formatDate(inv.date),
    val: r(inv.total),
    txval: r(inv.taxable),
    iamt: r(inv.igst),
    camt: r(inv.cgst),
    samt: r(inv.sgst),
    pos: inv.partySnapshot.placeOfSupply.slice(0, 2),
    rchrg: "N",
    // GSTR-1 B2B inv_typ schema values: R / DE / SEWP / SEWOP / EXPWP / EXPWOP / REWP / REWOP.
    // "Inter-State"/"Intra-State" are not valid portal values — buyer registration
    // class is what this field carries (all demo parties are Regular).
    inv_typ: "R",
    itms: inv.lines.map((l, i) => ({
      num: i + 1,
      itm_det: {
        rt: l.taxRate,
        txval: r(l.taxable),
        iamt: r(l.igst),
        camt: r(l.cgst),
        samt: r(l.sgst),
        csamt: 0,
      },
    })),
  }));

  const b2clIn: Gstr1B2CL["in"] = b2clInvoices.map((inv) => ({
    inum: inv.number,
    idt: formatDate(inv.date),
    val: r(inv.total),
    pos: inv.partySnapshot.placeOfSupply.slice(0, 2),
    txval: r(inv.taxable),
    iamt: r(inv.igst),
    camt: r(inv.cgst),
    samt: r(inv.sgst),
    itms: inv.lines.map((l, i) => ({
      num: i + 1,
      itm_det: {
        rt: l.taxRate,
        txval: r(l.taxable),
        iamt: r(l.igst),
        camt: r(l.cgst),
        samt: r(l.sgst),
        csamt: 0,
      },
    })),
  }));

  const b2csByRate = new Map<string, Gstr1B2CS>();
  for (const inv of b2csInvoices) {
    for (const l of inv.lines) {
      const key = `${inv.partySnapshot.placeOfSupply.slice(0, 2)}-${l.taxRate}`;
      const existing = b2csByRate.get(key) ?? {
        typ: "OE" as const,
        pos: inv.partySnapshot.placeOfSupply.slice(0, 2),
        txval: 0,
        iamt: 0,
        camt: 0,
        samt: 0,
        rt: l.taxRate,
      };
      existing.txval += r(l.taxable);
      existing.iamt += r(l.igst);
      existing.camt += r(l.cgst);
      existing.samt += r(l.sgst);
      b2csByRate.set(key, existing);
    }
  }

  // Doc issue summary — issued docs = posted + cancelled invoices of the
  // period (drafts are not yet issued). Cancelled invoices are counted in
  // totnum and cancel; net_issue excludes them.
  const cancelledInPeriod = invoices.filter(
    (i) => i.date.slice(0, 7) === period && i.status === "cancelled",
  );
  const allInvNums = [...inPeriod, ...cancelledInPeriod]
    .map((i) => i.number)
    .sort(); // invoice numbers are zero-padded, so lexical sort = numeric
  const docIssue: Gstr1DocIssue = {
    doc_det: [
      {
        doc_num: "1",
        docs: [
          {
            num: 1,
            from: allInvNums[0] ?? "",
            to: allInvNums[allInvNums.length - 1] ?? "",
            totnum: allInvNums.length,
            cancel: cancelledInPeriod.length,
            net_issue: allInvNums.length - cancelledInPeriod.length,
          },
        ],
      },
    ],
  };

  // HSN summary
  const hsnMap = new Map<string, { qty: number; txval: number; iamt: number; camt: number; samt: number; rt: number }>();
  for (const inv of inPeriod) {
    for (const l of inv.lines) {
      const key = l.hsn;
      const e = hsnMap.get(key) ?? { qty: 0, txval: 0, iamt: 0, camt: 0, samt: 0, rt: l.taxRate };
      e.qty += l.qty;
      e.txval += r(l.taxable);
      e.iamt += r(l.igst);
      e.camt += r(l.cgst);
      e.samt += r(l.sgst);
      hsnMap.set(key, e);
    }
  }
  const hsn: Gstr1HSN = {
    data: Array.from(hsnMap.entries()).map(([hsn, v]) => ({
      hsn,
      desc: "Goods",
      uqc: "NOS",
      qty: Math.round(v.qty * 1000) / 1000,
      txval: v.txval,
      iamt: v.iamt,
      camt: v.camt,
      samt: v.samt,
      rt: v.rt,
    })),
  };

  return {
    gstin: business.gstin,
    fp,
    gt: 0,
    cur_gt: 0,
    b2b: { in: b2bIn },
    b2cl: { in: b2clIn },
    b2cs: Array.from(b2csByRate.values()),
    nil: { nil_amt: 0, expt_amt: 0, ngsup_amt: 0 },
    doc_issue: docIssue,
    hsn,
    cdnr: { nt: [] },
  };
}

// ===================== GSTR-3B =====================

export interface Gstr3BJson {
  gstin: string;
  ret_period: string; // MMYYYY
  gt: number;
  cur_gt: number;
  inward: { itms: { itc_val: number; typ: string }[] };
  sup_details: {
    osup_zero: { csamt: number; txval: number; iamt: number; camt: number; samt: number };
    osup_nil_exmp: { txval: number; iamt: number; camt: number; samt: number };
    osup_det: { itms: { rt: number; txval: number; iamt: number; camt: number; samt: number; csamt: number }[] };
    isup_rev: { txval: number; iamt: number; camt: number; samt: number };
    osup_det_rv: { itms: { rt: number; txval: number; iamt: number; camt: number; samt: number; csamt: number }[] };
  };
  itc_elg: {
    itc_avl: { itc: { ty: string; iamt: number; camt: number; samt: number; csamt: number }[] };
    itc_rev: { itc: { ty: string; iamt: number; camt: number; samt: number; csamt: number }[] };
    itc_net: { iamt: number; camt: number; samt: number; csamt: number };
  };
  intr_lt: { itms: { pos: string; txval: number; iamt: number; camt: number; samt: number }[] };
}

export function buildGstr3BJSON(
  business: Business,
  invoices: Invoice[],
  bills: Bill[],
  journals: Journal[],
  accounts: Account[],
  period: string,
): Gstr3BJson {
  const ret_period = period.slice(5) + period.slice(0, 4);
  const inPeriodInv = invoices.filter(
    (i) => i.date.slice(0, 7) === period && i.status === "posted",
  );
  const inPeriodBills = bills.filter(
    (b) => b.date.slice(0, 7) === period && b.status === "posted",
  );

  // Aggregate output tax by rate
  const outByRate = new Map<number, { txval: number; iamt: number; camt: number; samt: number }>();
  for (const inv of inPeriodInv) {
    for (const l of inv.lines) {
      const e = outByRate.get(l.taxRate) ?? { txval: 0, iamt: 0, camt: 0, samt: 0 };
      e.txval += r(l.taxable);
      e.iamt += r(l.igst);
      e.camt += r(l.cgst);
      e.samt += r(l.sgst);
      outByRate.set(l.taxRate, e);
    }
  }

  // Aggregate input tax (from purchase bills)
  const inByRate = new Map<number, { iamt: number; camt: number; samt: number }>();
  for (const bill of inPeriodBills) {
    for (const l of bill.lines) {
      const e = inByRate.get(l.taxRate) ?? { iamt: 0, camt: 0, samt: 0 };
      e.iamt += r(l.igst);
      e.camt += r(l.cgst);
      e.samt += r(l.sgst);
      inByRate.set(l.taxRate, e);
    }
  }

  // ITC totals
  const itc_iamt = Array.from(inByRate.values()).reduce((s, v) => s + v.iamt, 0);
  const itc_camt = Array.from(inByRate.values()).reduce((s, v) => s + v.camt, 0);
  const itc_samt = Array.from(inByRate.values()).reduce((s, v) => s + v.samt, 0);
  const itc_total = itc_iamt + itc_camt + itc_samt;

  // Intra-state supplies to other states (for GSTR-3B table 3.2 — place of supply)
  const interStateByPos = new Map<string, { txval: number; iamt: number; camt: number; samt: number }>();
  for (const inv of inPeriodInv) {
    if (!inv.isInterState) continue;
    const pos = inv.partySnapshot.placeOfSupply.slice(0, 2);
    if (pos === business.placeOfSupply.slice(0, 2)) continue;
    const e = interStateByPos.get(pos) ?? { txval: 0, iamt: 0, camt: 0, samt: 0 };
    e.txval += r(inv.taxable);
    e.iamt += r(inv.igst);
    e.camt += r(inv.cgst);
    e.samt += r(inv.sgst);
    interStateByPos.set(pos, e);
  }

  return {
    gstin: business.gstin,
    ret_period,
    gt: 0,
    cur_gt: 0,
    inward: { itms: [{ itc_val: itc_total, typ: "IMPS" }] },
    sup_details: {
      osup_zero: { csamt: 0, txval: 0, iamt: 0, camt: 0, samt: 0 },
      osup_nil_exmp: { txval: 0, iamt: 0, camt: 0, samt: 0 },
      osup_det: {
        itms: Array.from(outByRate.entries()).map(([rt, v]) => ({
          rt,
          txval: v.txval,
          iamt: v.iamt,
          camt: v.camt,
          samt: v.samt,
          csamt: 0,
        })),
      },
      isup_rev: { txval: 0, iamt: 0, camt: 0, samt: 0 },
      osup_det_rv: { itms: [] },
    },
    itc_elg: {
      itc_avl: {
        itc: [
          {
            ty: "IMPG",
            iamt: 0,
            camt: 0,
            samt: 0,
            csamt: 0,
          },
          {
            ty: "IMPS",
            iamt: itc_iamt,
            camt: itc_camt,
            samt: itc_samt,
            csamt: 0,
          },
        ],
      },
      itc_rev: { itc: [] },
      itc_net: { iamt: itc_iamt, camt: itc_camt, samt: itc_samt, csamt: 0 },
    },
    intr_lt: {
      itms: Array.from(interStateByPos.entries()).map(([pos, v]) => ({
        pos,
        txval: v.txval,
        iamt: v.iamt,
        camt: v.camt,
        samt: v.samt,
      })),
    },
  };
}

function formatDate(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}
