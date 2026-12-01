import type { BusinessDate, Instant } from "../dates.js";
import { accountingPeriodOf, assertBusinessDate } from "../dates.js";
import { domainError, validationError } from "../errors.js";
import { newId } from "../ids.js";
import type { LedgerStore } from "../ledger/store.js";
import { STANDARD_ACCOUNT_CODES } from "../ledger/chart.js";
import type { PartyStore } from "../parties/store.js";
import type { PaymentStore } from "../payments/store.js";
import type { SalesStore } from "../sales/store.js";
import type { PurchasingStore } from "../purchasing/store.js";
import { Money } from "../money/index.js";
import type { TaxStore } from "./store.js";
import type {
  DocumentTaxFact,
  GstControlReconciliation,
  GstRegister,
  GstRegisterRow,
  GstSnapshot,
  GstSnapshotKind,
  GstSummary,
  GstTaxBucket,
  GstUnresolvedFact,
  TaxComponentCode,
} from "./types.js";

export interface GstDeps {
  store: TaxStore &
    SalesStore &
    PurchasingStore &
    PartyStore &
    LedgerStore &
    Partial<Pick<PaymentStore, "listSettlements">>;
  clock: { now(): Instant };
}

interface BucketAccumulator {
  component: TaxComponentCode;
  rate: string;
  taxableValue: Money;
  taxAmount: Money;
  documents: Set<string>;
}

/**
 * GST preparation workpapers. These are preparation views over immutable
 * document tax facts, not filed returns. The ledger control accounts are
 * reconciled separately so a mismatch is visible instead of being hidden.
 */
export class GstService {
  constructor(private readonly deps: GstDeps) {}

  private get store(): GstDeps["store"] {
    return this.deps.store;
  }

  salesRegister(businessId: string, from: BusinessDate, to: BusinessDate): GstRegister {
    return this.register(businessId, from, to, ["INVOICE", "CREDIT_NOTE"]);
  }

  purchaseRegister(businessId: string, from: BusinessDate, to: BusinessDate): GstRegister {
    return this.register(businessId, from, to, ["BILL", "PURCHASE_RETURN", "SETTLEMENT"]);
  }

  /** GSTR-1 preparation: outward taxable supplies and credit notes. */
  gstr1(businessId: string, from: BusinessDate, to: BusinessDate): GstRegister {
    return this.salesRegister(businessId, from, to);
  }

  /** GSTR-3B preparation summary with ledger reconciliation. */
  gstr3b(businessId: string, from: BusinessDate, to: BusinessDate): GstSummary {
    this.assertPeriod(from, to);
    const generatedAt = this.deps.clock.now();
    const sales = this.salesRegister(businessId, from, to);
    const purchases = this.purchaseRegister(businessId, from, to);
    const netBuckets = netBucketsOf(sales.buckets, purchases.buckets);
    // Derive the payable from register totals, not from net buckets: legacy
    // unresolved facts are deliberately excluded from buckets but their tax is
    // still part of the period's totals.
    const netTaxPayable = sales.taxAmount.sub(purchases.taxAmount);
    const unresolved = [...sales.unresolved, ...purchases.unresolved];
    const limitations = [
      "Preparation only; no GSTR-1 or GSTR-3B filing or portal submission is performed.",
      "Input tax is recorded, not assessed for eligibility or matched to GSTR-2B.",
      "Coverage is limited to documents stored in finOS after the migration cutoff.",
      "A purchase invoice alone does not establish final input-tax credit entitlement.",
    ];
    const legacyUnresolved = unresolved.filter(
      (entry) => entry.reason === "LEGACY_DOCUMENT_TAX_LINES",
    ).length;
    const otherUnresolved = unresolved.length - legacyUnresolved;
    if (legacyUnresolved > 0) {
      limitations.push(
        `${legacyUnresolved} legacy tax fact(s) cannot prove a per-rate taxable base; their amounts are included in totals but excluded from rate buckets.`,
      );
    }
    if (otherUnresolved > 0) {
      limitations.push(
        `${otherUnresolved} recorded tax fact(s) (such as settlement fee tax) lack a GST rate or component breakdown; their recorded input tax is included in totals and reconciliation, excluded from rate buckets, and not assessed for ITC eligibility.`,
      );
    }
    return {
      businessId,
      from,
      to,
      generatedAt,
      outwardTaxableValue: sales.taxableValue,
      outwardTax: sales.taxAmount,
      inputTaxableValue: purchases.taxableValue,
      inputTax: purchases.taxAmount,
      netTaxPayable,
      outwardBuckets: sales.buckets,
      inputBuckets: purchases.buckets,
      netBuckets,
      reconciliation: this.reconcile(businessId, from, to, sales.taxAmount, purchases.taxAmount),
      unresolved,
      limitations,
    };
  }

  /**
   * Persist a reviewed preparation snapshot. Later source changes produce a
   * new snapshot; the old one is never rewritten.
   */
  createSnapshot(input: {
    businessId: string;
    kind: GstSnapshotKind;
    from: BusinessDate;
    to: BusinessDate;
    generatedBy?: string;
    review?: boolean;
  }): GstSnapshot {
    const periodKey = accountingPeriodOf(input.from);
    if (accountingPeriodOf(input.to) !== periodKey) {
      throw validationError("to", "A GST snapshot must cover a single calendar month");
    }
    const summary = this.gstr3b(input.businessId, input.from, input.to);
    const register =
      input.kind === "GSTR1"
        ? this.salesRegister(input.businessId, input.from, input.to)
        : this.purchaseRegister(input.businessId, input.from, input.to);
    const now = this.deps.clock.now();
    const snapshot: GstSnapshot = {
      id: newId("gst"),
      businessId: input.businessId,
      kind: input.kind,
      periodKey,
      from: input.from,
      to: input.to,
      status: input.review ? "REVIEWED" : "PREPARED",
      generatedAt: now,
      generatedBy: input.generatedBy,
      reviewedAt: input.review ? now : undefined,
      reviewedBy: input.review ? input.generatedBy : undefined,
      taxableValue:
        input.kind === "GSTR1" ? summary.outwardTaxableValue : register.taxableValue,
      taxAmount: input.kind === "GSTR1" ? summary.outwardTax : register.taxAmount,
      netTaxPayable: summary.netTaxPayable,
      buckets: input.kind === "GSTR1" ? summary.outwardBuckets : summary.inputBuckets,
      documentIds: [...new Set(register.rows.map((r) => r.documentId))].sort(),
      unresolved: input.kind === "GSTR1" ? register.unresolved : summary.unresolved,
      calculationVersion: "SOURCE_FACT_V2",
    };
    this.store.insertGstSnapshot(snapshot);
    return snapshot;
  }

  reviewSnapshot(businessId: string, snapshotId: string, reviewer: string): GstSnapshot {
    const snapshot = this.store.getGstSnapshot(businessId, snapshotId);
    if (!snapshot) throw domainError("NOT_FOUND", `GST snapshot ${snapshotId} not found`);
    if (snapshot.status === "REVIEWED") return snapshot;
    const reviewed: GstSnapshot = {
      ...snapshot,
      status: "REVIEWED",
      reviewedAt: this.deps.clock.now(),
      reviewedBy: reviewer,
    };
    this.store.updateGstSnapshot(reviewed);
    return reviewed;
  }

  listSnapshots(businessId: string, periodKey?: string): GstSnapshot[] {
    return this.store
      .listGstSnapshots(businessId)
      .filter((s) => periodKey === undefined || s.periodKey === periodKey)
      .sort((a, b) => (a.generatedAt < b.generatedAt ? 1 : a.generatedAt > b.generatedAt ? -1 : 0));
  }

  private register(
    businessId: string,
    from: BusinessDate,
    to: BusinessDate,
    types: DocumentTaxFact["documentType"][],
  ): GstRegister {
    this.assertPeriod(from, to);
    const facts = this.store
      .listTaxFacts(businessId)
      .filter(
        (f) =>
          types.includes(f.documentType) &&
          f.documentDate >= from &&
          f.documentDate <= to,
      )
      .sort((a, b) =>
        a.documentDate < b.documentDate ? -1 : a.documentDate > b.documentDate ? 1 : 0,
      );
    const rows = consolidateRegisterRows(facts.map((fact) => this.toRow(fact)));
    const taxableValue = rows.reduce((sum, r) => sum.add(r.taxableValue), Money.zero());
    const taxAmount = rows.reduce((sum, r) => sum.add(r.taxAmount), Money.zero());
    const { buckets, unresolved } = attributeFacts(facts);
    return {
      businessId,
      from,
      to,
      rows,
      taxableValue,
      taxAmount,
      buckets,
      unresolved,
    };
  }

  private toRow(fact: DocumentTaxFact): GstRegisterRow {
    const party = fact.partyId ? this.store.getParty(fact.businessId, fact.partyId) : undefined;
    const taxAmount = fact.taxLines.reduce((sum, line) => sum.add(line.amount), Money.zero());
    return {
      documentType: fact.documentType,
      documentId: fact.documentId,
      documentNumber: this.documentNumber(fact),
      documentDate: fact.documentDate,
      partyId: fact.partyId,
      partyName: party?.name,
      partyGstin: fact.partyGstin ?? party?.gstin,
      supplyType: fact.supplyType,
      placeOfSupplyState: fact.placeOfSupplyState,
      hsn: fact.hsn,
      taxableValue: fact.taxableValue,
      taxLines: fact.taxLines,
      taxAmount,
      documentTotal: fact.taxableValue.add(taxAmount),
    };
  }

  private documentNumber(fact: DocumentTaxFact): string | undefined {
    switch (fact.documentType) {
      case "INVOICE":
        return this.store.getInvoice(fact.businessId, fact.documentId)?.number;
      case "CREDIT_NOTE":
        return this.store.getCreditNote(fact.businessId, fact.documentId)?.number;
      case "BILL":
        return this.store.getBill(fact.businessId, fact.documentId)?.number;
      case "PURCHASE_RETURN":
        return this.store.getPurchaseReturn(fact.businessId, fact.documentId)?.number;
      case "SETTLEMENT": {
        const settlement = this.store
          .listSettlements?.(fact.businessId)
          .find((s) => s.id === fact.documentId);
        return settlement?.reference ?? settlement?.id;
      }
      default:
        return undefined;
    }
  }

  private reconcile(
    businessId: string,
    from: BusinessDate,
    to: BusinessDate,
    outputTaxWorkpaper: Money,
    inputTaxWorkpaper: Money,
  ): GstControlReconciliation {
    const lines = this.store
      .listJournalLines(businessId)
      .filter((line) => line.effectiveDate >= from && line.effectiveDate <= to);
    const outputTaxLedger = lines
      .filter((line) => line.account === STANDARD_ACCOUNT_CODES.OUTPUT_GST)
      .reduce((sum, line) => sum.add(line.credit).sub(line.debit), Money.zero());
    const inputTaxLedger = lines
      .filter((line) => line.account === STANDARD_ACCOUNT_CODES.INPUT_GST)
      .reduce((sum, line) => sum.add(line.debit).sub(line.credit), Money.zero());
    const outputVariance = outputTaxLedger.sub(outputTaxWorkpaper);
    const inputVariance = inputTaxLedger.sub(inputTaxWorkpaper);
    return {
      outputTaxWorkpaper,
      outputTaxLedger,
      outputVariance,
      inputTaxWorkpaper,
      inputTaxLedger,
      inputVariance,
      balanced: outputVariance.isZero() && inputVariance.isZero(),
    };
  }

  private assertPeriod(from: BusinessDate, to: BusinessDate): void {
    assertBusinessDate(from, "from");
    assertBusinessDate(to, "to");
    if (from > to) throw validationError("from", "Report start date must not be after the end date");
  }
}

/**
 * A GST register row is HSN-granular. Both adapters preserve source facts;
 * consolidate only for display, keeping rate attribution on the source facts.
 */
function consolidateRegisterRows(rows: GstRegisterRow[]): GstRegisterRow[] {
  const byIdentity = new Map<string, GstRegisterRow>();
  for (const row of rows) {
    const key = `${row.documentType}:${row.documentId}:${row.hsn}`;
    const current = byIdentity.get(key);
    if (!current) {
      byIdentity.set(key, {
        ...row,
        taxLines: row.taxLines.map((line) => ({ ...line })),
      });
      continue;
    }

    current.taxableValue = current.taxableValue.add(row.taxableValue);
    current.taxAmount = current.taxAmount.add(row.taxAmount);
    current.documentTotal = current.documentTotal.add(row.documentTotal);
    for (const line of row.taxLines) {
      const existing = current.taxLines.find(
        (candidate) =>
          candidate.component === line.component &&
          candidate.rate.toString() === line.rate.toString(),
      );
      if (existing) existing.amount = existing.amount.add(line.amount);
      else current.taxLines.push({ ...line });
    }
  }
  return [...byIdentity.values()];
}

/**
 * Attribute taxable base from the source facts themselves, before display
 * consolidation. A document+HSN row may merge several source facts at
 * different rates; using the consolidated row would credit every rate bucket
 * with the whole HSN base. Legacy facts whose per-rate base cannot be proven
 * stay in the register totals but are reported as unresolved instead of being
 * split by guesswork.
 */
function attributeFacts(facts: DocumentTaxFact[]): {
  buckets: GstTaxBucket[];
  unresolved: GstUnresolvedFact[];
} {
  const buckets = new Map<string, BucketAccumulator>();
  const unresolved: GstUnresolvedFact[] = [];
  for (const fact of facts) {
    // Settlement fee tax is a recorded Input GST debit with no catalogue rule
    // or taxable base. Derive the reason from the document kind so it survives
    // hydration from the append-only fact table (which has no reason column).
    const unresolvedReason =
      fact.unresolvedReason ??
      (fact.documentType === "SETTLEMENT" ? "SETTLEMENT_FEE_TAX_NO_RULE" : undefined);
    if (unresolvedReason !== undefined) {
      unresolved.push({
        documentType: fact.documentType,
        documentId: fact.documentId,
        hsn: fact.hsn,
        reason: unresolvedReason,
        taxableValue: fact.taxableValue,
        taxAmount: fact.taxLines.reduce((sum, line) => sum.add(line.amount), Money.zero()),
      });
      continue;
    }
    for (const taxLine of fact.taxLines) {
      const key = `${taxLine.component}:${taxLine.rate.toString()}`;
      const bucket = buckets.get(key) ?? {
        component: taxLine.component,
        rate: taxLine.rate.toString(),
        taxableValue: Money.zero(),
        taxAmount: Money.zero(),
        documents: new Set<string>(),
      };
      bucket.taxableValue = bucket.taxableValue.add(fact.taxableValue);
      bucket.taxAmount = bucket.taxAmount.add(taxLine.amount);
      bucket.documents.add(fact.documentId);
      buckets.set(key, bucket);
    }
  }
  return {
    buckets: [...buckets.values()]
      .map((b) => ({
        component: b.component,
        rate: b.rate,
        taxableValue: b.taxableValue,
        taxAmount: b.taxAmount,
        documentCount: b.documents.size,
      }))
      .sort(compareBuckets),
    unresolved,
  };
}

function compareBuckets(a: GstTaxBucket, b: GstTaxBucket): number {
  return a.component === b.component
    ? a.rate < b.rate
      ? -1
      : a.rate > b.rate
        ? 1
        : 0
    : a.component < b.component
      ? -1
      : 1;
}

function netBucketsOf(outward: GstTaxBucket[], input: GstTaxBucket[]): GstTaxBucket[] {
  const byKey = new Map<string, GstTaxBucket>();
  for (const bucket of outward) {
    const key = `${bucket.component}:${bucket.rate}`;
    byKey.set(key, { ...bucket });
  }
  for (const bucket of input) {
    const key = `${bucket.component}:${bucket.rate}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.taxableValue = existing.taxableValue.sub(bucket.taxableValue);
      existing.taxAmount = existing.taxAmount.sub(bucket.taxAmount);
    } else {
      byKey.set(key, {
        ...bucket,
        taxableValue: bucket.taxableValue.negate(),
        taxAmount: bucket.taxAmount.negate(),
      });
    }
  }
  return [...byKey.values()].sort((a, b) =>
    a.component === b.component ? (a.rate < b.rate ? -1 : 1) : a.component < b.component ? -1 : 1,
  );
}
