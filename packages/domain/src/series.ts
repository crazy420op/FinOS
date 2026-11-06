import type { DocumentSeries } from "./sales/types.js";
import type { BusinessId } from "./ids.js";
import { newId } from "./ids.js";
import { financialYearOf } from "./dates.js";
import type { SalesStore } from "./sales/store.js";
import type { BusinessDate } from "./dates.js";

const DEFAULT_PREFIX: Record<DocumentSeries["documentType"], string> = {
  INVOICE: "INV/",
  CREDIT_NOTE: "CN/",
  PURCHASE_ORDER: "PO/",
  BILL: "BILL/",
  PURCHASE_RETURN: "PR/",
};

type SeriesStore = Pick<SalesStore, "listSeries" | "upsertSeries">;

/**
 * Allocate the next number for a document type in the Indian financial year.
 * The number embeds the financial year so numbers never repeat across years.
 * PostgreSQL performs the same operation under a row lock; the port keeps the
 * allocation inside the caller's transaction.
 */
export function allocateDocumentNumber(
  store: SeriesStore,
  businessId: BusinessId,
  documentType: DocumentSeries["documentType"],
  date: BusinessDate,
): { series: DocumentSeries; number: string } {
  const financialYear = financialYearOf(date).label;
  let series = store
    .listSeries(businessId)
    .find((s) => s.documentType === documentType && s.financialYear === financialYear);
  if (!series) {
    series = {
      id: newId("ser"),
      businessId,
      documentType,
      prefix: DEFAULT_PREFIX[documentType],
      nextNumber: 1,
      financialYear,
    };
  }
  const number = `${series.prefix}${String(series.nextNumber).padStart(4, "0")}`;
  store.upsertSeries({ ...series, nextNumber: series.nextNumber + 1 });
  return { series, number };
}

/** Backwards-compatible financial-year label (e.g. "FY26-27"). */
export function financialYearLabel(periodKey: string): string {
  const year = Number(periodKey.slice(0, 4));
  const month = Number(periodKey.slice(5, 7));
  const startYear = month >= 4 ? year : year - 1;
  return `FY${String(startYear).slice(2)}-${String(startYear + 1).slice(2)}`;
}
