import type { BusinessDate, Instant } from "../dates.js";
import type { BusinessId } from "../ids.js";
import type { Decimal, Money } from "../money/index.js";

export type SupplyType = "INTRASTATE" | "INTERSTATE";

export type TaxComponentCode = "CGST" | "SGST" | "IGST" | "CESS";

export interface TaxComponent {
  code: TaxComponentCode;
  /** Fraction of taxable value, e.g. 0.09 for 9%. Stored at scale 6. */
  rate: Decimal;
  /** Marks a component as input-tax eligible for purchases. */
  inputEligible?: boolean;
}

export interface TaxRuleVersion {
  id: string;
  businessId: BusinessId;
  taxCategoryId: string;
  supplyType: SupplyType;
  effectiveFrom: BusinessDate;
  effectiveTo?: BusinessDate;
  components: TaxComponent[];
  /** Source of the rule for audit (e.g. "CA fixture v3"). */
  sourceNote?: string;
}

export interface TaxLine {
  component: TaxComponentCode;
  rate: Decimal;
  amount: Money;
}

export interface TaxCalculation {
  /** Taxable value after discounts, before tax. */
  taxableValue: Money;
  taxLines: TaxLine[];
  totalTax: Money;
  /** taxable + total tax. */
  total: Money;
}

export interface GstTaxBucket {
  component: TaxComponentCode;
  /** Rate as a fixed-scale decimal string (e.g. "0.09"). */
  rate: string;
  taxableValue: Money;
  taxAmount: Money;
  documentCount: number;
}

export interface GstRegisterRow {
  documentType: DocumentTaxFact["documentType"];
  documentId: string;
  documentNumber?: string;
  documentDate: BusinessDate;
  partyId?: string;
  partyName?: string;
  partyGstin?: string;
  supplyType: SupplyType;
  placeOfSupplyState: string;
  hsn: string;
  taxableValue: Money;
  taxLines: TaxLine[];
  taxAmount: Money;
  documentTotal: Money;
}

/**
 * Evidence that a source fact could not be attributed to an exact rate base.
 * Legacy `document_tax_lines` rows merged source facts by document + HSN and
 * kept only the first rate, so a per-rate split cannot be reconstructed. These
 * amounts stay in the register totals but are deliberately excluded from the
 * rate buckets instead of guessing a split.
 */
export interface GstUnresolvedFact {
  documentType: DocumentTaxFact["documentType"];
  documentId: string;
  hsn: string;
  reason: string;
  taxableValue: Money;
  taxAmount: Money;
}

export interface GstRegister {
  businessId: BusinessId;
  from: BusinessDate;
  to: BusinessDate;
  rows: GstRegisterRow[];
  taxableValue: Money;
  taxAmount: Money;
  buckets: GstTaxBucket[];
  unresolved: GstUnresolvedFact[];
}

export interface GstControlReconciliation {
  outputTaxWorkpaper: Money;
  outputTaxLedger: Money;
  outputVariance: Money;
  inputTaxWorkpaper: Money;
  inputTaxLedger: Money;
  inputVariance: Money;
  balanced: boolean;
}

export interface GstSummary {
  businessId: BusinessId;
  from: BusinessDate;
  to: BusinessDate;
  generatedAt: Instant;
  outwardTaxableValue: Money;
  outwardTax: Money;
  inputTaxableValue: Money;
  inputTax: Money;
  netTaxPayable: Money;
  outwardBuckets: GstTaxBucket[];
  inputBuckets: GstTaxBucket[];
  netBuckets: GstTaxBucket[];
  reconciliation: GstControlReconciliation;
  unresolved: GstUnresolvedFact[];
  limitations: string[];
}

export type GstSnapshotKind = "GSTR1" | "GSTR3B";

export interface GstSnapshot {
  id: string;
  businessId: BusinessId;
  kind: GstSnapshotKind;
  periodKey: string;
  from: BusinessDate;
  to: BusinessDate;
  status: "PREPARED" | "REVIEWED";
  generatedAt: Instant;
  generatedBy?: string;
  reviewedAt?: Instant;
  reviewedBy?: string;
  taxableValue: Money;
  taxAmount: Money;
  netTaxPayable: Money;
  buckets: GstTaxBucket[];
  documentIds: string[];
  /**
   * Unresolved legacy evidence included in the totals but excluded from
   * buckets. Optional because snapshots prepared before the source-fact fix do
   * not carry it; those snapshots are never rewritten.
   */
  unresolved?: GstUnresolvedFact[];
  /**
   * Attribution algorithm used to prepare this snapshot. Absent on snapshots
   * created before source-fact attribution existed.
   */
  calculationVersion?: "SOURCE_FACT_V2";
}

export interface DocumentTaxFact {
  businessId: BusinessId;
  /**
   * Stable source-fact identity, assigned by the store before the fact enters
   * the change log. Postgres stores one append-only row per identity so source
   * attribution survives hydration; legacy hydrated facts have no identity.
   */
  id?: string;
  /**
   * Supported document kinds. Credit notes and purchase returns carry
   * negative taxable/tax amounts so a period register is a simple sum.
   * Settlements record fee tax debited to Input GST without a catalogue rule.
   */
  documentType: "INVOICE" | "CREDIT_NOTE" | "BILL" | "PURCHASE_RETURN" | "SETTLEMENT";
  documentId: string;
  /** Business date of the source document, not the posting timestamp. */
  documentDate: BusinessDate;
  ruleId?: string;
  supplyType: SupplyType;
  placeOfSupplyState: string;
  /** Counterparty identity at document time, when known. */
  partyId?: string;
  partyGstin?: string;
  hsn: string;
  taxableValue: Money;
  taxLines: TaxLine[];
  /**
   * Set only when the fact was hydrated from the legacy
   * `document_tax_lines` table. That table merged source lines by document +
   * HSN and kept the first rate, so an exact per-rate base cannot be proven.
   */
  unresolvedReason?: string;
}
