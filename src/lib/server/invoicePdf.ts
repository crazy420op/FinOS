// Invoice PDF generator — professional Indian GST tax invoice layout.
//
// Layout: A4, emerald accent, business header, TAX INVOICE title, bill-to +
// invoice meta, line items table (HSN, qty, rate, taxable, GST, total),
// totals block with amount-in-words, UPI QR (scan-to-pay), IRN QR (when
// e-invoiced), payment terms + notes, footer.
//
// Fonts: DejaVu Sans (embedded TTF, supports ₹ U+20B9), shipped in public/fonts.

import PDFDocument from "pdfkit";
import fs from "fs";
import path from "path";
import type { Business, Invoice, Party } from "@/lib/types";
import { generateUpiLink } from "@/lib/payments";
import { buildInvoiceQRString } from "@/lib/einvoice";
import QRCode from "qrcode";
import { invoiceOutstanding } from "@/lib/invoiceBalance";

// ---------- font registration ----------

const FONT_DIR = path.join(process.cwd(), "public", "fonts");

function registerFonts(doc: PDFKit.PDFDocument) {
  // NOTE: only two args — a third "family" arg makes fontkit call
  // getVariation(), which throws on static (non-variable) TTFs.
  doc.registerFont("body", path.join(FONT_DIR, "DejaVuSans.ttf"));
  doc.registerFont("bold", path.join(FONT_DIR, "DejaVuSans-Bold.ttf"));
}

// ---------- formatting helpers ----------

function fmtINR(paise: number): string {
  const rupees = Math.abs(paise) / 100;
  const [intPart, decPart] = rupees.toFixed(2).split(".");
  const last3 = intPart.slice(-3);
  const rest = intPart.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3 : last3;
  return `${paise < 0 ? "-" : ""}₹${grouped}.${decPart}`;
}

// Indian numbering: crore / lakh / thousand
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigit(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return TENS[t] + (o ? " " + ONES[o] : "");
}

function threeDigit(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return (h ? ONES[h] + " Hundred" + (rest ? " " : "") : "") + (rest ? twoDigit(rest) : "");
}

export function amountInWords(paise: number): string {
  const rupees = Math.floor(Math.abs(paise) / 100);
  const p = Math.abs(paise) % 100;
  if (rupees === 0 && p === 0) return "Zero Rupees Only";

  const crore = Math.floor(rupees / 10_000_000);
  const lakh = Math.floor((rupees % 10_000_000) / 100_000);
  const thousand = Math.floor((rupees % 100_000) / 1000);
  const rest = rupees % 1000;

  const parts: string[] = [];
  // crore/lakh use threeDigit/twoDigit compositely; twoDigit alone breaks for
  // crore >= 100 (TENS has no entries past index 9).
  if (crore) parts.push(threeDigit(crore) + " Crore");
  if (lakh) parts.push(twoDigit(lakh) + " Lakh");
  if (thousand) parts.push(twoDigit(thousand) + " Thousand");
  if (rest) parts.push(threeDigit(rest));

  let out = parts.join(" ") + " Rupees";
  if (p > 0) out += " and " + twoDigit(p) + " Paise";
  return out + " Only";
}

// ---------- QR helpers ----------

async function qrPngBuffer(text: string, size = 160): Promise<Buffer> {
  const dataUrl = await QRCode.toDataURL(text, {
    margin: 1,
    width: size,
    color: { dark: "#0f172a", light: "#ffffff" },
    errorCorrectionLevel: "M",
  });
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

// ---------- main generator ----------

export interface InvoicePdfInput {
  invoice: Invoice;
  party: Party;
  business: Business;
  upiId: string;
}

export async function buildInvoicePdf(input: InvoicePdfInput): Promise<Buffer> {
  const { invoice: inv, party, business, upiId } = input;

  return new Promise<Buffer>(async (resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: "A4", margin: 40 });
      registerFonts(doc);

      const chunks: Buffer[] = [];
      doc.on("data", (c: Buffer) => chunks.push(c));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      // Layout constants
      const W = 595.28; // A4 width
      const M = 40;
      const ACCENT = "#0d9488"; // teal-600, matches app theme
      const INK = "#0f172a";
      const MUTED = "#64748b";
      const LINE = "#e2e8f0";

      // ===== Header band =====
      doc.rect(0, 0, W, 6).fill(ACCENT);

      let y = 36;
      doc.font("bold").fontSize(18).fillColor(INK).text(business.legalName, M, y);
      doc.font("body").fontSize(9).fillColor(MUTED);
      y += 24;
      doc.text(`${business.name} · ${business.city}, ${business.state}`, M, y);
      y += 12;
      doc.text(`GSTIN: ${business.gstin}`, M, y);
      y += 12;
      doc.text(`FY ${business.fy}`, M, y);

      // TAX INVOICE title, right side
      doc.font("bold").fontSize(20).fillColor(ACCENT).text("TAX INVOICE", M, 40, {
        width: W - 2 * M,
        align: "right",
      });
      doc.font("body").fontSize(9).fillColor(MUTED).text(
        inv.isInterState ? "Inter-State Supply" : "Intra-State Supply",
        M, 68, { width: W - 2 * M, align: "right" },
      );

      y = 100;
      doc.moveTo(M, y).lineTo(W - M, y).lineWidth(0.75).strokeColor(LINE).stroke();

      // ===== Bill-to + invoice meta =====
      y = 116;
      const colL = M;
      const colR = W / 2 + 10;

      doc.font("bold").fontSize(8).fillColor(MUTED).text("BILL TO", colL, y);
      doc.font("body").fontSize(11).fillColor(INK).text(party.name, colL, y + 14);
      doc.fontSize(9).fillColor(MUTED);
      if (party.gstin) doc.text(`GSTIN: ${party.gstin}`, colL, y + 30);
      doc.text(`${party.city}, ${party.state}`, colL, y + (party.gstin ? 44 : 30));
      doc.text(`Place of Supply: ${party.placeOfSupply}`, colL, y + (party.gstin ? 58 : 44));

      doc.font("bold").fontSize(8).fillColor(MUTED).text("INVOICE DETAILS", colR, y);
      const metaRows: [string, string][] = [
        ["Invoice No.", inv.number],
        ["Date", inv.date.split("-").reverse().join("/")],
        ["Due Date", dueDateOf(inv, party)],
        ["Status", inv.status.toUpperCase()],
      ];
      let metaY = y + 14;
      for (const [k, v] of metaRows) {
        doc.font("body").fontSize(9).fillColor(MUTED).text(k, colR, metaY);
        doc.font("bold").fontSize(9).fillColor(INK).text(v, colR + 90, metaY);
        metaY += 14;
      }

      // ===== Items table =====
      y = 218;
      // Column widths must sum to W - 2*M = 515.28pt or the last column
      // clips past the right margin (this was a real bug: 521 > 515).
      const cols = [
        { key: "desc", label: "Description", w: 150, align: "left" as const },
        { key: "hsn", label: "HSN", w: 50, align: "left" as const },
        { key: "qty", label: "Qty", w: 36, align: "right" as const },
        { key: "rate", label: "Rate", w: 66, align: "right" as const },
        { key: "taxable", label: "Taxable", w: 66, align: "right" as const },
        { key: "gst", label: "GST", w: 68, align: "right" as const },
        { key: "total", label: "Total", w: 79, align: "right" as const },
      ];
      let x = M;
      // header
      doc.rect(M, y, W - 2 * M, 20).fill(ACCENT + "18");
      doc.font("bold").fontSize(8).fillColor(INK);
      for (const c of cols) {
        doc.text(c.label, c.align === "right" ? x + c.w - 62 : x, y + 6.5, {
          width: c.align === "right" ? 62 : c.w - 6,
          align: c.align,
        });
        x += c.w;
      }
      y += 20;

      // rows
      doc.font("body").fontSize(8.5);
      for (const line of inv.lines) {
        const gstAmt = line.cgst + line.sgst + line.igst;
        const rowH = 26;
        // GST + Total columns are drawn separately (deliberate two-line
        // GST cell: amount on top, rate as a small muted sub-line).
        const cells = [
          { v: line.description, c: cols[0] },
          { v: line.hsn, c: cols[1] },
          { v: String(line.qty), c: cols[2] },
          { v: fmtINR(line.rate), c: cols[3] },
          { v: fmtINR(line.taxable), c: cols[4] },
        ];
        let cx = M;
        doc.font("body").fontSize(8.5).fillColor(INK);
        for (const cell of cells) {
          doc.text(
            cell.v,
            cell.c.align === "right" ? cx + cell.c.w - 64 : cx + 2,
            y + 5,
            {
              width: cell.c.align === "right" ? 64 : cell.c.w - 4,
              align: cell.c.align,
              // clip long descriptions instead of wrapping into the next row
              height: 16,
              ellipsis: true,
            },
          );
          cx += cell.c.w;
        }
        const gc = cols[5];
        const gx = cx + gc.w - 64; // cx now sits at the GST column start
        doc.text(fmtINR(gstAmt), gx, y + 4, { width: 64, align: "right" });
        doc.font("body").fontSize(6.5).fillColor(MUTED);
        doc.text(`@ ${line.taxRate}%`, gx, y + 15, { width: 64, align: "right" });
        cx += gc.w;
        const tc = cols[6];
        doc.font("body").fontSize(8.5).fillColor(INK);
        doc.text(fmtINR(line.total), cx + tc.w - 64, y + 5, { width: 64, align: "right" });
        doc.moveTo(M, y + rowH).lineTo(W - M, y + rowH).lineWidth(0.5).strokeColor(LINE).stroke();
        y += rowH;
      }

      // ===== Totals =====
      y += 10;
      const totalsX = W / 2 + 10;
      const rows: [string, string][] = [
        ["Taxable Value", fmtINR(inv.taxable)],
        ...(inv.isInterState
          ? ([["IGST", fmtINR(inv.igst)]] as [string, string][])
          : ([
              ["CGST", fmtINR(inv.cgst)],
              ["SGST", fmtINR(inv.sgst)],
            ] as [string, string][])),
      ];
      doc.font("body").fontSize(9);
      for (const [k, v] of rows) {
        doc.fillColor(MUTED).text(k, totalsX, y);
        doc.fillColor(INK).text(v, W - M - 90, y, { width: 90, align: "right" });
        y += 14;
      }
      // grand total band
      doc.rect(totalsX - 6, y, W - M - totalsX + 6, 22).fill(ACCENT);
      doc.font("bold").fontSize(10).fillColor("#ffffff").text("Grand Total", totalsX, y + 6);
      doc.text(fmtINR(inv.total), W - M - 90, y + 6, { width: 90, align: "right" });
      const yAfterTotals = y + 34;

      // Amount in words (left side of totals, aligned with the totals rows)
      doc.font("bold").fontSize(8).fillColor(MUTED).text("AMOUNT IN WORDS", M, y - (rows.length * 14) - 10);
      doc.font("body").fontSize(9).fillColor(INK).text(amountInWords(inv.total), M, y - (rows.length * 14) + 4, {
        width: W / 2 - M - 10,
      });

      // ===== QR section =====
      // UPI QR (left)
      const dueAmt = invoiceOutstanding(inv);
      const qrSize = 96;
      if (dueAmt > 0) {
        const upi = await generateUpiLink({
          upiId,
          payeeName: business.name,
          amountPaise: dueAmt,
          txnNote: inv.number,
          txnRef: inv.number,
        });
        const qrBuf = await qrPngBuffer(upi.link, qrSize + 64);
        const qrY = Math.min(yAfterTotals + 30, 620);
        doc.image(qrBuf, M, qrY, { width: qrSize, height: qrSize });
        doc.font("bold").fontSize(7.5).fillColor(INK).text("SCAN TO PAY (UPI)", M, qrY + qrSize + 4, {
          width: qrSize, align: "center",
        });
        doc.font("body").fontSize(7).fillColor(MUTED).text(`${fmtINR(dueAmt)} due`, M, qrY + qrSize + 15, {
          width: qrSize, align: "center",
        });
      }

      // IRN QR (right of UPI) — only when e-invoiced
      if (inv.irn) {
        const qrStr = buildInvoiceQRString({
          irn: inv.irn,
          ackNo: inv.irnAckNo,
          ackDt: inv.irnAckDt,
          invoiceNo: inv.number,
          invoiceDate: inv.date,
          sellerGstin: business.gstin,
          buyerGstin: party.gstin ?? "URP",
          totalValue: inv.total / 100,
          verificationUrl: `https://einvoice1.gst.gov.in/${inv.irn.slice(0, 8)}`,
        });
        const qrBuf = await qrPngBuffer(qrStr, qrSize + 64);
        const qrY = Math.min(yAfterTotals + 30, 620);
        doc.image(qrBuf, M + qrSize + 24, qrY, { width: qrSize, height: qrSize });
        doc.font("bold").fontSize(7.5).fillColor(INK).text("E-INVOICE QR", M + qrSize + 24, qrY + qrSize + 4, {
          width: qrSize, align: "center",
        });
        doc.font("body").fontSize(6.5).fillColor(MUTED).text(
          `IRN: ${inv.irn.slice(0, 20)}…\nAck ${inv.irnAckNo} · ${inv.irnAckDt?.slice(0, 10) ?? ""}`,
          M + qrSize + 24, qrY + qrSize + 15, { width: qrSize, align: "center" },
        );
      } else {
        // note about e-invoice eligibility
        const qrY = Math.min(yAfterTotals + 30, 620);
        doc.font("body").fontSize(7.5).fillColor(MUTED).text(
          "This invoice is e-invoice eligible.\nGenerate an IRN from the Sales module to\nattach the signed QR code.",
          M + qrSize + 24, qrY + 24, { width: 150 },
        );
      }

      // ===== Footer =====
      const fy = 766;
      doc.moveTo(M, fy).lineTo(W - M, fy).lineWidth(0.5).strokeColor(LINE).stroke();
      doc.font("body").fontSize(7.5).fillColor(MUTED);
      doc.text(
        `Payment terms: ${party.creditDays} days · Goods once sold will not be taken back · Subject to ${business.state} jurisdiction`,
        M, fy + 10, { width: W - 2 * M, align: "center" },
      );
      doc.text(
        "This is a computer-generated invoice generated by finOS.",
        M, fy + 22, { width: W - 2 * M, align: "center" },
      );

      doc.end();
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

function dueDateOf(inv: Invoice, party: Party): string {
  // Honour the stored due date when present; fall back to invoice date +
  // credit terms. (Snapshot parties carry creditDays=0, so the fallback alone
  // would wrongly show the invoice date.)
  const iso = inv.dueDate ?? (() => {
    const d = new Date(inv.date + "T00:00:00");
    d.setDate(d.getDate() + party.creditDays);
    return d.toISOString().slice(0, 10);
  })();
  return iso.split("-").reverse().join("/");
}
