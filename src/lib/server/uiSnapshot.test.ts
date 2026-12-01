import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  Decimal,
  Money,
  CATALOGUE_SCALE,
  MemoryStore,
  type MemoryState,
  type TaxRuleVersion,
  type Invoice,
  type Bill,
  type StockMovement,
  type BillPayment,
  type Receipt,
  type Allocation,
  type Item,
} from "@finos/domain";
import { buildUiSnapshot } from "./uiSnapshot";
import { buildUiSnapshotBaseline } from "./uiSnapshot.baseline";
import {
  createSyntheticBusiness,
  createSyntheticWorkspace,
} from "./uiSnapshot.fixture";
import type { Workspace } from "./workspace";
import type { BusinessView } from "./auth";

function makeWorkspaceFromState(state: Partial<MemoryState>): {
  workspace: Workspace;
  business: BusinessView;
} {
  const store = new MemoryStore();
  const empty = store.snapshot();
  store.hydrate({
    ...empty,
    ...state,
  });
  const business = createSyntheticBusiness();
  const workspace: Workspace = {
    businessId: business.id,
    version: BigInt(1),
    sellerState: "27",
    store,
    services: {} as any,
  };
  return { workspace, business };
}

describe("uiSnapshot edge behavior and invariants", () => {
  describe("1. Tax rule resolution (taxRateFor)", () => {
    it("preserves stable tie when two active rules share identical effectiveFrom", () => {
      const taxCategoryId = "cat-tie";
      const item: Item = {
        id: "item-tie",
        businessId: "biz-1",
        sku: "SKU-TIE",
        name: "Tie Item",
        hsn: "8471",
        baseUnit: "NOS",
        taxCategoryId,
        reorderLevel: 0,
        active: true,
        version: 1,
      };

      // Rule A comes first in array: 18% (9% + 9%)
      const ruleA: TaxRuleVersion = {
        id: "rule-a",
        businessId: "biz-1",
        taxCategoryId,
        supplyType: "INTRASTATE",
        effectiveFrom: "2025-01-01",
        components: [
          { code: "CGST", rate: Decimal.fromString("0.09", CATALOGUE_SCALE) },
          { code: "SGST", rate: Decimal.fromString("0.09", CATALOGUE_SCALE) },
        ],
      };

      // Rule B comes second in array with IDENTICAL effectiveFrom: 28% (14% + 14%)
      const ruleB: TaxRuleVersion = {
        id: "rule-b",
        businessId: "biz-1",
        taxCategoryId,
        supplyType: "INTRASTATE",
        effectiveFrom: "2025-01-01",
        components: [
          { code: "CGST", rate: Decimal.fromString("0.14", CATALOGUE_SCALE) },
          { code: "SGST", rate: Decimal.fromString("0.14", CATALOGUE_SCALE) },
        ],
      };

      const { workspace, business } = makeWorkspaceFromState({
        items: [item],
        taxRules: [ruleA, ruleB],
      });

      const snapshot = buildUiSnapshot(workspace, business);
      const snapshotItem = snapshot.items.find((i) => i.id === "item-tie");
      // Stable tie must pick ruleA (18%), not ruleB (28%)
      expect(snapshotItem?.taxRate).toBe(18);
    });

    it("picks the latest effective date among active intrastate rules and filters out future/expired/interstate rules", () => {
      const taxCategoryId = "cat-dates";
      const item: Item = {
        id: "item-dates",
        businessId: "biz-1",
        sku: "SKU-DATES",
        name: "Dates Item",
        hsn: "8471",
        baseUnit: "NOS",
        taxCategoryId,
        reorderLevel: 0,
        active: true,
        version: 1,
      };

      const rules: TaxRuleVersion[] = [
        // Expired rule: 5% (effectiveTo in 2024)
        {
          id: "rule-expired",
          businessId: "biz-1",
          taxCategoryId,
          supplyType: "INTRASTATE",
          effectiveFrom: "2023-01-01",
          effectiveTo: "2024-01-01",
          components: [
            { code: "CGST", rate: Decimal.fromString("0.025", CATALOGUE_SCALE) },
            { code: "SGST", rate: Decimal.fromString("0.025", CATALOGUE_SCALE) },
          ],
        },
        // Old active rule: 12% (effectiveFrom 2024-01-01)
        {
          id: "rule-old-active",
          businessId: "biz-1",
          taxCategoryId,
          supplyType: "INTRASTATE",
          effectiveFrom: "2024-01-01",
          components: [
            { code: "CGST", rate: Decimal.fromString("0.06", CATALOGUE_SCALE) },
            { code: "SGST", rate: Decimal.fromString("0.06", CATALOGUE_SCALE) },
          ],
        },
        // Current active rule: 18% (effectiveFrom 2025-01-01)
        {
          id: "rule-current-active",
          businessId: "biz-1",
          taxCategoryId,
          supplyType: "INTRASTATE",
          effectiveFrom: "2025-01-01",
          components: [
            { code: "CGST", rate: Decimal.fromString("0.09", CATALOGUE_SCALE) },
            { code: "SGST", rate: Decimal.fromString("0.09", CATALOGUE_SCALE) },
          ],
        },
        // Future rule: 28% (effectiveFrom 2099-01-01)
        {
          id: "rule-future",
          businessId: "biz-1",
          taxCategoryId,
          supplyType: "INTRASTATE",
          effectiveFrom: "2099-01-01",
          components: [
            { code: "CGST", rate: Decimal.fromString("0.14", CATALOGUE_SCALE) },
            { code: "SGST", rate: Decimal.fromString("0.14", CATALOGUE_SCALE) },
          ],
        },
        // Interstate rule: 40% (supplyType INTERSTATE must be ignored)
        {
          id: "rule-interstate",
          businessId: "biz-1",
          taxCategoryId,
          supplyType: "INTERSTATE",
          effectiveFrom: "2026-01-01",
          components: [
            { code: "IGST", rate: Decimal.fromString("0.40", CATALOGUE_SCALE) },
          ],
        },
      ];

      const { workspace, business } = makeWorkspaceFromState({
        items: [item],
        taxRules: rules,
      });

      const snapshot = buildUiSnapshot(workspace, business);
      const snapshotItem = snapshot.items.find((i) => i.id === "item-dates");
      // Current active rule should win (18%)
      expect(snapshotItem?.taxRate).toBe(18);
    });

    it("returns taxRate 0 for items without any matching active tax rule", () => {
      const item: Item = {
        id: "item-none",
        businessId: "biz-1",
        sku: "SKU-NONE",
        name: "No Tax Item",
        hsn: "8471",
        baseUnit: "NOS",
        taxCategoryId: "cat-missing",
        reorderLevel: 0,
        active: true,
        version: 1,
      };

      const { workspace, business } = makeWorkspaceFromState({
        items: [item],
        taxRules: [],
      });

      const snapshot = buildUiSnapshot(workspace, business);
      expect(snapshot.items[0]?.taxRate).toBe(0);
    });
  });

  describe("2. Sale lines (last POSTED line by array/line order)", () => {
    it("selects the last POSTED sale line across invoices and lines in exact array order", () => {
      const now = new Date("2026-11-14T10:00:00.000Z").toISOString();
      const itemId = "item-sale";
      const item: Item = {
        id: itemId,
        businessId: "biz-1",
        sku: "SKU-SALE",
        name: "Sale Item",
        hsn: "8471",
        baseUnit: "NOS",
        taxCategoryId: "cat-1",
        reorderLevel: 0,
        active: true,
        version: 1,
      };

      const makeLine = (id: string, unitPricePaise: number) => ({
        id,
        itemId,
        description: `Line ${id}`,
        hsn: "8471",
        quantity: Decimal.fromString("1", CATALOGUE_SCALE),
        unit: "NOS",
        unitPrice: Decimal.fromString((unitPricePaise / 100).toFixed(2), CATALOGUE_SCALE),
        discountRate: Decimal.zero(CATALOGUE_SCALE),
        taxableValue: Money.fromPaise(BigInt(unitPricePaise)),
        taxLines: [],
        taxAmount: Money.zero(),
        lineTotal: Money.fromPaise(BigInt(unitPricePaise)),
      });

      const invoices: Invoice[] = [
        // Invoice 1: POSTED with two lines for itemId (line 1 @ 1000, line 2 @ 2000)
        {
          id: "inv-1",
          businessId: "biz-1",
          number: "INV-001",
          seriesId: "series-1",
          buyerPartyId: "p-1",
          invoiceDate: "2026-11-01",
          dueDate: "2026-11-30",
          status: "POSTED",
          supplyType: "INTRASTATE",
          placeOfSupply: "27",
          lines: [makeLine("l-1-1", 1000), makeLine("l-1-2", 2000)],
          totals: { taxable: Money.zero(), tax: Money.zero(), total: Money.zero() },
          journalIds: [],
          version: 1,
          createdAt: now,
        },
        // Invoice 2: POSTED with line 1 @ 3000
        {
          id: "inv-2",
          businessId: "biz-1",
          number: "INV-002",
          seriesId: "series-1",
          buyerPartyId: "p-1",
          invoiceDate: "2026-11-02",
          dueDate: "2026-11-30",
          status: "POSTED",
          supplyType: "INTRASTATE",
          placeOfSupply: "27",
          lines: [makeLine("l-2-1", 3000)],
          totals: { taxable: Money.zero(), tax: Money.zero(), total: Money.zero() },
          journalIds: [],
          version: 1,
          createdAt: now,
        },
        // Invoice 3: DRAFT with line @ 9999 (MUST BE IGNORED)
        {
          id: "inv-3",
          businessId: "biz-1",
          number: "INV-003",
          seriesId: "series-1",
          buyerPartyId: "p-1",
          invoiceDate: "2026-11-03",
          dueDate: "2026-11-30",
          status: "DRAFT",
          supplyType: "INTRASTATE",
          placeOfSupply: "27",
          lines: [makeLine("l-3-1", 9999)],
          totals: { taxable: Money.zero(), tax: Money.zero(), total: Money.zero() },
          journalIds: [],
          version: 1,
          createdAt: now,
        },
        // Invoice 4: CANCELLED with line @ 8888 (MUST BE IGNORED)
        {
          id: "inv-4",
          businessId: "biz-1",
          number: "INV-004",
          seriesId: "series-1",
          buyerPartyId: "p-1",
          invoiceDate: "2026-11-04",
          dueDate: "2026-11-30",
          status: "CANCELLED",
          supplyType: "INTRASTATE",
          placeOfSupply: "27",
          lines: [makeLine("l-4-1", 8888)],
          totals: { taxable: Money.zero(), tax: Money.zero(), total: Money.zero() },
          journalIds: [],
          version: 1,
          createdAt: now,
        },
      ];

      const { workspace, business } = makeWorkspaceFromState({
        items: [item],
        invoices,
      });

      const snapshot = buildUiSnapshot(workspace, business);
      const snapshotItem = snapshot.items.find((i) => i.id === itemId);
      // Last posted line is l-2-1 with 3000 paise
      expect(snapshotItem?.salePrice).toBe(3000);
    });

    it("returns salePrice: 0 when item has no posted sale lines", () => {
      const item: Item = {
        id: "item-unsold",
        businessId: "biz-1",
        sku: "SKU-UNSOLD",
        name: "Unsold Item",
        hsn: "8471",
        baseUnit: "NOS",
        taxCategoryId: "cat-1",
        reorderLevel: 0,
        active: true,
        version: 1,
      };

      const { workspace, business } = makeWorkspaceFromState({
        items: [item],
        invoices: [],
      });

      const snapshot = buildUiSnapshot(workspace, business);
      expect(snapshot.items[0]?.salePrice).toBe(0);
    });
  });

  describe("3. Purchase lines (last line by array/line order)", () => {
    it("selects the last purchase line across bills and lines in exact array order", () => {
      const now = new Date("2026-11-14T10:00:00.000Z").toISOString();
      const itemId = "item-purchase";
      const item: Item = {
        id: itemId,
        businessId: "biz-1",
        sku: "SKU-PURCHASE",
        name: "Purchase Item",
        hsn: "8471",
        baseUnit: "NOS",
        taxCategoryId: "cat-1",
        reorderLevel: 0,
        active: true,
        version: 1,
      };

      const makeLine = (id: string, unitPricePaise: number) => ({
        id,
        itemId,
        taxCategoryId: "cat-1",
        description: `Line ${id}`,
        hsn: "8471",
        quantity: Decimal.fromString("1", CATALOGUE_SCALE),
        unitPrice: Decimal.fromString((unitPricePaise / 100).toFixed(2), CATALOGUE_SCALE),
        discountRate: Decimal.zero(CATALOGUE_SCALE),
        taxableValue: Money.fromPaise(BigInt(unitPricePaise)),
        taxLines: [],
        taxAmount: Money.zero(),
        lineTotal: Money.fromPaise(BigInt(unitPricePaise)),
      });

      const bills: Bill[] = [
        {
          id: "bill-1",
          businessId: "biz-1",
          number: "BILL-001",
          supplierPartyId: "p-2",
          billDate: "2026-10-01",
          status: "POSTED",
          supplyType: "INTRASTATE",
          journalIds: [],
          lines: [makeLine("bl-1-1", 1500), makeLine("bl-1-2", 2500)],
          totals: { taxable: Money.zero(), tax: Money.zero(), total: Money.zero() },
          createdAt: now,
        },
        {
          id: "bill-2",
          businessId: "biz-1",
          number: "BILL-002",
          supplierPartyId: "p-2",
          billDate: "2026-10-15",
          status: "POSTED",
          supplyType: "INTRASTATE",
          journalIds: [],
          lines: [makeLine("bl-2-1", 4500)],
          totals: { taxable: Money.zero(), tax: Money.zero(), total: Money.zero() },
          createdAt: now,
        },
      ];

      const { workspace, business } = makeWorkspaceFromState({
        items: [item],
        bills,
      });

      const snapshot = buildUiSnapshot(workspace, business);
      const snapshotItem = snapshot.items.find((i) => i.id === itemId);
      // Last purchase line is bl-2-1 with 4500 paise
      expect(snapshotItem?.purchasePrice).toBe(4500);
    });

    it("returns purchasePrice: 0 when item has no purchase lines", () => {
      const item: Item = {
        id: "item-unbought",
        businessId: "biz-1",
        sku: "SKU-UNBOUGHT",
        name: "Unbought Item",
        hsn: "8471",
        baseUnit: "NOS",
        taxCategoryId: "cat-1",
        reorderLevel: 0,
        active: true,
        version: 1,
      };

      const { workspace, business } = makeWorkspaceFromState({
        items: [item],
        bills: [],
      });

      const snapshot = buildUiSnapshot(workspace, business);
      expect(snapshot.items[0]?.purchasePrice).toBe(0);
    });
  });

  describe("4. Opening stock movements", () => {
    it("accumulates opening movements by item and ignores non-opening movements", () => {
      const itemId = "item-stock";
      const otherItemId = "item-other";
      const items: Item[] = [
        {
          id: itemId,
          businessId: "biz-1",
          sku: "SKU-STOCK",
          name: "Stock Item",
          hsn: "8471",
          baseUnit: "NOS",
          taxCategoryId: "cat-1",
          reorderLevel: 0,
          active: true,
          version: 1,
        },
        {
          id: otherItemId,
          businessId: "biz-1",
          sku: "SKU-OTHER",
          name: "Other Item",
          hsn: "8471",
          baseUnit: "NOS",
          taxCategoryId: "cat-1",
          reorderLevel: 0,
          active: true,
          version: 1,
        },
      ];

      const movements: StockMovement[] = [
        // Movement 1: Opening stock for item-stock (qty: 5, value: 50000 paise)
        {
          id: "m-1",
          businessId: "biz-1",
          itemId,
          locationId: "loc-1",
          businessDate: "2026-04-01",
          quantity: Decimal.fromString("5", CATALOGUE_SCALE),
          value: Money.fromPaise(BigInt(50000)),
          source: { kind: "OPENING_STOCK", id: "op-1", action: "RECORDED" },
        },
        // Movement 2: Non-opening movement (PURCHASE_RECEIPT, qty: 10, value: 100000 paise) - MUST BE IGNORED
        {
          id: "m-2",
          businessId: "biz-1",
          itemId,
          locationId: "loc-1",
          businessDate: "2026-05-01",
          quantity: Decimal.fromString("10", CATALOGUE_SCALE),
          value: Money.fromPaise(BigInt(100000)),
          source: { kind: "PURCHASE_RECEIPT", id: "pr-1", action: "RECORDED" },
        },
        // Movement 3: Opening stock for item-stock (qty: 3, value: 30000 paise)
        {
          id: "m-3",
          businessId: "biz-1",
          itemId,
          locationId: "loc-1",
          businessDate: "2026-04-01",
          quantity: Decimal.fromString("3", CATALOGUE_SCALE),
          value: Money.fromPaise(BigInt(30000)),
          source: { kind: "OPENING_STOCK", id: "op-2", action: "RECORDED" },
        },
        // Movement 4: Opening stock for other item
        {
          id: "m-4",
          businessId: "biz-1",
          itemId: otherItemId,
          locationId: "loc-1",
          businessDate: "2026-04-01",
          quantity: Decimal.fromString("20", CATALOGUE_SCALE),
          value: Money.fromPaise(BigInt(200000)),
          source: { kind: "OPENING_STOCK", id: "op-3", action: "RECORDED" },
        },
      ];

      const { workspace, business } = makeWorkspaceFromState({
        items,
        movements,
      });

      const snapshot = buildUiSnapshot(workspace, business);
      const snapshotItem = snapshot.items.find((i) => i.id === itemId);
      expect(snapshotItem?.openingQty).toBe(8); // 5 + 3
      expect(snapshotItem?.openingValue).toBe(80000); // 50000 + 30000
    });

    it("returns openingQty 0 and openingValue 0 when item has no movements", () => {
      const item: Item = {
        id: "item-zero",
        businessId: "biz-1",
        sku: "SKU-ZERO",
        name: "Zero Item",
        hsn: "8471",
        baseUnit: "NOS",
        taxCategoryId: "cat-1",
        reorderLevel: 0,
        active: true,
        version: 1,
      };

      const { workspace, business } = makeWorkspaceFromState({
        items: [item],
        movements: [],
      });

      const snapshot = buildUiSnapshot(workspace, business);
      expect(snapshot.items[0]?.openingQty).toBe(0);
      expect(snapshot.items[0]?.openingValue).toBe(0);
    });
  });

  describe("5. Bill payment sums", () => {
    it("sums payments per bill in paise and converts to Number correctly", () => {
      const now = new Date("2026-11-14T10:00:00.000Z").toISOString();
      const billId = "bill-payments-test";
      const otherBillId = "bill-other";

      const bills: Bill[] = [
        {
          id: billId,
          businessId: "biz-1",
          number: "BILL-PAY-001",
          supplierPartyId: "p-1",
          billDate: "2026-10-01",
          status: "POSTED",
          supplyType: "INTRASTATE",
          journalIds: [],
          lines: [],
          totals: { taxable: Money.zero(), tax: Money.zero(), total: Money.fromPaise(BigInt(10000)) },
          createdAt: now,
        },
        {
          id: otherBillId,
          businessId: "biz-1",
          number: "BILL-PAY-002",
          supplierPartyId: "p-1",
          billDate: "2026-10-02",
          status: "POSTED",
          supplyType: "INTRASTATE",
          journalIds: [],
          lines: [],
          totals: { taxable: Money.zero(), tax: Money.zero(), total: Money.fromPaise(BigInt(5000)) },
          createdAt: now,
        },
      ];

      const billPayments: BillPayment[] = [
        {
          id: "bp-1",
          businessId: "biz-1",
          billId,
          supplierPartyId: "p-1",
          businessDate: "2026-10-10",
          amount: Money.fromPaise(BigInt(3500)),
          method: "BANK_TRANSFER",
          createdAt: now,
        },
        {
          id: "bp-2",
          businessId: "biz-1",
          billId: otherBillId,
          supplierPartyId: "p-1",
          businessDate: "2026-10-11",
          amount: Money.fromPaise(BigInt(2000)),
          method: "BANK_TRANSFER",
          createdAt: now,
        },
        {
          id: "bp-3",
          businessId: "biz-1",
          billId,
          supplierPartyId: "p-1",
          businessDate: "2026-10-12",
          amount: Money.fromPaise(BigInt(4200)),
          method: "UPI",
          createdAt: now,
        },
      ];

      const { workspace, business } = makeWorkspaceFromState({
        bills,
        billPayments,
      });

      const snapshot = buildUiSnapshot(workspace, business);
      const snapshotBill = snapshot.bills.find((b) => b.id === billId);
      const snapshotOtherBill = snapshot.bills.find((b) => b.id === otherBillId);

      // 3500 + 4200 = 7700
      expect(snapshotBill?.allocated).toBe(7700);
      expect(snapshotOtherBill?.allocated).toBe(2000);
    });

    it("returns allocated: 0 for bills with no payments", () => {
      const now = new Date("2026-11-14T10:00:00.000Z").toISOString();
      const bills: Bill[] = [
        {
          id: "bill-unpaid",
          businessId: "biz-1",
          number: "BILL-UNPAID",
          supplierPartyId: "p-1",
          billDate: "2026-10-01",
          status: "POSTED",
          supplyType: "INTRASTATE",
          journalIds: [],
          lines: [],
          totals: { taxable: Money.zero(), tax: Money.zero(), total: Money.fromPaise(BigInt(5000)) },
          createdAt: now,
        },
      ];

      const { workspace, business } = makeWorkspaceFromState({
        bills,
        billPayments: [],
      });

      const snapshot = buildUiSnapshot(workspace, business);
      expect(snapshot.bills[0]?.allocated).toBe(0);
    });
  });

  describe("6. Receipts and active invoice IDs", () => {
    it("collects non-reversed INVOICE allocations preserving duplicates, array order, and filtering reversals/empty targetIds", () => {
      const now = new Date("2026-11-14T10:00:00.000Z").toISOString();
      const receiptId = "receipt-alloc-test";

      const receipts: Receipt[] = [
        {
          id: receiptId,
          businessId: "biz-1",
          partyId: "party-customer",
          businessDate: "2026-11-01",
          amount: Money.fromPaise(BigInt(10000)),
          method: "UPI",
          status: "CONFIRMED",
          receivedAt: now,
        },
      ];

      const allocations: Allocation[] = [
        // 1. Valid invoice allocation to inv-1
        {
          id: "a-1",
          businessId: "biz-1",
          receiptId,
          businessDate: "2026-11-01",
          targetType: "INVOICE",
          targetId: "inv-1",
          amount: Money.fromPaise(BigInt(2000)),
        },
        // 2. Reversed allocation to inv-99 (MUST BE EXCLUDED)
        {
          id: "a-2",
          businessId: "biz-1",
          receiptId,
          businessDate: "2026-11-01",
          targetType: "INVOICE",
          targetId: "inv-99",
          amount: Money.fromPaise(BigInt(3000)),
          reversedByAllocationId: "a-rev-2",
        },
        // 3. Duplicate allocation to inv-1 (DUPLICATE MUST BE PRESERVED)
        {
          id: "a-3",
          businessId: "biz-1",
          receiptId,
          businessDate: "2026-11-01",
          targetType: "INVOICE",
          targetId: "inv-1",
          amount: Money.fromPaise(BigInt(1500)),
        },
        // 4. Non-INVOICE targetType: ADVANCE (MUST BE EXCLUDED FROM invoiceIds)
        {
          id: "a-4",
          businessId: "biz-1",
          receiptId,
          businessDate: "2026-11-01",
          targetType: "ADVANCE",
          targetId: "acc-1",
          amount: Money.fromPaise(BigInt(1000)),
        },
        // 5. Allocation with empty/missing targetId (MUST BE FILTERED BY Boolean)
        {
          id: "a-5",
          businessId: "biz-1",
          receiptId,
          businessDate: "2026-11-01",
          targetType: "INVOICE",
          targetId: "",
          amount: Money.fromPaise(BigInt(500)),
        },
        // 6. Valid allocation to inv-2
        {
          id: "a-6",
          businessId: "biz-1",
          receiptId,
          businessDate: "2026-11-01",
          targetType: "INVOICE",
          targetId: "inv-2",
          amount: Money.fromPaise(BigInt(2500)),
        },
      ];

      const { workspace, business } = makeWorkspaceFromState({
        receipts,
        allocations,
      });

      const snapshot = buildUiSnapshot(workspace, business);
      const snapshotReceipt = snapshot.receipts.find((r) => r.id === receiptId);

      // invoiceIds must preserve array order: ["inv-1", "inv-1", "inv-2"]
      expect(snapshotReceipt?.invoiceIds).toEqual(["inv-1", "inv-1", "inv-2"]);

      // allocated must sum all non-reversed allocations for this receipt:
      // a-1 (2000) + a-3 (1500) + a-4 (1000) + a-5 (500) + a-6 (2500) = 7500
      expect(snapshotReceipt?.allocated).toBe(7500);
    });

    it("returns empty invoiceIds and allocated 0 for receipts with no allocations", () => {
      const now = new Date("2026-11-14T10:00:00.000Z").toISOString();
      const receipts: Receipt[] = [
        {
          id: "receipt-unallocated",
          businessId: "biz-1",
          partyId: "party-customer",
          businessDate: "2026-11-01",
          amount: Money.fromPaise(BigInt(5000)),
          method: "CASH",
          status: "CONFIRMED",
          receivedAt: now,
        },
      ];

      const { workspace, business } = makeWorkspaceFromState({
        receipts,
        allocations: [],
      });

      const snapshot = buildUiSnapshot(workspace, business);
      expect(snapshot.receipts[0]?.invoiceIds).toEqual([]);
      expect(snapshot.receipts[0]?.allocated).toBe(0);
    });
  });

  describe("7. Full-payload equality against frozen baseline", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-14T10:00:00.000Z"));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("verifies date boundary and inclusive effectiveTo handling between baseline and optimized", () => {
      const todayIso = "2026-11-14";
      const catId = "cat-boundary-test";
      const items: Item[] = [
        {
          id: "item-boundary",
          businessId: "biz-1",
          sku: "SKU-BOUND",
          name: "Boundary Item",
          hsn: "8471",
          baseUnit: "NOS",
          taxCategoryId: catId,
          reorderLevel: 0,
          active: true,
          version: 1,
        },
      ];

      // Rules testing effectiveTo inclusive boundary, future boundary, and tie-breaking
      const taxRules: TaxRuleVersion[] = [
        // Rule 1: Expired yesterday (effectiveTo = 2026-11-13) -> MUST BE EXCLUDED
        {
          id: "rule-expired",
          businessId: "biz-1",
          taxCategoryId: catId,
          supplyType: "INTRASTATE",
          effectiveFrom: "2025-01-01",
          effectiveTo: "2026-11-13",
          components: [{ code: "CGST", rate: Decimal.fromString("0.05", CATALOGUE_SCALE) }],
        },
        // Rule 2: Active with inclusive effectiveTo ending today (effectiveTo = 2026-11-14) -> MUST BE INCLUDED
        {
          id: "rule-inclusive-today",
          businessId: "biz-1",
          taxCategoryId: catId,
          supplyType: "INTRASTATE",
          effectiveFrom: "2026-01-01",
          effectiveTo: todayIso,
          components: [{ code: "CGST", rate: Decimal.fromString("0.09", CATALOGUE_SCALE) }],
        },
        // Rule 3: Future rule starting tomorrow (effectiveFrom = 2026-11-15) -> MUST BE EXCLUDED
        {
          id: "rule-future",
          businessId: "biz-1",
          taxCategoryId: catId,
          supplyType: "INTRASTATE",
          effectiveFrom: "2026-11-15",
          components: [{ code: "CGST", rate: Decimal.fromString("0.14", CATALOGUE_SCALE) }],
        },
      ];

      const { workspace, business } = makeWorkspaceFromState({
        taxCategories: [{ id: catId, businessId: "biz-1", name: "Boundary Tax" }],
        taxRules,
        items,
      });

      const baselineSnapshot = buildUiSnapshotBaseline(workspace, business);
      const optimizedSnapshot = buildUiSnapshot(workspace, business);

      expect(baselineSnapshot.items[0].taxRate).toBe(9);
      expect(optimizedSnapshot.items[0].taxRate).toBe(9);
      expect(optimizedSnapshot).toEqual(baselineSnapshot);
    });

    it("matches frozen baseline full payload byte-for-byte on small synthetic dataset", () => {
      const { workspace, business } = createSyntheticWorkspace("small");
      const baselineSnapshot = buildUiSnapshotBaseline(workspace, business);
      const optimizedSnapshot = buildUiSnapshot(workspace, business);

      expect(optimizedSnapshot).toEqual(baselineSnapshot);
    });

    it("matches frozen baseline full payload byte-for-byte on large synthetic dataset", () => {
      const { workspace, business } = createSyntheticWorkspace("large");
      const baselineSnapshot = buildUiSnapshotBaseline(workspace, business);
      const optimizedSnapshot = buildUiSnapshot(workspace, business);

      expect(optimizedSnapshot).toEqual(baselineSnapshot);
    });
  });

  describe("8. Kolkata business date and fiscal-year rollover", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("rolls period, FY, and effective tax rules at Kolkata midnight while preserving UTC timestamps", () => {
      const catId = "cat-fy-rollover";
      const eventTimestamp = "2026-03-31T19:00:00.000Z";
      const item: Item = {
        id: "item-rollover",
        businessId: "biz-1",
        sku: "SKU-ROLL",
        name: "Rollover Item",
        hsn: "8471",
        baseUnit: "NOS",
        taxCategoryId: catId,
        reorderLevel: 0,
        active: true,
        version: 1,
      };
      const taxRules: TaxRuleVersion[] = [
        {
          id: "rule-fy25",
          businessId: "biz-1",
          taxCategoryId: catId,
          supplyType: "INTRASTATE",
          effectiveFrom: "2025-04-01",
          effectiveTo: "2026-03-31",
          components: [{ code: "CGST", rate: Decimal.fromString("0.05", CATALOGUE_SCALE) }],
        },
        {
          id: "rule-fy26",
          businessId: "biz-1",
          taxCategoryId: catId,
          supplyType: "INTRASTATE",
          effectiveFrom: "2026-04-01",
          components: [{ code: "CGST", rate: Decimal.fromString("0.18", CATALOGUE_SCALE) }],
        },
      ];
      const invoices: Invoice[] = [
        {
          id: "inv-rollover",
          businessId: "biz-1",
          number: "INV-ROLL-001",
          seriesId: "series-1",
          buyerPartyId: "p-1",
          invoiceDate: "2026-04-01",
          status: "POSTED",
          supplyType: "INTRASTATE",
          placeOfSupply: "27",
          lines: [],
          totals: { taxable: Money.zero(), tax: Money.zero(), total: Money.zero() },
          journalIds: [],
          version: 1,
          createdAt: eventTimestamp,
        },
      ];
      const { workspace, business } = makeWorkspaceFromState({ items: [item], taxRules, invoices });

      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-03-31T18:29:59.999Z"));
      const beforeMidnight = buildUiSnapshot(workspace, business);
      expect(beforeMidnight.business.fy).toBe("FY 2025-26");
      expect(beforeMidnight.business.period).toBe("2026-03");
      expect(beforeMidnight.items[0]?.taxRate).toBe(5);

      vi.setSystemTime(new Date("2026-03-31T19:00:00.000Z"));
      const afterMidnight = buildUiSnapshot(workspace, business);
      expect(afterMidnight.business.fy).toBe("FY 2026-27");
      expect(afterMidnight.business.period).toBe("2026-04");
      expect(afterMidnight.items[0]?.taxRate).toBe(18);
      expect(afterMidnight.invoices[0]?.createdAt).toBe(eventTimestamp);
    });
  });
});
