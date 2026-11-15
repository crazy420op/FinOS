import {
  Decimal,
  Money,
  CATALOGUE_SCALE,
  MemoryStore,
  type MemoryState,
  type Item,
  type Party,
  type Invoice,
  type Bill,
  type StockMovement,
  type BillPayment,
  type Receipt,
  type Allocation,
  type TaxRuleVersion,
  type TaxCategory,
  type StockLocation,
  type Account,
  type CreditNote,
  type PurchaseReturn,
  type SupplierAdjustment,
  type Journal,
} from "@finos/domain";
import type { Workspace } from "./workspace";
import type { BusinessView } from "./auth";

/**
 * Synthetic fixture options for uiSnapshot benchmarking and equivalence verification.
 *
 * NOTE ON WORKLOAD LIMITATIONS:
 * These synthetic fixtures scale document counts (invoices, bills, movements, journals,
 * credit notes, returns, allocations) proportionally to measure transformation throughput
 * and algorithm scaling. However, they do NOT represent full production realism:
 * - Access patterns in production exhibit skewed Pareto distributions (hot items/parties).
 * - Real workloads include database RLS overhead, network serialization, and disk I/O.
 * - Cache tiering, garbage collection pressure under multi-tenant load, and live DB concurrency
 *   are not captured here.
 * Results from these fixtures provide valid algorithmic complexity comparisons, not direct
 * production latency guarantees.
 */
export interface FixtureOptions {
  itemCount: number;
  partyCount: number;
  invoiceCount: number;
  billCount: number;
  movementCount: number;
  billPaymentCount: number;
  receiptCount: number;
  allocationCount: number;
  taxCategoryCount: number;
  linesPerInvoice: number;
  linesPerBill: number;
  creditNoteCount?: number;
  purchaseReturnCount?: number;
  supplierAdjustmentCount?: number;
  journalCount?: number;
}

export const SMALL_FIXTURE_OPTIONS: FixtureOptions = {
  itemCount: 25,
  partyCount: 15,
  invoiceCount: 40,
  billCount: 30,
  movementCount: 60,
  billPaymentCount: 30,
  receiptCount: 35,
  allocationCount: 50,
  taxCategoryCount: 4,
  linesPerInvoice: 3,
  linesPerBill: 3,
  creditNoteCount: 8,
  purchaseReturnCount: 6,
  supplierAdjustmentCount: 6,
  journalCount: 20,
};

export const LARGE_FIXTURE_OPTIONS: FixtureOptions = {
  itemCount: 500,
  partyCount: 150,
  invoiceCount: 800,
  billCount: 400,
  movementCount: 2000,
  billPaymentCount: 600,
  receiptCount: 700,
  allocationCount: 1200,
  taxCategoryCount: 10,
  linesPerInvoice: 4,
  linesPerBill: 4,
  creditNoteCount: 120,
  purchaseReturnCount: 80,
  supplierAdjustmentCount: 60,
  journalCount: 300,
};

export function createSyntheticBusiness(): BusinessView {
  return {
    id: "biz-bench-1",
    name: "FinOS Benchmark Pvt Ltd",
    legalName: "FinOS Benchmark Enterprise Private Limited",
    stateCode: "27",
    address: "Benchmark Tower, Floor 4, BKC, Bandra East",
    city: "Mumbai",
    state: "Maharashtra",
    placeOfSupply: "27",
    upiId: "benchmark@okhdfcbank",
    gstin: "27AABCU9603R1ZM",
    financialYearStartMonth: 4,
  };
}

export function createSyntheticState(
  options: FixtureOptions,
  businessId: string = "biz-bench-1"
): MemoryState {
  const now = new Date("2026-11-14T10:00:00.000Z");

  // 1. Tax Categories and Tax Rules
  const taxCategories: TaxCategory[] = [];
  const taxRules: TaxRuleVersion[] = [];

  for (let c = 1; c <= options.taxCategoryCount; c++) {
    const catId = `cat-${c}`;
    taxCategories.push({
      id: catId,
      businessId,
      name: `Tax Category ${c}`,
    });

    // Multiple rules per category (past active, older active, future, inter-state, expired)
    for (let r = 1; r <= 3; r++) {
      const isPast = r === 1;
      const isCurrent = r === 2;
      const effectiveFrom = isPast ? "2024-01-01" : isCurrent ? "2025-01-01" : "2028-01-01";
      const effectiveTo = isPast ? "2024-12-31" : undefined;
      const rateFraction = (0.05 * c).toFixed(4);

      taxRules.push({
        id: `rule-${c}-${r}`,
        businessId,
        taxCategoryId: catId,
        supplyType: "INTRASTATE",
        effectiveFrom,
        effectiveTo,
        components: [
          {
            code: "CGST",
            rate: Decimal.fromString(rateFraction, CATALOGUE_SCALE),
          },
          {
            code: "SGST",
            rate: Decimal.fromString(rateFraction, CATALOGUE_SCALE),
          },
        ],
      });
    }
  }

  // 2. Items
  const items: Item[] = [];
  for (let i = 1; i <= options.itemCount; i++) {
    const catId = `cat-${(i % options.taxCategoryCount) + 1}`;
    items.push({
      id: `item-${i}`,
      businessId,
      sku: `SKU-${String(i).padStart(5, "0")}`,
      name: `Item Benchmark ${i}`,
      hsn: `8471${(i % 10).toString()}`,
      baseUnit: "NOS",
      taxCategoryId: catId,
      reorderLevel: 10,
      active: true,
      version: 1,
    });
  }

  // 3. Parties
  const parties: Party[] = [];
  for (let p = 1; p <= options.partyCount; p++) {
    const isCustomer = p % 2 === 1;
    parties.push({
      id: `party-${p}`,
      businessId,
      name: `Party Benchmark ${p}`,
      kind: isCustomer ? "CUSTOMER" : "SUPPLIER",
      gstin: `27AABCU${String(p).padStart(4, "0")}A1Z${p % 9}`,
      creditDays: 30,
      active: true,
      version: 1,
      createdAt: now.toISOString().slice(0, 10),
      updatedAt: now.toISOString().slice(0, 10),
      addresses: [
        {
          line1: `${p} Business Rd`,
          city: "Mumbai",
          stateCode: "27",
          pincode: "400001",
        },
      ],
    });
  }

  // 4. Invoices (mix of POSTED, DRAFT, CANCELLED)
  const invoices: Invoice[] = [];
  for (let inv = 1; inv <= options.invoiceCount; inv++) {
    const status = inv % 5 === 0 ? "DRAFT" : inv % 11 === 0 ? "CANCELLED" : "POSTED";
    const buyerPartyId = `party-${(inv % options.partyCount) + 1}`;
    const lines: Invoice["lines"] = [];

    for (let l = 1; l <= options.linesPerInvoice; l++) {
      const itemIndex = ((inv + l) % options.itemCount) + 1;
      const itemId = `item-${itemIndex}`;
      const qtyVal = ((inv % 10) + 1).toString();
      const unitPricePaise = BigInt(((inv * 100) % 50000) + 500);
      const taxablePaise = unitPricePaise * BigInt(qtyVal);
      const taxPaise = (taxablePaise * BigInt(18)) / BigInt(100);

      lines.push({
        id: `inv-line-${inv}-${l}`,
        itemId,
        description: `Line item ${l} for invoice ${inv}`,
        hsn: "847130",
        quantity: Decimal.fromString(qtyVal, CATALOGUE_SCALE),
        unit: "NOS",
        unitPrice: Decimal.fromString((Number(unitPricePaise) / 100).toFixed(2), CATALOGUE_SCALE),
        discountRate: Decimal.zero(CATALOGUE_SCALE),
        taxableValue: Money.fromPaise(taxablePaise),
        taxLines: [
          {
            component: "CGST" as const,
            rate: Decimal.fromString("0.09", CATALOGUE_SCALE),
            amount: Money.fromPaise(taxPaise / BigInt(2)),
          },
          {
            component: "SGST" as const,
            rate: Decimal.fromString("0.09", CATALOGUE_SCALE),
            amount: Money.fromPaise(taxPaise / BigInt(2)),
          },
        ],
        taxAmount: Money.fromPaise(taxPaise),
        lineTotal: Money.fromPaise(taxablePaise + taxPaise),
        cogs: Money.fromPaise((taxablePaise * BigInt(60)) / BigInt(100)),
      });
    }

    invoices.push({
      id: `inv-${inv}`,
      businessId,
      number: `INV-2026-${String(inv).padStart(5, "0")}`,
      seriesId: "series-1",
      buyerPartyId,
      invoiceDate: "2026-11-01",
      dueDate: "2026-12-01",
      status: status as any,
      supplyType: "INTRASTATE",
      placeOfSupply: "27",
      lines,
      totals: {
        taxable: Money.fromPaise(BigInt(10000)),
        tax: Money.fromPaise(BigInt(1800)),
        total: Money.fromPaise(BigInt(11800)),
      },
      journalIds: [],
      version: 1,
      createdAt: now.toISOString(),
      postedAt: status === "POSTED" ? now.toISOString() : undefined,
    });
  }

  // 5. Bills
  const bills: Bill[] = [];
  for (let b = 1; b <= options.billCount; b++) {
    const supplierPartyId = `party-${(b % options.partyCount) + 1}`;
    const lines: Bill["lines"] = [];

    for (let l = 1; l <= options.linesPerBill; l++) {
      const itemIndex = ((b * 2 + l) % options.itemCount) + 1;
      const itemId = `item-${itemIndex}`;
      const qtyVal = ((b % 5) + 1).toString();
      const unitPricePaise = BigInt(((b * 80) % 40000) + 300);
      const taxablePaise = unitPricePaise * BigInt(qtyVal);
      const taxPaise = (taxablePaise * BigInt(18)) / BigInt(100);

      lines.push({
        id: `bill-line-${b}-${l}`,
        itemId,
        taxCategoryId: "cat-1",
        description: `Bill line ${l} for bill ${b}`,
        hsn: "847130",
        quantity: Decimal.fromString(qtyVal, CATALOGUE_SCALE),
        unitPrice: Decimal.fromString((Number(unitPricePaise) / 100).toFixed(2), CATALOGUE_SCALE),
        discountRate: Decimal.zero(CATALOGUE_SCALE),
        taxableValue: Money.fromPaise(taxablePaise),
        taxLines: [
          {
            component: "CGST" as const,
            rate: Decimal.fromString("0.09", CATALOGUE_SCALE),
            amount: Money.fromPaise(taxPaise / BigInt(2)),
          },
          {
            component: "SGST" as const,
            rate: Decimal.fromString("0.09", CATALOGUE_SCALE),
            amount: Money.fromPaise(taxPaise / BigInt(2)),
          },
        ],
        taxAmount: Money.fromPaise(taxPaise),
        lineTotal: Money.fromPaise(taxablePaise + taxPaise),
      });
    }

    bills.push({
      id: `bill-${b}`,
      businessId,
      number: `BILL-2026-${String(b).padStart(5, "0")}`,
      supplierPartyId,
      supplierRef: `REF-${b}`,
      billDate: "2026-10-15",
      status: "POSTED" as const,
      supplyType: "INTRASTATE",
      journalIds: [],
      lines,
      totals: {
        taxable: Money.fromPaise(BigInt(8000)),
        tax: Money.fromPaise(BigInt(1440)),
        total: Money.fromPaise(BigInt(9440)),
      },
      createdAt: now.toISOString(),
      postedAt: now.toISOString(),
    });
  }

  // 6. Credit Notes (scaled proportionally)
  const creditNoteCount = options.creditNoteCount ?? 1;
  const creditNotes: CreditNote[] = [];
  for (let cn = 1; cn <= creditNoteCount; cn++) {
    const invIndex = (cn % options.invoiceCount) + 1;
    const isPosted = cn % 4 !== 0;
    creditNotes.push({
      id: `cn-${cn}`,
      businessId,
      invoiceId: `inv-${invIndex}`,
      buyerPartyId: `party-${(cn % options.partyCount) + 1}`,
      number: `CN-2026-${String(cn).padStart(4, "0")}`,
      reason: `Goods returned discrepancy ${cn}`,
      status: isPosted ? "POSTED" : "CANCELLED",
      businessDate: "2026-11-08",
      journalIds: [],
      lines: [
        {
          id: `cn-line-${cn}-1`,
          invoiceLineId: `inv-line-${invIndex}-1`,
          itemId: `item-${(cn % options.itemCount) + 1}`,
          description: `Returned item ${cn}`,
          hsn: "8471",
          quantity: Decimal.fromString("1", CATALOGUE_SCALE),
          unit: "NOS",
          unitPrice: Decimal.fromString("10", CATALOGUE_SCALE),
          discountRate: Decimal.zero(CATALOGUE_SCALE),
          taxableValue: Money.fromPaise(BigInt(1000 + cn * 10)),
          taxLines: [],
          taxAmount: Money.zero(),
          lineTotal: Money.fromPaise(BigInt(1000 + cn * 10)),
        },
      ],
      totals: {
        taxable: Money.fromPaise(BigInt(1000 + cn * 10)),
        tax: Money.fromPaise(BigInt(180)),
        total: Money.fromPaise(BigInt(1180 + cn * 10)),
      },
      createdAt: now.toISOString(),
    });
  }

  // 7. Purchase Returns (scaled proportionally)
  const purchaseReturnCount = options.purchaseReturnCount ?? 1;
  const purchaseReturns: PurchaseReturn[] = [];
  for (let pr = 1; pr <= purchaseReturnCount; pr++) {
    const billIndex = (pr % options.billCount) + 1;
    purchaseReturns.push({
      id: `pr-${pr}`,
      businessId,
      billId: `bill-${billIndex}`,
      supplierPartyId: `party-${(pr % options.partyCount) + 1}`,
      number: `PR-2026-${String(pr).padStart(4, "0")}`,
      reason: `Defective batch ${pr}`,
      businessDate: "2026-10-20",
      taxableValue: Money.fromPaise(BigInt(800 + pr * 10)),
      taxAmount: Money.fromPaise(BigInt(144)),
      total: Money.fromPaise(BigInt(944 + pr * 10)),
      journalId: `j-pr-${pr}`,
      lines: [],
      inventoryValue: Money.zero(),
      postedAt: now.toISOString(),
    });
  }

  // 8. Supplier Adjustments (scaled proportionally)
  const supplierAdjustmentCount = options.supplierAdjustmentCount ?? 1;
  const supplierAdjustments: SupplierAdjustment[] = [];
  for (let sa = 1; sa <= supplierAdjustmentCount; sa++) {
    supplierAdjustments.push({
      id: `sa-${sa}`,
      businessId,
      number: `SA-2026-${String(sa).padStart(4, "0")}`,
      kind: sa % 2 === 0 ? "DEBIT_NOTE" : "CREDIT_NOTE",
      supplierPartyId: `party-${(sa % options.partyCount) + 1}`,
      reason: `Price discrepancy correction ${sa}`,
      amount: Money.fromPaise(BigInt(500 + sa * 20)),
      inputTaxAdjustment: Money.fromPaise(BigInt(90)),
      journalId: `j-sa-${sa}`,
      postedAt: now.toISOString(),
    });
  }

  // 9. Stock Movements (opening stock, purchase receipts, sales issues, returns)
  const movements: StockMovement[] = [];
  for (let m = 1; m <= options.movementCount; m++) {
    const itemIndex = (m % options.itemCount) + 1;
    const itemId = `item-${itemIndex}`;
    const isOpening = m <= options.itemCount * 2;
    let kind: StockMovement["source"]["kind"];
    let refSourceId: string;

    if (isOpening) {
      kind = "OPENING_STOCK";
      refSourceId = `opening-${m}`;
    } else if (m % 10 === 0 && purchaseReturns.length > 0) {
      kind = "PURCHASE_RETURN";
      refSourceId = purchaseReturns[(m % purchaseReturns.length)].id;
    } else if (m % 7 === 0 && creditNotes.length > 0) {
      kind = "SALES_RETURN";
      refSourceId = creditNotes[(m % creditNotes.length)].id;
    } else if (m % 3 === 0) {
      kind = "PURCHASE_RECEIPT";
      refSourceId = `doc-${m}`;
    } else {
      kind = "SALE_ISSUE";
      refSourceId = `doc-${m}`;
    }

    const qtyNum = (m % 10) + 1;
    const valuePaise = BigInt(qtyNum * 5000);

    movements.push({
      id: `mov-${m}`,
      businessId,
      itemId,
      locationId: "loc-1",
      businessDate: isOpening ? "2026-04-01" : `2026-11-${String((m % 28) + 1).padStart(2, "0")}`,
      quantity: Decimal.fromString(qtyNum.toString(), CATALOGUE_SCALE),
      value: Money.fromPaise(valuePaise),
      source: {
        kind,
        id: refSourceId,
        action: "RECORDED",
      },
    });
  }

  // 10. Bill Payments
  const billPayments: BillPayment[] = [];
  for (let bp = 1; bp <= options.billPaymentCount; bp++) {
    const billIndex = (bp % options.billCount) + 1;
    billPayments.push({
      id: `bp-${bp}`,
      businessId,
      billId: `bill-${billIndex}`,
      supplierPartyId: `party-${(bp % options.partyCount) + 1}`,
      businessDate: "2026-11-10",
      amount: Money.fromPaise(BigInt(1000 + (bp % 500))),
      method: "BANK_TRANSFER",
      createdAt: now.toISOString(),
    });
  }

  // 11. Receipts & Allocations
  const receipts: Receipt[] = [];
  for (let r = 1; r <= options.receiptCount; r++) {
    receipts.push({
      id: `receipt-${r}`,
      businessId,
      partyId: `party-${(r % options.partyCount) + 1}`,
      businessDate: "2026-11-05",
      amount: Money.fromPaise(BigInt(5000 + (r % 1000))),
      method: r % 2 === 0 ? "UPI" : "BANK_TRANSFER",
      status: "CONFIRMED",
      receivedAt: now.toISOString(),
    });
  }

  const allocations: Allocation[] = [];
  for (let a = 1; a <= options.allocationCount; a++) {
    const receiptIndex = (a % options.receiptCount) + 1;
    const invIndex = (a % options.invoiceCount) + 1;
    const isReversed = a % 7 === 0;
    const isInvoiceTarget = a % 10 !== 0;

    allocations.push({
      id: `alloc-${a}`,
      businessId,
      receiptId: `receipt-${receiptIndex}`,
      businessDate: "2026-11-06",
      targetType: isInvoiceTarget ? "INVOICE" : "ADVANCE",
      targetId: isInvoiceTarget ? `inv-${invIndex}` : undefined,
      amount: Money.fromPaise(BigInt(1000 + (a % 200))),
      reversedByAllocationId: isReversed ? `alloc-rev-${a}` : undefined,
    });
  }

  // 12. Journals (scaled proportionally)
  const journalCount = options.journalCount ?? 1;
  const journals: Journal[] = [];
  for (let j = 1; j <= journalCount; j++) {
    journals.push({
      id: `j-${j}`,
      businessId,
      effectiveDate: "2026-11-01",
      periodKey: "2026-11",
      source: { kind: "SALE_ISSUE" as any, id: `inv-${(j % options.invoiceCount) + 1}`, action: "POST" },
      description: `Journal entry J-${j}`,
      lines: [
        { account: "1200", debit: Money.fromPaise(BigInt(11800)), credit: Money.zero(), partyId: `party-${(j % options.partyCount) + 1}` },
        { account: "4000", debit: Money.zero(), credit: Money.fromPaise(BigInt(10000)) },
        { account: "2200", debit: Money.zero(), credit: Money.fromPaise(BigInt(1800)) },
      ],
      createdAt: now.toISOString(),
    });
  }

  const locations: StockLocation[] = [
    {
      id: "loc-1",
      businessId,
      name: "Main Warehouse",
      active: true,
      kind: "WAREHOUSE",
      isDefault: true,
    },
  ];

  const accounts: Account[] = [
    {
      code: "1000",
      businessId,
      name: "Cash",
      type: "ASSET",
      normalSide: "DEBIT",
      control: null,
      active: true,
    },
    {
      code: "1001",
      businessId,
      name: "Bank",
      type: "ASSET",
      normalSide: "DEBIT",
      control: null,
      active: true,
    },
    {
      code: "1200",
      businessId,
      name: "Accounts Receivable",
      type: "ASSET",
      normalSide: "DEBIT",
      active: true,
      control: "RECEIVABLES",
    },
    {
      code: "2100",
      businessId,
      name: "Accounts Payable",
      type: "LIABILITY",
      normalSide: "CREDIT",
      active: true,
      control: "PAYABLES",
    },
  ];

  const empty = new MemoryStore().snapshot();
  return {
    ...empty,
    accounts,
    parties,
    items,
    taxCategories,
    taxRules,
    invoices,
    bills,
    receipts,
    billPayments,
    allocations,
    locations,
    movements,
    creditNotes,
    purchaseReturns,
    supplierAdjustments,
    journals,
  };
}

export function createSyntheticWorkspace(
  size: "small" | "large" = "small"
): { workspace: Workspace; business: BusinessView } {
  const options = size === "small" ? SMALL_FIXTURE_OPTIONS : LARGE_FIXTURE_OPTIONS;
  const business = createSyntheticBusiness();
  const state = createSyntheticState(options, business.id);

  const store = new MemoryStore();
  store.hydrate(state);

  const workspace: Workspace = {
    businessId: business.id,
    version: BigInt(1),
    sellerState: "27",
    store,
    services: {} as any,
  };

  return { workspace, business };
}
