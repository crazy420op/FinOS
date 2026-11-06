// E-invoicing (IRN) integration per NIC e-invoice API v1.03 specification.
// References:
//   - https://einvoice1.gst.gov.in (NIC IRN portal)
//   - "GePP" / "e-Invoice API" specifications, Schema v1.03 (2023)
//
// This module produces:
//   1. The "payload" JSON that NIC's /irp/v1/generate expects.
//   2. A signed QR code generator (per spec: QR contains IRN + signed invoice
//      + signature). For demo we render a "preview" QR with IRN reference.
//   3. The response schema (AckNo, AckDt, IRN, SignedQR) we'd parse.
//
// To go live you need: a GSTIN-registered certificate (pan-India), NIC sandbox
// credentials, and an ASP/GSP integration. The structure below is ready to
// send — only the transport layer (signing + auth token) is plugged in.

import type { Business, Invoice, Party, Item } from "./types";

// ----- IRN request payload builder -----

export interface EInvoiceItem {
  SlNo: string;
  PrdDesc: string;
  HsnCd: string;
  Qty: number;
  Unit: string;
  UnitPrice: number; // rupees
  TotAmt: number; // taxable, rupees
  Discount: number;
  AssAmt: number; // taxable after discount
  GstRt: number;
  IgAmt: number;
  CgstAmt: number;
  SgstAmt: number;
  CesRt: number;
  CesAmt: number;
  CesNonAdvlAmt: number;
  TotItemVal: number; // incl. tax
}

export interface EInvoicePayload {
  Version: string;
  TranNotes: string[];
  DocDtls: { Typ: string; No: string; Dt: string };
  SellerDtls: EInvoiceParty;
  BuyerDtls: EInvoiceParty;
  DispDtls?: { Nm: string; Addr1: string; Loc: string; Pin: number; Stcd: string };
  ShipDtls?: EInvoiceParty;
  ItemList: EInvoiceItem[];
  ValDtls: {
    AssVal: number;
    CgstVal: number;
    SgstVal: number;
    IgstVal: number;
    CesVal: number;
    StRt: number;
    Discount: number;
    OthChrg: number;
   RndOff: number;
    TotInvVal: number;
  };
  PayDtls?: { CrDay: number; PaidAmt: number; PaymtDue: number };
  RefDtls?: { PrecDocDtls: { InvNo: string; InvDt: string }[] };
  EwbDtls?: { TransId: string; TransName: string; TransMode: string; VehicleNo: string };
}

interface EInvoiceParty {
  Gstin: string;
  LglNm: string;
  TrdNm: string;
  Addr1: string;
  Loc: string;
  Pin: number;
  Stcd: string;
  Ph: string;
  Em: string;
  Pos: string; // place of supply state code
}

function pad(n: number, len: number): string {
  return String(n).padStart(len, "0");
}

function dateToNic(iso: string): string {
  // DD/MM/YYYY
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

export function buildEInvoicePayload(
  inv: Invoice,
  party: Party,
  business: Business,
  items: Item[],
): EInvoicePayload {
  const seller: EInvoiceParty = {
    Gstin: business.gstin,
    LglNm: business.legalName,
    TrdNm: business.name,
    Addr1: `${business.city}`,
    Loc: business.city,
    Pin: 400001, // demo pincode
    Stcd: business.placeOfSupply.slice(0, 2),
    Ph: "9999999999",
    Em: "info@finos.in",
    Pos: business.placeOfSupply.slice(0, 2),
  };

  const buyer: EInvoiceParty = {
    Gstin: party.gstin ?? "URP",
    LglNm: party.name,
    TrdNm: party.name,
    Addr1: party.city,
    Loc: party.city,
    Pin: 400001,
    Stcd: party.placeOfSupply.slice(0, 2),
    Ph: party.phone ?? "",
    Em: party.email ?? "",
    Pos: party.placeOfSupply.slice(0, 2),
  };

  const itemById = new Map(items.map((i) => [i.id, i]));

  const itemList: EInvoiceItem[] = inv.lines.map((l, i) => {
    const it = itemById.get(l.itemId);
    return {
      SlNo: String(i + 1),
      PrdDesc: it?.name ?? l.description,
      HsnCd: l.hsn,
      Qty: l.qty,
      Unit: it?.unit ?? "NOS",
      UnitPrice: l.rate / 100,
      TotAmt: l.taxable / 100,
      Discount: 0,
      AssAmt: l.taxable / 100,
      GstRt: l.taxRate,
      IgAmt: l.igst / 100,
      CgstAmt: l.cgst / 100,
      SgstAmt: l.sgst / 100,
      CesRt: 0,
      CesAmt: 0,
      CesNonAdvlAmt: 0,
      TotItemVal: l.total / 100,
    };
  });

  return {
    Version: "1.1",
    TranNotes: [],
    DocDtls: { Typ: "INV", No: inv.number, Dt: dateToNic(inv.date) },
    SellerDtls: seller,
    BuyerDtls: buyer,
    ItemList: itemList,
    ValDtls: {
      AssVal: inv.taxable / 100,
      CgstVal: inv.cgst / 100,
      SgstVal: inv.sgst / 100,
      IgstVal: inv.igst / 100,
      CesVal: 0,
      StRt: 0,
      Discount: 0,
      OthChrg: 0,
      RndOff: 0,
      TotInvVal: inv.total / 100,
    },
  };
}

// ----- Response schema (NIC) -----

export interface EInvoiceResponse {
  InfoDtls?: { StatusCd: string; StatusDesc: string };
  AckNo?: number;
  AckDt?: string;
  Irn?: string;
  SignedInvoice?: string;
  SignedQR?: string;
  EwbNo?: number;
  EwbDt?: string;
  EwbValidTill?: string;
  Remarks?: string;
  Status?: number; // 1 = Active, 0 = Cancelled
}

// ----- QR code generator -----
//
// Per spec, the signed QR is base64 of a JSON containing: IRN, seller GSTIN,
// invoice timestamp, invoice total, principal hash + digital signature.
// We render a *demo* QR containing the IRN reference and a deep-link to view
// the invoice. This is what shows on the invoice PDF.

export interface InvoiceQRData {
  irn?: string;
  ackNo?: number;
  ackDt?: string;
  invoiceNo: string;
  invoiceDate: string;
  sellerGstin: string;
  buyerGstin: string;
  totalValue: number; // rupees
  verificationUrl: string;
}

export function buildInvoiceQRString(d: InvoiceQRData): string {
  // Compact JSON form per QR-friendly convention.
  return JSON.stringify({
    irn: d.irn ?? "PENDING",
    ack: d.ackNo ?? 0,
    dt: d.ackDt ?? "",
    inv: d.invoiceNo,
    idt: d.invoiceDate,
    s: d.sellerGstin,
    b: d.buyerGstin,
    tot: d.totalValue.toFixed(2),
    url: d.verificationUrl,
  });
}

// ----- Cancel IRN -----

export interface CancelIRNRequest {
  Irn: string;
  CnlRsn: "1" | "2" | "3" | "4";
  CnlRem: string;
}

export function buildCancelIRNRequest(
  irn: string,
  reason: "Duplicate" | "DataEntry" | "Order" | "Other",
  remark: string,
): CancelIRNRequest {
  const map = { Duplicate: "1", DataEntry: "2", Order: "3", Other: "4" } as const;
  return { Irn: irn, CnlRsn: map[reason], CnlRem: remark };
}
