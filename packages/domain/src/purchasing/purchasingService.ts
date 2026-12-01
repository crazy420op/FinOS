import type { BusinessDate, Instant } from "../dates.js";
import { accountingPeriodOf } from "../dates.js";
import { domainError, validationError } from "../errors.js";
import { newId } from "../ids.js";
import type { LedgerService } from "../ledger/ledgerService.js";
import { STANDARD_ACCOUNT_CODES } from "../ledger/chart.js";
import type { LedgerStore } from "../ledger/store.js";
import type { JournalLine } from "../ledger/types.js";
import type { AuditStore } from "../port/audit.js";
import { newAuditEvent } from "../port/audit.js";
import type { OutboxStore } from "../port/outbox.js";
import { newOutboxMessage } from "../port/outbox.js";
import type { InventoryStore } from "../inventory/store.js";
import type { InventoryService } from "../inventory/inventoryService.js";
import type { CatalogueStore } from "../catalogue/store.js";
import type { PartyStore } from "../parties/store.js";
import type { TaxStore } from "../tax/store.js";
import type { TaxService } from "../tax/taxService.js";
import type { SupplyType, TaxLine } from "../tax/types.js";
import { Decimal, Money, MONEY_SCALE, proratePaise } from "../money/index.js";
import type { SalesStore } from "../sales/store.js";
import { allocateDocumentNumber } from "../series.js";
import type { PurchasingStore } from "./store.js";
import type {
  Bill,
  BillLine,
  BillPayment,
  BillTotals,
  PurchaseOrder,
  PurchaseReturn,
  PurchaseReturnLine,
  SupplierAdjustment,
} from "./types.js";

export interface PostBillInput {
  businessId: string;
  /** Client-supplied id makes the whole bill command idempotent under retries. */
  billId?: string;
  supplierPartyId: string;
  supplierRef?: string;
  billDate: BusinessDate;
  dueDate?: BusinessDate;
  purchaseOrderId?: string;
  /** Derived from the supplier's state unless supplied; a mismatch is rejected. */
  supplyType?: SupplyType;
  lines: Array<{
    id: string;
    itemId?: string;
    taxCategoryId?: string;
    description: string;
    hsn: string;
    quantity: Decimal;
    unitPrice: Decimal;
    discountRate?: Decimal;
  }>;
  createdBy?: string;
}

export interface PurchasingDeps {
  store: PurchasingStore &
    PartyStore &
    CatalogueStore &
    TaxStore &
    InventoryStore &
    LedgerStore &
    SalesStore &
    AuditStore &
    OutboxStore;
  ledger: LedgerService;
  tax: TaxService;
  inventory: InventoryService;
  clock: { now(): Instant };
  /** The merchant's GST state code; place of supply is explicit on the bill. */
  sellerState?: string;
}

export class PurchasingService {
  constructor(private readonly deps: PurchasingDeps) {}

  private get store(): PurchasingDeps["store"] {
    return this.deps.store;
  }

  private get sellerState(): string {
    return this.deps.sellerState ?? "27";
  }

  createPurchaseOrder(input: {
    businessId: string;
    supplierPartyId: string;
    orderDate: BusinessDate;
    lines: PurchaseOrder["lines"];
  }): PurchaseOrder {
    if (!input.lines.length) throw validationError("lines", "Purchase order must have at least one line");
    const supplier = this.store.getParty(input.businessId, input.supplierPartyId);
    if (!supplier) throw domainError("NOT_FOUND", `Supplier ${input.supplierPartyId} not found`);
    if (supplier.kind === "CUSTOMER") {
      throw validationError("supplierPartyId", "Party is not a supplier");
    }
    const order: PurchaseOrder = {
      id: newId("po"),
      businessId: input.businessId,
      number: `PO/${newId("n").slice(0, 8)}`,
      status: "DRAFT",
      supplierPartyId: input.supplierPartyId,
      orderDate: input.orderDate,
      lines: input.lines,
      version: 1,
      createdAt: this.deps.clock.now(),
    };
    this.store.insertPurchaseOrder(order);
    return order;
  }

  approvePurchaseOrder(businessId: string, id: string, actorId?: string): PurchaseOrder {
    const order = this.requireOrder(businessId, id);
    if (order.status !== "DRAFT") {
      throw domainError("INVALID_STATE_TRANSITION", `PO ${id} is ${order.status}; only drafts can be approved`);
    }
    const updated: PurchaseOrder = { ...order, status: "APPROVED", version: order.version + 1 };
    this.store.updatePurchaseOrder(updated, order.version);
    this.store.appendAudit(
      newAuditEvent(businessId, "purchase_order.approve", "purchase_order", id, this.deps.clock.now(), {
        actorId,
        before: { status: order.status },
        after: { status: updated.status },
      }),
    );
    return updated;
  }

  /**
   * Post a supplier bill and receive its stock lines in the same operation.
   * Debit inventory for stock lines, expenses for non-stock lines, and input
   * GST for tax. Credit payables for the total. A duplicate supplier reference
   * in the same period is rejected. Retries with the same billId return that bill.
   */
  postBill(input: PostBillInput): Bill {
    const billId = input.billId ?? newId("bill");
    const existing = this.store.getBill(input.businessId, billId);
    if (existing) return existing;

    this.validateBillInput(input);
    this.assertNoDuplicate(input);
    const supplyType = this.resolveSupplyType(input);
    const lines = input.lines.map((l) => this.computeBillLine(input.businessId, l, input.billDate, supplyType));
    const totals = this.billTotals(lines);

    this.store.begin();
    try {
      const { number } = allocateDocumentNumber(this.store, input.businessId, "BILL", input.billDate);
      const now = this.deps.clock.now();

      // 1. Goods receipt: one stock movement per bill line, keyed by the bill.
      for (const line of lines) {
        if (!line.itemId) continue;
        this.deps.inventory.receive(
          input.businessId,
          line.itemId,
          this.primaryLocationId(input.businessId),
          line.quantity,
          line.taxableValue,
          { kind: "PURCHASE_RECEIPT", id: billId, action: `receive:${line.id}` },
          input.billDate,
        );
      }

      // 2. Bill journal: stock lines to inventory, non-stock lines to expenses,
      // input GST to its control account, and the whole total to payables.
      // Only lines with an item produced a stock receipt above, so only those
      // lines may debit the inventory control account. Splitting here keeps the
      // inventory ledger equal to stock records on mixed bills.
      const stockTaxable = lines.reduce(
        (sum, line) => (line.itemId ? sum.add(line.taxableValue) : sum),
        Money.zero(),
      );
      const expenseTaxable = totals.taxable.sub(stockTaxable);
      const journalLines: JournalLine[] = [
        { account: STANDARD_ACCOUNT_CODES.PAYABLES, debit: Money.zero(), credit: totals.total, partyId: input.supplierPartyId },
      ];
      if (!stockTaxable.isZero()) {
        journalLines.push({ account: STANDARD_ACCOUNT_CODES.INVENTORY, debit: stockTaxable, credit: Money.zero() });
      }
      if (!expenseTaxable.isZero()) {
        journalLines.push({ account: STANDARD_ACCOUNT_CODES.EXPENSES, debit: expenseTaxable, credit: Money.zero() });
      }
      if (!totals.tax.isZero()) {
        journalLines.push({ account: STANDARD_ACCOUNT_CODES.INPUT_GST, debit: totals.tax, credit: Money.zero() });
      }
      const journal = this.deps.ledger.apply({
        businessId: input.businessId,
        source: { kind: "BILL", id: billId, action: "post" },
        effectiveDate: input.billDate,
        description: `Supplier bill ${number}`,
        lines: journalLines,
        createdBy: input.createdBy,
      });

      // 3. Tax facts (input side).
      for (const line of lines) {
        const rule = this.deps.tax.requireRule(input.businessId, line.taxCategoryId, supplyType, input.billDate);
        this.store.insertTaxFact({
          businessId: input.businessId,
          documentType: "BILL",
          documentId: billId,
          documentDate: input.billDate,
          ruleId: rule.id,
          supplyType,
          placeOfSupplyState: this.sellerState,
          partyId: input.supplierPartyId,
          partyGstin: this.store.getParty(input.businessId, input.supplierPartyId)?.gstin,
          hsn: line.hsn,
          taxableValue: line.taxableValue,
          taxLines: line.taxLines,
        });
      }

      const bill: Bill = {
        id: billId,
        businessId: input.businessId,
        number,
        status: "POSTED",
        supplierPartyId: input.supplierPartyId,
        supplierRef: input.supplierRef,
        billDate: input.billDate,
        dueDate: input.dueDate,
        purchaseOrderId: input.purchaseOrderId,
        supplyType,
        lines,
        totals,
        journalIds: [journal.id],
        createdAt: now,
        postedAt: now,
      };
      this.store.insertBill(bill);

      this.store.appendAudit(
        newAuditEvent(input.businessId, "bill.post", "bill", bill.id, now, {
          actorId: input.createdBy,
          after: { number, totals, supplyType },
        }),
      );
      this.store.appendOutbox(
        newOutboxMessage(input.businessId, "bill", bill.id, "bill.posted", now, { number, total: totals.total }),
      );
      this.store.commit();
      return bill;
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /**
   * Record a supplier payment against a posted bill. The bank/ledger movement
   * and the payable reduction are one transaction; unknown provider outcomes
   * are explicitly not recorded as payments.
   */
  recordBillPayment(input: {
    businessId: string;
    billId: string;
    amount: Money;
    businessDate: BusinessDate;
    method?: BillPayment["method"];
    bankAccountCode?: string;
    reference?: string;
    paymentId?: string;
    createdBy?: string;
  }): BillPayment {
    const paymentId = input.paymentId ?? newId("spay");
    const existing = this.store.getBillPayment(input.businessId, paymentId);
    if (existing) return existing;
    if (input.reference) {
      const byReference = this.store.findBillPaymentByReference(input.businessId, input.reference);
      if (byReference) {
        if (byReference.billId !== input.billId || !byReference.amount.equals(input.amount)) {
          throw domainError(
            "DUPLICATE_POSTING",
            `Payment reference ${input.reference} is already recorded against a different bill or amount`,
          );
        }
        return byReference;
      }
    }
    if (!input.amount.greaterThan(Money.zero())) {
      throw validationError("amount", "Supplier payment must be positive");
    }
    const bill = this.requireBill(input.businessId, input.billId);
    const outstanding = this.billOutstanding(input.businessId, bill);
    if (input.amount.greaterThan(outstanding)) {
      throw domainError(
        "VALIDATION_ERROR",
        `Supplier payment ${input.amount} exceeds bill outstanding ${outstanding}`,
      );
    }
    const account = input.bankAccountCode ?? this.defaultBankAccount(input.businessId);
    if (!this.store.getAccount(input.businessId, account)) {
      throw validationError("bankAccountCode", "Bank/cash ledger account does not exist");
    }

    this.store.begin();
    try {
      const journal = this.deps.ledger.apply({
        businessId: input.businessId,
        source: { kind: "PAYOUT", id: paymentId, action: "pay-bill" },
        effectiveDate: input.businessDate,
        description: `Supplier payment for bill ${bill.number}`,
        lines: [
          { account: STANDARD_ACCOUNT_CODES.PAYABLES, debit: input.amount, credit: Money.zero(), partyId: bill.supplierPartyId },
          { account, debit: Money.zero(), credit: input.amount },
        ],
        createdBy: input.createdBy,
      });
      const payment: BillPayment = {
        id: paymentId,
        businessId: input.businessId,
        billId: bill.id,
        supplierPartyId: bill.supplierPartyId,
        amount: input.amount,
        businessDate: input.businessDate,
        method: input.method ?? "BANK_TRANSFER",
        bankAccountCode: account,
        reference: input.reference,
        journalId: journal.id,
        createdAt: this.deps.clock.now(),
      };
      this.store.insertBillPayment(payment);
      this.store.appendAudit(
        newAuditEvent(input.businessId, "bill.payment", "bill_payment", payment.id, this.deps.clock.now(), {
          actorId: input.createdBy,
          after: { billId: bill.id, amount: input.amount, reference: input.reference },
        }),
      );
      this.store.commit();
      return payment;
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /**
   * Purchase return: goods leave at their original bill cost, input tax is
   * reversed proportionally and the payable is reduced. The return references
   * the original bill lines and cannot exceed the unreturned quantity.
   */
  recordPurchaseReturn(input: {
    businessId: string;
    billId: string;
    businessDate: BusinessDate;
    reason: string;
    lines: Array<{ billLineId: string; quantity: Decimal }>;
    returnId?: string;
    createdBy?: string;
  }): PurchaseReturn {
    const returnId = input.returnId ?? newId("pret");
    const existing = this.store.getPurchaseReturn(input.businessId, returnId);
    if (existing) return existing;
    if (!input.reason.trim()) throw validationError("reason", "A return reason is required");
    if (!input.lines.length) throw validationError("lines", "A return requires at least one line");
    const bill = this.requireBill(input.businessId, input.billId);
    if (input.businessDate < bill.billDate) {
      throw validationError("businessDate", "Purchase return date cannot precede the bill date");
    }

    const previousReturns = this.store
      .listPurchaseReturns(input.businessId)
      .filter((r) => r.billId === bill.id);
    const lines: PurchaseReturnLine[] = input.lines.map((requested) => {
      const original = bill.lines.find((l) => l.id === requested.billLineId);
      if (!original) {
        throw domainError("NOT_FOUND", `Bill line ${requested.billLineId} not found on ${bill.number}`);
      }
      if (!requested.quantity.greaterThan(Decimal.zero())) {
        throw validationError("quantity", "Return quantity must be positive");
      }
      const alreadyReturned = previousReturns
        .flatMap((r) => r.lines)
        .filter((l) => l.billLineId === original.id)
        .reduce((sum, l) => sum.add(l.quantity), Decimal.zero());
      const available = original.quantity.sub(alreadyReturned);
      if (requested.quantity.greaterThan(available)) {
        throw domainError(
          "VALIDATION_ERROR",
          `Return quantity ${requested.quantity} exceeds ${available} available on bill line ${original.id}`,
        );
      }
      // Public callers may pass a quantity at a different scale from the
      // original bill line; proratePaise aligns both scales before rounding.
      const taxableValue = Money.fromPaise(
        proratePaise(original.taxableValue.paise, requested.quantity, original.quantity),
      );
      const taxLines: TaxLine[] = original.taxLines.map((taxLine) => ({
        component: taxLine.component,
        rate: taxLine.rate,
        amount: Money.fromPaise(
          proratePaise(taxLine.amount.paise, requested.quantity, original.quantity),
        ),
      }));
      const taxAmount = taxLines.reduce((sum, l) => sum.add(l.amount), Money.zero());
      return {
        billLineId: original.id,
        itemId: original.itemId,
        description: original.description,
        quantity: requested.quantity,
        taxableValue,
        inventoryValue: taxableValue,
        taxLines,
        taxAmount,
        total: taxableValue.add(taxAmount),
      };
    });
    const taxableValue = lines.reduce((sum, l) => sum.add(l.taxableValue), Money.zero());
    const taxAmount = lines.reduce((sum, l) => sum.add(l.taxAmount), Money.zero());
    const total = taxableValue.add(taxAmount);

    this.store.begin();
    try {
      const now = this.deps.clock.now();
      const { number } = allocateDocumentNumber(this.store, input.businessId, "PURCHASE_RETURN", input.businessDate);

      // 1. Stock leaves at original cost, not current average.
      let inventoryValue = Money.zero();
      for (const line of lines) {
        if (!line.itemId || line.taxableValue.isZero()) {
          line.inventoryValue = Money.zero();
          continue;
        }
        const issued = this.deps.inventory.issueAtCost(
          input.businessId,
          line.itemId,
          this.primaryLocationId(input.businessId),
          line.quantity,
          line.taxableValue,
          { kind: "PURCHASE_RETURN", id: returnId, action: `return:${line.billLineId}` },
          input.businessDate,
          input.reason,
        );
        line.inventoryValue = issued.cogs;
        inventoryValue = inventoryValue.add(issued.cogs);
      }

      // Non-stock lines were expensed when the bill was posted, so their
      // return reverses that expense rather than touching inventory.
      const expenseValue = lines.reduce(
        (sum, line) => (line.itemId ? sum : sum.add(line.taxableValue)),
        Money.zero(),
      );

      // 2. Reduce the payable and reverse inventory / input tax. When the
      // original bill cost exceeds the value on hand, the payable is reduced by
      // more than the inventory carried: the excess is a gain (credit COGS),
      // not an expense, so the journal stays balanced.
      const journalLines: JournalLine[] = [
        { account: STANDARD_ACCOUNT_CODES.PAYABLES, debit: total, credit: Money.zero(), partyId: bill.supplierPartyId },
      ];
      if (!inventoryValue.isZero()) {
        journalLines.push({ account: STANDARD_ACCOUNT_CODES.INVENTORY, debit: Money.zero(), credit: inventoryValue });
      }
      if (!expenseValue.isZero()) {
        journalLines.push({ account: STANDARD_ACCOUNT_CODES.EXPENSES, debit: Money.zero(), credit: expenseValue });
      }
      const costDifference = taxableValue.sub(expenseValue).sub(inventoryValue);
      if (!costDifference.isZero()) {
        journalLines.push({
          account: STANDARD_ACCOUNT_CODES.COGS,
          debit: costDifference.isNegative() ? costDifference.negate() : Money.zero(),
          credit: costDifference.isPositive() ? costDifference : Money.zero(),
        });
      }
      if (!taxAmount.isZero()) {
        journalLines.push({ account: STANDARD_ACCOUNT_CODES.INPUT_GST, debit: Money.zero(), credit: taxAmount });
      }
      const journal = this.deps.ledger.apply({
        businessId: input.businessId,
        source: { kind: "PURCHASE_RETURN", id: returnId, action: "post" },
        effectiveDate: input.businessDate,
        description: `Purchase return ${number}: ${input.reason}`,
        lines: journalLines,
        createdBy: input.createdBy,
      });

      // 3. Negative input-tax facts feed the GST workpapers.
      for (const line of lines) {
        const original = bill.lines.find((l) => l.id === line.billLineId)!;
        const rule = this.deps.tax.requireRule(
          input.businessId,
          original.taxCategoryId,
          bill.supplyType,
          input.businessDate,
        );
        this.store.insertTaxFact({
          businessId: input.businessId,
          documentType: "PURCHASE_RETURN",
          documentId: returnId,
          documentDate: input.businessDate,
          ruleId: rule.id,
          supplyType: bill.supplyType,
          placeOfSupplyState: this.sellerState,
          partyId: bill.supplierPartyId,
          partyGstin: this.store.getParty(input.businessId, bill.supplierPartyId)?.gstin,
          hsn: original.hsn,
          taxableValue: line.taxableValue.negate(),
          taxLines: line.taxLines.map((t) => ({ ...t, amount: t.amount.negate() })),
        });
      }

      const returned: PurchaseReturn = {
        id: returnId,
        businessId: input.businessId,
        number,
        billId: bill.id,
        supplierPartyId: bill.supplierPartyId,
        reason: input.reason,
        businessDate: input.businessDate,
        lines,
        taxableValue,
        inventoryValue,
        taxAmount,
        total,
        journalId: journal.id,
        postedAt: now,
      };
      this.store.insertPurchaseReturn(returned);
      this.store.appendAudit(
        newAuditEvent(input.businessId, "purchase_return.post", "purchase_return", returnId, now, {
          actorId: input.createdBy,
          after: { billId: bill.id, total, reason: input.reason },
        }),
      );
      this.store.commit();
      return returned;
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /**
   * Record a supplier debit/credit note that is not a physical return (for
   * example a price correction). Goods returns use recordPurchaseReturn.
   */
  recordSupplierAdjustment(input: {
    businessId: string;
    supplierPartyId: string;
    kind: "DEBIT_NOTE" | "CREDIT_NOTE";
    amount: Money;
    inputTaxAdjustment: Money;
    reason: string;
    goodsReturn: boolean;
    createdBy?: string;
    billDate: BusinessDate;
    adjustmentId?: string;
  }): SupplierAdjustment {
    const adjustmentId = input.adjustmentId ?? newId("sa");
    const existing = this.store.getSupplierAdjustment(input.businessId, adjustmentId);
    if (existing) return existing;
    if (!input.reason.trim()) throw validationError("reason", "A reason is required");
    if (!input.amount.greaterThan(Money.zero())) {
      throw validationError("amount", "Supplier adjustment amount must be positive");
    }
    if (input.inputTaxAdjustment.isNegative()) {
      throw validationError("inputTaxAdjustment", "Input tax adjustment cannot be negative");
    }
    const supplier = this.store.getParty(input.businessId, input.supplierPartyId);
    if (!supplier) throw domainError("NOT_FOUND", `Supplier ${input.supplierPartyId} not found`);
    if (supplier.kind === "CUSTOMER") {
      throw validationError("supplierPartyId", "Party is not a supplier");
    }
    const goodsAccount = input.goodsReturn
      ? STANDARD_ACCOUNT_CODES.INVENTORY
      : STANDARD_ACCOUNT_CODES.EXPENSES;
    const creditNote = input.kind === "CREDIT_NOTE";
    const total = input.amount.add(input.inputTaxAdjustment);

    this.store.begin();
    try {
      const journal = this.deps.ledger.apply({
        businessId: input.businessId,
        source: { kind: "SUPPLIER_ADJUSTMENT", id: adjustmentId, action: "post" },
        effectiveDate: input.billDate,
        description: input.reason,
        lines: creditNote
          ? [
              { account: STANDARD_ACCOUNT_CODES.PAYABLES, debit: total, credit: Money.zero(), partyId: input.supplierPartyId },
              { account: goodsAccount, debit: Money.zero(), credit: input.amount },
              ...(input.inputTaxAdjustment.isZero()
                ? []
                : [{ account: STANDARD_ACCOUNT_CODES.INPUT_GST, debit: Money.zero(), credit: input.inputTaxAdjustment }]),
            ]
          : [
              { account: goodsAccount, debit: input.amount, credit: Money.zero() },
              ...(input.inputTaxAdjustment.isZero()
                ? []
                : [{ account: STANDARD_ACCOUNT_CODES.INPUT_GST, debit: input.inputTaxAdjustment, credit: Money.zero() }]),
              { account: STANDARD_ACCOUNT_CODES.PAYABLES, debit: Money.zero(), credit: total, partyId: input.supplierPartyId },
            ],
        createdBy: input.createdBy,
      });

      const adjustment: SupplierAdjustment = {
        id: adjustmentId,
        businessId: input.businessId,
        number: `${input.kind === "CREDIT_NOTE" ? "SCN" : "SDN"}/${newId("n").slice(0, 8)}`,
        kind: input.kind,
        supplierPartyId: input.supplierPartyId,
        reason: input.reason,
        amount: input.amount,
        inputTaxAdjustment: input.inputTaxAdjustment,
        journalId: journal.id,
        postedAt: this.deps.clock.now(),
      };
      this.store.insertSupplierAdjustment(adjustment);
      this.store.appendAudit(
        newAuditEvent(input.businessId, "supplier_adjustment.post", "supplier_adjustment", adjustmentId, this.deps.clock.now(), {
          actorId: input.createdBy,
          after: { kind: input.kind, total, reason: input.reason },
        }),
      );
      this.store.commit();
      return adjustment;
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  billOutstanding(businessId: string, bill: Bill): Money {
    const paid = this.store
      .listBillPayments(businessId)
      .filter((p) => p.billId === bill.id)
      .reduce((sum, p) => sum.add(p.amount), Money.zero());
    const credited = this.store
      .listPurchaseReturns(businessId)
      .filter((r) => r.billId === bill.id)
      .reduce((sum, r) => sum.add(r.total), Money.zero());
    return bill.totals.total.sub(paid).sub(credited);
  }

  private computeBillLine(
    businessId: string,
    input: PostBillInput["lines"][number],
    date: BusinessDate,
    supplyType: SupplyType,
  ): BillLine {
    if (!input.quantity.greaterThan(Decimal.zero())) {
      throw validationError("quantity", "Bill line quantity must be positive");
    }
    if (input.unitPrice.isNegative()) throw validationError("unitPrice", "Unit price cannot be negative");
    const discountRate = input.discountRate ?? Decimal.zero();
    if (discountRate.isNegative() || discountRate.greaterThan(Decimal.one())) {
      throw validationError("discountRate", "Discount rate must be between 0 and 1");
    }
    const item = input.itemId ? this.store.getItem(businessId, input.itemId) : undefined;
    if (input.itemId && !item) throw domainError("NOT_FOUND", `Item ${input.itemId} not found`);
    if (item && !item.active) throw validationError("itemId", `Item ${item.sku} is inactive`);
    const taxCategoryId = input.taxCategoryId ?? item?.taxCategoryId;
    if (!taxCategoryId) throw validationError("taxCategoryId", "Bill line requires an item or a tax category");
    const gross = input.quantity.mul(input.unitPrice);
    const net = gross.mul(Decimal.one().sub(discountRate));
    const taxableValue = Money.fromPaise(net.round(MONEY_SCALE, "HALF_UP").unscaled);
    const rule = this.deps.tax.requireRule(businessId, taxCategoryId, supplyType, date);
    const calc = this.deps.tax.calculate(taxableValue, rule);
    return {
      id: input.id,
      itemId: input.itemId,
      taxCategoryId,
      description: input.description,
      hsn: input.hsn,
      quantity: input.quantity,
      unitPrice: input.unitPrice,
      discountRate,
      taxableValue,
      taxLines: calc.taxLines,
      taxAmount: calc.totalTax,
      lineTotal: calc.total,
    };
  }

  private billTotals(lines: BillLine[]): BillTotals {
    let taxable = Money.zero();
    let tax = Money.zero();
    let total = Money.zero();
    for (const line of lines) {
      taxable = taxable.add(line.taxableValue);
      tax = tax.add(line.taxAmount);
      total = total.add(line.lineTotal);
    }
    return { taxable, tax, total };
  }

  private validateBillInput(input: PostBillInput): void {
    if (!input.lines.length) throw validationError("lines", "Bill must have at least one line");
    const supplier = this.store.getParty(input.businessId, input.supplierPartyId);
    if (!supplier) throw domainError("NOT_FOUND", `Supplier ${input.supplierPartyId} not found`);
    if (supplier.kind === "CUSTOMER") {
      throw validationError("supplierPartyId", "Party is not a supplier");
    }
    if (!supplier.active) throw validationError("supplierPartyId", "Supplier is inactive");
  }

  private resolveSupplyType(input: PostBillInput): SupplyType {
    const supplier = this.store.getParty(input.businessId, input.supplierPartyId);
    const supplierState = supplier?.addresses[0]?.stateCode ?? this.sellerState;
    const derived = this.deps.tax.determineSupplyType(this.sellerState, supplierState);
    if (input.supplyType && input.supplyType !== derived) {
      throw validationError(
        "supplyType",
        `Supply type ${input.supplyType} conflicts with seller state ${this.sellerState} and supplier state ${supplierState}`,
      );
    }
    return derived;
  }

  private assertNoDuplicate(input: PostBillInput): void {
    if (!input.supplierRef) return;
    const period = accountingPeriodOf(input.billDate);
    const duplicate = this.store
      .listBills(input.businessId)
      .find(
        (b) =>
          b.supplierPartyId === input.supplierPartyId &&
          b.supplierRef?.trim().toLowerCase() === input.supplierRef!.trim().toLowerCase() &&
          accountingPeriodOf(b.billDate) === period,
      );
    if (duplicate) {
      throw domainError(
        "DUPLICATE_BILL",
        `Supplier bill ${input.supplierRef} already posted for this supplier in ${period}`,
      );
    }
  }

  private primaryLocationId(businessId: string): string {
    const location = this.store.listLocations(businessId).find((l) => l.active);
    if (!location) throw domainError("NOT_FOUND", "No active stock location");
    return location.id;
  }

  private defaultBankAccount(businessId: string): string {
    const bank = this.store.listAccounts(businessId).find((a) => a.control === "BANK" && a.active);
    if (!bank) throw validationError("bankAccountCode", "No active bank account is configured");
    return bank.code;
  }

  private requireOrder(businessId: string, id: string): PurchaseOrder {
    const order = this.store.getPurchaseOrder(businessId, id);
    if (!order) throw domainError("NOT_FOUND", `Purchase order ${id} not found`);
    return order;
  }

  private requireBill(businessId: string, id: string): Bill {
    const bill = this.store.getBill(businessId, id);
    if (!bill) throw domainError("NOT_FOUND", `Bill ${id} not found`);
    if (bill.status !== "POSTED") {
      throw domainError("INVALID_STATE_TRANSITION", `Bill ${id} is ${bill.status}`);
    }
    return bill;
  }
}
