import type { BusinessDate } from "../dates.js";
import { assertBusinessDate } from "../dates.js";
import { domainError } from "../errors.js";
import { Money, pow10, roundHalfUpDiv } from "../money/index.js";
import type { TaxStore } from "./store.js";
import type { SupplyType, TaxCalculation, TaxLine, TaxRuleVersion } from "./types.js";

export class TaxService {
  constructor(private readonly store: TaxStore) {}

  /** Determine GST supply type from seller and place-of-supply states. */
  determineSupplyType(sellerState: string, placeOfSupplyState: string): SupplyType {
    return sellerState === placeOfSupplyState ? "INTRASTATE" : "INTERSTATE";
  }

  ruleFor(
    businessId: string,
    taxCategoryId: string,
    supplyType: SupplyType,
    date: BusinessDate,
  ): TaxRuleVersion | undefined {
    assertBusinessDate(date, "date");
    const rules = this.store.listTaxRules(businessId);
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

  /**
   * Calculate tax on a taxable value using an effective rule. Components are
   * each rounded to paise with HALF_UP; the total is their sum.
   */
  calculate(taxableValue: Money, rule: TaxRuleVersion): TaxCalculation {
    const taxLines: TaxLine[] = rule.components.map((component) => ({
      component: component.code,
      rate: component.rate,
      amount: Money.fromPaise(
        roundHalfUpDiv(taxableValue.paise * component.rate.unscaled, pow10(component.rate.scale)),
      ),
    }));
    const totalTax = taxLines.reduce((sum, line) => sum.add(line.amount), Money.zero());
    return {
      taxableValue,
      taxLines,
      totalTax,
      total: taxableValue.add(totalTax),
    };
  }

  requireRule(
    businessId: string,
    taxCategoryId: string,
    supplyType: SupplyType,
    date: BusinessDate,
  ): TaxRuleVersion {
    const rule = this.ruleFor(businessId, taxCategoryId, supplyType, date);
    if (!rule) {
      throw domainError(
        "VALIDATION_ERROR",
        `No effective tax rule for category ${taxCategoryId} (${supplyType}) on ${date}`,
      );
    }
    return rule;
  }
}
