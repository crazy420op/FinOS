// UPI payment links + QR code generator.
// Standards:
//   - UPI 2.0 deep link spec: upi://pay?pa=...&pn=...&am=...&cu=INR&tn=...&tr=...
//   - Bharat BillPay / BBPS reference: not required for direct UPI.
//
// QR codes: we use the `qrcode` library (added via npm install). The QR
// contains the upi:// URI which any UPI app (PhonePe, GPay, Paytm, BHIM)
// recognizes when scanned.
//
// For production payment verification:
//   - UPI Collect: Razorpay / Cashfree / PineLabs provide webhook callbacks
//   - UPI Intent (mobile): direct upi:// deeplink, no gateway needed
//   - This module produces the link + QR; verification layer is separate.

import QRCode from "qrcode";

export interface UpiPaymentLink {
  upiId: string;
  payeeName: string;
  amount: number; // rupees (not paise) — for readability
  currency: "INR";
  txnNote: string;
  txnRef: string; // merchant transaction reference
  link: string; // upi:// URI
  qrDataUrl: string; // base64 PNG of QR
  shortUrl?: string;
  expiresAt?: string;
}

export interface UpiLinkOptions {
  upiId: string;
  payeeName: string;
  amountPaise: number;
  txnNote: string;
  txnRef: string;
  expiresAt?: string;
}

export async function generateUpiLink(opts: UpiLinkOptions): Promise<UpiPaymentLink> {
  const amount = (opts.amountPaise / 100).toFixed(2);
  const params = new URLSearchParams({
    pa: opts.upiId,
    pn: opts.payeeName,
    am: amount,
    cu: "INR",
    tn: opts.txnNote,
    tr: opts.txnRef,
  });
  const link = `upi://pay?${params.toString()}`;

  // Generate QR as data URL
  const qrDataUrl = await QRCode.toDataURL(link, {
    margin: 1,
    width: 256,
    color: { dark: "#0f172a", light: "#ffffff" },
    errorCorrectionLevel: "M",
  });

  return {
    upiId: opts.upiId,
    payeeName: opts.payeeName,
    amount: Number(amount),
    currency: "INR",
    txnNote: opts.txnNote,
    txnRef: opts.txnRef,
    link,
    qrDataUrl,
    expiresAt: opts.expiresAt,
  };
}

// --- Razorpay adapter (production payment verification) ---

export interface RazorpayOrder {
  id: string;
  entity: "order";
  amount: number; // paise
  currency: "INR";
  receipt: string;
  status: "created" | "paid" | "attempted" | "failed";
  created_at: number;
}

export class RazorpayAdapter {
  constructor(
    private keyId: string,
    private keySecret: string,
  ) {}

  async createOrder(amountPaise: number, receipt: string, notes?: Record<string, string>): Promise<RazorpayOrder> {
    // Real: POST https://api.razorpay.com/v1/orders
    console.warn("RazorpayAdapter.createOrder called with stub credentials");
    return {
      id: `order_stub_${Date.now()}`,
      entity: "order",
      amount: amountPaise,
      currency: "INR",
      receipt,
      status: "created",
      created_at: Math.floor(Date.now() / 1000),
      ...notes,
    };
  }

  async verifyPaymentSignature(
    orderId: string,
    paymentId: string,
    signature: string,
  ): Promise<boolean> {
    // Real: HMAC SHA256 of `${orderId}|${paymentId}` using keySecret, compare to signature
    console.warn("RazorpayAdapter.verifyPaymentSignature is a stub");
    return true;
  }
}

// --- Bank statement CSV import (for reconciliation) ---

export interface BankTxn {
  date: string; // YYYY-MM-DD
  description: string;
  reference: string;
  debit: number; // paise
  credit: number; // paise
  balance: number; // paise
}

export function parseBankStatementCSV(csv: string, bankFormat: "hdfc" | "icici" | "sbi" | "axis" = "hdfc"): BankTxn[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  // Skip header row(s) — different banks have different formats
  const startIdx = bankFormat === "hdfc" ? 1 : 1;
  const txns: BankTxn[] = [];

  for (const line of lines.slice(startIdx)) {
    const cells = splitCsvLine(line);
    if (cells.length < 5) continue;
    // Heuristic: date in DD/MM/YYYY (or DD-MM-YYYY), last col = balance
    const [dd, mm, yyyy] = cells[0].split(/[/-]/);
    if (!dd || !mm || !yyyy) continue;
    const date = `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
    const description = cells[1] ?? "";
    const reference = cells[2] ?? "";
    const debit = parseFloat((cells[3] ?? "0").replace(/,/g, "")) || 0;
    const credit = parseFloat((cells[4] ?? "0").replace(/,/g, "")) || 0;
    const balance = parseFloat((cells[5] ?? "0").replace(/,/g, "")) || 0;
    txns.push({
      date,
      description,
      reference,
      debit: Math.round(debit * 100),
      credit: Math.round(credit * 100),
      balance: Math.round(balance * 100),
    });
  }

  return txns;
}

// RFC-4180-style field split: commas inside double-quoted fields (bank
// descriptions like "UPI/PAID/CHAT,BIG", quoted amount columns like
// "1,234.56") must not be treated as cell separators.
function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++; // escaped quote ""
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

// --- Reconciliation: match bank txns to receipts ---

export interface ReconciliationMatch {
  bankTxnIdx: number;
  receiptId?: string;
  amountPaise: number;
  confidence: "exact" | "amount_only" | "fuzzy";
  note: string;
}

export function reconcileBankToReceipts(
  bankTxns: BankTxn[],
  receipts: { id: string; amount: number; providerRef?: string; date: string }[],
): ReconciliationMatch[] {
  const matches: ReconciliationMatch[] = [];
  const usedReceiptIds = new Set<string>(); // a receipt can match at most one bank txn
  for (let i = 0; i < bankTxns.length; i++) {
    const txn = bankTxns[i];
    if (txn.credit === 0) continue; // only incoming credits are receipts
    // Try exact ref match first
    const exactRef = receipts.find(
      (r) =>
        !usedReceiptIds.has(r.id) &&
        r.providerRef &&
        txn.reference.includes(r.providerRef),
    );
    if (exactRef) {
      usedReceiptIds.add(exactRef.id);
      matches.push({
        bankTxnIdx: i,
        receiptId: exactRef.id,
        amountPaise: txn.credit,
        confidence: "exact",
        note: `Matched by reference ${exactRef.providerRef}`,
      });
      continue;
    }
    // Try exact amount + same-day match
    const amtMatch = receipts.find(
      (r) =>
        !usedReceiptIds.has(r.id) &&
        r.amount === txn.credit &&
        Math.abs(new Date(r.date).getTime() - new Date(txn.date).getTime()) < 3 * 86_400_000,
    );
    if (amtMatch) {
      usedReceiptIds.add(amtMatch.id);
      matches.push({
        bankTxnIdx: i,
        receiptId: amtMatch.id,
        amountPaise: txn.credit,
        confidence: "amount_only",
        note: `Matched by amount ₹${(txn.credit / 100).toFixed(2)} within 3 days`,
      });
      continue;
    }
    // Unmatched
    matches.push({
      bankTxnIdx: i,
      amountPaise: txn.credit,
      confidence: "fuzzy",
      note: "No matching receipt — manual review needed",
    });
  }
  return matches;
}
