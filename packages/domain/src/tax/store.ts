import type { BusinessDate } from "../dates.js";
import type { BusinessId } from "../ids.js";
import type { DocumentTaxFact, GstSnapshot, SupplyType, TaxRuleVersion } from "./types.js";

export interface TaxStore {
  listTaxRules(businessId: BusinessId): TaxRuleVersion[];
  getTaxRule(businessId: BusinessId, id: string): TaxRuleVersion | undefined;
  insertTaxRule(rule: TaxRuleVersion): void;

  listTaxFacts(businessId: BusinessId): DocumentTaxFact[];
  insertTaxFact(fact: DocumentTaxFact): void;

  listGstSnapshots(businessId: BusinessId): GstSnapshot[];
  getGstSnapshot(businessId: BusinessId, id: string): GstSnapshot | undefined;
  insertGstSnapshot(snapshot: GstSnapshot): void;
  updateGstSnapshot(snapshot: GstSnapshot): void;
}

export function effectiveRuleFor(
  rules: TaxRuleVersion[],
  taxCategoryId: string,
  supplyType: SupplyType,
  date: BusinessDate,
): TaxRuleVersion | undefined {
  const candidates = rules
    .filter(
      (r) =>
        r.taxCategoryId === taxCategoryId &&
        r.supplyType === supplyType &&
        r.effectiveFrom <= date &&
        (r.effectiveTo === undefined || r.effectiveTo >= date),
    )
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : a.effectiveFrom > b.effectiveFrom ? -1 : 0));
  return candidates[0];
}
