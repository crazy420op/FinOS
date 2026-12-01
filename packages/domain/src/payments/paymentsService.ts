import type { BusinessDate, Instant } from "../dates.js";
import { domainError, validationError } from "../errors.js";
import { newId } from "../ids.js";
import type { LedgerService } from "../ledger/ledgerService.js";
import { STANDARD_ACCOUNT_CODES } from "../ledger/chart.js";
import type { LedgerStore } from "../ledger/store.js";
import type { AuditStore } from "../port/audit.js";
import { newAuditEvent } from "../port/audit.js";
import type { OutboxStore } from "../port/outbox.js";
import { newOutboxMessage } from "../port/outbox.js";
import type { SalesStore } from "../sales/store.js";
import type { PartyStore } from "../parties/store.js";
import { Decimal, Money } from "../money/index.js";
import type { TaxStore } from "../tax/store.js";
import type { DocumentTaxFact } from "../tax/types.js";
import type { PaymentStore } from "./store.js";
import type {
  Allocation,
  AllocationTargetType,
  PaymentRequest,
  Receipt,
  ReceiptMethod,
  Refund,
  Settlement,
} from "./types.js";

export interface AllocationItem {
  amount: Money;
  targetType: AllocationTargetType;
  targetId?: string;
  partyId?: string;
}

export interface AllocationSuggestion {
  invoiceId: string;
  number: string;
  invoiceDate: BusinessDate;
  dueDate?: BusinessDate;
  outstanding: Money;
  overdue: boolean;
}

export interface PaymentsDeps {
  store: PaymentStore & SalesStore & PartyStore & LedgerStore & AuditStore & OutboxStore & TaxStore;
  ledger: LedgerService;
  clock: { now(): Instant };
}

export class PaymentsService {
  constructor(private readonly deps: PaymentsDeps) {}

  private get store(): PaymentsDeps["store"] {
    return this.deps.store;
  }

  createPaymentRequest(input: {
    businessId: string;
    invoiceId: string;
    amount: Money;
    requestId?: string;
  }): PaymentRequest {
    const requestId = input.requestId ?? newId("pr");
    const existing = this.store.getPaymentRequest(input.businessId, requestId);
    if (existing) return existing;
    if (!input.amount.greaterThan(Money.zero())) {
      throw validationError("amount", "Payment request amount must be positive");
    }
    const invoice = this.store.getInvoice(input.businessId, input.invoiceId);
    if (!invoice) throw domainError("NOT_FOUND", `Invoice ${input.invoiceId} not found`);
    if (invoice.status !== "POSTED") {
      throw domainError("INVALID_STATE_TRANSITION", "Payment request requires a posted invoice");
    }
    const outstanding = this.invoiceOutstanding(input.businessId, invoice.id);
    if (input.amount.greaterThan(outstanding)) {
      throw domainError(
        "VALIDATION_ERROR",
        `Payment request ${input.amount} exceeds invoice outstanding ${outstanding}`,
      );
    }
    const request: PaymentRequest = {
      id: requestId,
      businessId: input.businessId,
      invoiceId: input.invoiceId,
      amount: input.amount,
      status: "CREATED",
      createdAt: this.deps.clock.now(),
    };
    this.store.insertPaymentRequest(request);
    this.store.appendAudit(
      newAuditEvent(input.businessId, "payment_request.create", "payment_request", requestId, this.deps.clock.now(), {
        after: { invoiceId: invoice.id, amount: input.amount },
      }),
    );
    return request;
  }

  /** Provider lifecycle transitions are explicit; a success is never downgraded. */
  updatePaymentRequest(
    businessId: string,
    requestId: string,
    status: PaymentRequest["status"],
    providerRequestId?: string,
    actorId?: string,
  ): PaymentRequest {
    const request = this.store.getPaymentRequest(businessId, requestId);
    if (!request) throw domainError("NOT_FOUND", `Payment request ${requestId} not found`);
    if (request.status === "SUCCEEDED" && status !== "SUCCEEDED") {
      throw domainError("INVALID_STATE_TRANSITION", "A successful payment request cannot be downgraded");
    }
    const updated: PaymentRequest = {
      ...request,
      status,
      providerRequestId: providerRequestId ?? request.providerRequestId,
    };
    this.store.updatePaymentRequest(updated);
    this.store.appendAudit(
      newAuditEvent(businessId, "payment_request.update", "payment_request", requestId, this.deps.clock.now(), {
        actorId,
        before: { status: request.status },
        after: { status },
      }),
    );
    return updated;
  }

  /**
   * Record a confirmed receipt (provider webhook or manual bank/cash). The
   * amount is credited to the unallocated-receipts liability until allocated.
   * Debit goes to the clearing/cash/bank account. Provider payment IDs are
   * idempotent within a provider account, so replayed webhooks cannot create a
   * second receipt.
   */
  recordReceipt(input: {
    businessId: string;
    method: ReceiptMethod;
    amount: Money;
    businessDate: BusinessDate;
    partyId?: string;
    providerAccountId?: string;
    providerPaymentId?: string;
    clearingAccount?: string;
    receiptId?: string;
    createdBy?: string;
  }): Receipt {
    const receiptId = input.receiptId ?? newId("rcpt");
    const existingById = this.store.getReceipt(input.businessId, receiptId);
    if (existingById) return existingById;

    if (input.providerPaymentId) {
      if (!input.providerAccountId) {
        throw validationError(
          "providerAccountId",
          "A provider payment id requires the provider account that issued it",
        );
      }
      const existing = this.store.findReceiptByProviderPaymentId(
        input.businessId,
        input.providerAccountId,
        input.providerPaymentId,
      );
      if (existing) {
        if (!existing.amount.equals(input.amount)) {
          throw domainError(
            "DUPLICATE_POSTING",
            `Provider payment ${input.providerPaymentId} was already recorded with a different amount`,
          );
        }
        return existing;
      }
    }

    if (!input.amount.greaterThan(Money.zero())) {
      throw validationError("amount", "Receipt amount must be positive");
    }
    if (input.partyId && !this.store.getParty(input.businessId, input.partyId)) {
      throw domainError("NOT_FOUND", `Party ${input.partyId} not found`);
    }
    const clearingAccount = input.clearingAccount ?? this.defaultClearingAccount(input.businessId, input.method);
    this.requireActiveAccount(input.businessId, clearingAccount);
    const now = this.deps.clock.now();

    this.store.begin();
    try {
      const journal = this.deps.ledger.apply({
        businessId: input.businessId,
        source: { kind: "RECEIPT", id: receiptId, action: "record" },
        effectiveDate: input.businessDate,
        description: `Receipt ${receiptId} via ${input.method}`,
        lines: [
          { account: clearingAccount, debit: input.amount, credit: Money.zero() },
          {
            account: STANDARD_ACCOUNT_CODES.UNALLOCATED_RECEIPTS,
            debit: Money.zero(),
            credit: input.amount,
            partyId: input.partyId,
          },
        ],
        createdBy: input.createdBy,
      });

      const receipt: Receipt = {
        id: receiptId,
        businessId: input.businessId,
        method: input.method,
        amount: input.amount,
        status: "CONFIRMED",
        businessDate: input.businessDate,
        receivedAt: now,
        providerAccountId: input.providerAccountId,
        providerPaymentId: input.providerPaymentId,
        partyId: input.partyId,
        journalId: journal.id,
      };
      this.store.insertReceipt(receipt);
      this.store.appendAudit(
        newAuditEvent(input.businessId, "receipt.record", "receipt", receiptId, now, {
          actorId: input.createdBy,
          after: {
            amount: input.amount,
            method: input.method,
            providerAccountId: input.providerAccountId,
            providerPaymentId: input.providerPaymentId,
          },
        }),
      );
      this.store.appendOutbox(
        newOutboxMessage(input.businessId, "receipt", receiptId, "receipt.confirmed", now, {
          amount: input.amount,
        }),
      );
      this.store.commit();
      return receipt;
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /**
   * Allocate (part of) a receipt to invoices or a customer advance. Amounts are
   * conserved: an allocation cannot exceed the receipt's remaining amount nor
   * an invoice's remaining balance (after credit notes and prior allocations).
   */
  allocate(
    businessId: string,
    receiptId: string,
    items: AllocationItem[],
    businessDate: BusinessDate,
    actorId?: string,
  ): Allocation[] {
    const receipt = this.requireReceipt(businessId, receiptId);
    if (receipt.status !== "CONFIRMED") {
      throw domainError("INVALID_STATE_TRANSITION", `Receipt ${receiptId} is ${receipt.status}`);
    }
    if (!items.length) throw validationError("items", "At least one allocation is required");
    if (businessDate < receipt.businessDate) {
      throw validationError("businessDate", "Allocation cannot precede the receipt date");
    }
    let available = receipt.amount.sub(this.allocatedPaise(businessId, receiptId));
    const requestedByTarget = new Map<string, Money>();

    const result: Allocation[] = [];
    this.store.begin();
    try {
      for (const item of items) {
        if (!item.amount.greaterThan(Money.zero())) {
          throw validationError("amount", "Allocation amount must be positive");
        }
        if (item.amount.greaterThan(available)) {
          throw domainError(
            "ALLOCATION_EXCEEDS_AMOUNT",
            `Allocation ${item.amount} exceeds receipt remaining ${available}`,
          );
        }
        const target = this.resolveTarget(businessId, item, item.amount, requestedByTarget, receipt.partyId);
        const allocationId = newId("alloc");
        const journal = this.deps.ledger.apply({
          businessId,
          source: { kind: "ALLOCATION", id: allocationId, action: "allocate" },
          effectiveDate: businessDate,
          description: `Allocate ${item.amount} from receipt ${receiptId}`,
          lines: [
            { account: STANDARD_ACCOUNT_CODES.UNALLOCATED_RECEIPTS, debit: item.amount, credit: Money.zero(), partyId: receipt.partyId },
            {
              account: target.account,
              debit: Money.zero(),
              credit: item.amount,
              partyId: target.partyId,
            },
          ],
          createdBy: actorId,
        });
        const allocation: Allocation = {
          id: allocationId,
          businessId,
          receiptId,
          amount: item.amount,
          targetType: item.targetType,
          targetId: item.targetId,
          partyId: target.partyId,
          businessDate,
          journalId: journal.id,
        };
        this.store.insertAllocation(allocation);
        this.store.appendAudit(
          newAuditEvent(businessId, "allocation.create", "allocation", allocation.id, this.deps.clock.now(), {
            actorId,
            after: { receiptId, amount: item.amount, targetType: item.targetType, targetId: item.targetId },
          }),
        );
        if (item.targetType === "INVOICE" && item.targetId) {
          const key = `INVOICE:${item.targetId}`;
          requestedByTarget.set(key, (requestedByTarget.get(key) ?? Money.zero()).add(item.amount));
        }
        available = available.sub(item.amount);
        result.push(allocation);
      }
      this.store.commit();
      return result;
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /** Undo an allocation with an auditable reversal. */
  reverseAllocation(
    businessId: string,
    allocationId: string,
    businessDate: BusinessDate,
    reason: string,
    actorId?: string,
  ): void {
    const allocation = this.store.getAllocation(businessId, allocationId);
    if (!allocation) throw domainError("NOT_FOUND", `Allocation ${allocationId} not found`);
    if (allocation.reversedByAllocationId) {
      throw domainError("INVALID_STATE_TRANSITION", "Allocation is already reversed");
    }
    if (!allocation.journalId) {
      throw domainError("INVARIANT_VIOLATION", "Allocation has no journal to reverse");
    }
    if (businessDate < allocation.businessDate) {
      throw validationError("businessDate", "Allocation reversal date cannot precede the allocation date");
    }
    if (!reason.trim()) throw validationError("reason", "A reversal reason is required");
    this.store.begin();
    try {
      const reversal = this.deps.ledger.reverseInTransaction(
        businessId,
        allocation.journalId,
        businessDate,
        reason,
        actorId,
      );
      this.store.updateAllocation({ ...allocation, reversedByAllocationId: reversal.id });
      this.store.appendAudit(
        newAuditEvent(businessId, "allocation.reverse", "allocation", allocationId, this.deps.clock.now(), {
          actorId,
          reason,
          before: { amount: allocation.amount },
        }),
      );
      this.store.commit();
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /**
   * Provider-reported payment reversal: reopen the receivable (unless a credit
   * note is separately justified). Reverses the receipt and its allocations.
   */
  reverseReceipt(
    businessId: string,
    receiptId: string,
    businessDate: BusinessDate,
    reason: string,
    actorId?: string,
  ): void {
    const receipt = this.requireReceipt(businessId, receiptId);
    if (!reason.trim()) throw validationError("reason", "A reversal reason is required");
    if (receipt.status === "REVERSED") return;
    if (receipt.status !== "CONFIRMED") {
      throw domainError("INVALID_STATE_TRANSITION", `Receipt ${receiptId} is ${receipt.status}`);
    }
    if (!receipt.journalId) {
      throw domainError("INVARIANT_VIOLATION", "Receipt has no journal to reverse");
    }
    if (businessDate < receipt.businessDate) {
      throw validationError("businessDate", "Receipt reversal date cannot precede the receipt date");
    }
    const allocations = this.store
      .listAllocations(businessId)
      .filter((a) => a.receiptId === receiptId && !a.reversedByAllocationId);

    this.store.begin();
    try {
      for (const allocation of allocations) {
        if (!allocation.journalId) continue;
        const reversal = this.deps.ledger.reverseInTransaction(
          businessId,
          allocation.journalId,
          businessDate,
          reason,
          actorId,
        );
        this.store.updateAllocation({ ...allocation, reversedByAllocationId: reversal.id });
      }
      const receiptReversal = this.deps.ledger.reverseInTransaction(
        businessId,
        receipt.journalId,
        businessDate,
        reason,
        actorId,
      );
      this.store.updateReceipt({
        ...receipt,
        status: "REVERSED",
        reversedByReceiptId: receiptReversal.id,
      });
      this.store.appendAudit(
        newAuditEvent(businessId, "receipt.reverse", "receipt", receiptId, this.deps.clock.now(), {
          actorId,
          reason,
          before: { amount: receipt.amount },
        }),
      );
      this.store.commit();
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /** Refund a customer credit through verified money movement. */
  recordRefund(input: {
    businessId: string;
    amount: Money;
    reason: string;
    businessDate: BusinessDate;
    partyId?: string;
    bankAccount: string;
    refundId?: string;
    createdBy?: string;
  }): Refund {
    const refundId = input.refundId ?? newId("rfd");
    const existing = this.store
      .listRefunds(input.businessId)
      .find((r) => r.id === refundId);
    if (existing) return existing;
    if (!input.amount.greaterThan(Money.zero())) {
      throw validationError("amount", "Refund amount must be positive");
    }
    if (!input.reason.trim()) throw validationError("reason", "A refund reason is required");
    this.requireActiveAccount(input.businessId, input.bankAccount);
    if (input.partyId) {
      const party = this.store.getParty(input.businessId, input.partyId);
      if (!party) throw domainError("NOT_FOUND", `Party ${input.partyId} not found`);
      const advanceCredit = this.store
        .listAllocations(input.businessId)
        .filter((a) => a.partyId === input.partyId && a.targetType === "ADVANCE" && !a.reversedByAllocationId)
        .reduce((sum, a) => sum.add(a.amount), Money.zero());
      const priorRefunds = this.store
        .listRefunds(input.businessId)
        .filter((r) => r.partyId === input.partyId)
        .reduce((sum, r) => sum.add(r.amount), Money.zero());
      if (input.amount.greaterThan(advanceCredit.sub(priorRefunds))) {
        throw domainError(
          "VALIDATION_ERROR",
          `Refund ${input.amount} exceeds the customer's available advance credit`,
        );
      }
    }

    this.store.begin();
    try {
      const journal = this.deps.ledger.apply({
        businessId: input.businessId,
        source: { kind: "REFUND", id: refundId, action: "post" },
        effectiveDate: input.businessDate,
        description: input.reason,
        lines: [
          {
            account: STANDARD_ACCOUNT_CODES.CUSTOMER_ADVANCES,
            debit: input.amount,
            credit: Money.zero(),
            partyId: input.partyId,
          },
          { account: input.bankAccount, debit: Money.zero(), credit: input.amount },
        ],
        createdBy: input.createdBy,
      });
      const refund: Refund = {
        id: refundId,
        businessId: input.businessId,
        amount: input.amount,
        reason: input.reason,
        businessDate: input.businessDate,
        partyId: input.partyId,
        journalId: journal.id,
      };
      this.store.insertRefund(refund);
      this.store.appendAudit(
        newAuditEvent(input.businessId, "refund.post", "refund", refundId, this.deps.clock.now(), {
          actorId: input.createdBy,
          after: { amount: input.amount, reason: input.reason },
        }),
      );
      this.store.commit();
      return refund;
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /** Provider settlement: move clearing to bank, recognising fees and fee tax. */
  recordSettlement(input: {
    businessId: string;
    providerAccountId: string;
    grossAmount: Money;
    feeAmount: Money;
    feeTaxAmount: Money;
    businessDate: BusinessDate;
    bankAccount: string;
    reference?: string;
    settlementId?: string;
    createdBy?: string;
  }): Settlement {
    if (input.reference) {
      const existing = this.store.findSettlementByReference(input.businessId, input.reference);
      if (existing) {
        if (
          !existing.grossAmount.equals(input.grossAmount) ||
          !existing.netAmount.equals(input.grossAmount.sub(input.feeAmount).sub(input.feeTaxAmount))
        ) {
          throw domainError(
            "DUPLICATE_POSTING",
            `Settlement reference ${input.reference} was already recorded with different amounts`,
          );
        }
        return existing;
      }
    }
    if (!input.grossAmount.greaterThan(Money.zero())) {
      throw validationError("grossAmount", "Settlement gross amount must be positive");
    }
    if (input.feeAmount.isNegative() || input.feeTaxAmount.isNegative()) {
      throw validationError("feeAmount", "Settlement fees cannot be negative");
    }
    const net = input.grossAmount.sub(input.feeAmount).sub(input.feeTaxAmount);
    if (net.isNegative()) throw validationError("grossAmount", "Settlement net cannot be negative");
    this.requireActiveAccount(input.businessId, input.bankAccount);
    const settlementId = input.settlementId ?? newId("stl");

    this.store.begin();
    try {
      const journal = this.deps.ledger.apply({
        businessId: input.businessId,
        source: { kind: "SETTLEMENT", id: settlementId, action: "post" },
        effectiveDate: input.businessDate,
        description: `Provider settlement for ${input.providerAccountId}`,
        lines: [
          ...(net.isZero() ? [] : [{ account: input.bankAccount, debit: net, credit: Money.zero() }]),
          ...(input.feeAmount.isZero()
            ? []
            : [{ account: STANDARD_ACCOUNT_CODES.EXPENSES, debit: input.feeAmount, credit: Money.zero() }]),
          ...(input.feeTaxAmount.isZero()
            ? []
            : [{ account: STANDARD_ACCOUNT_CODES.INPUT_GST, debit: input.feeTaxAmount, credit: Money.zero() }]),
          {
            account: STANDARD_ACCOUNT_CODES.PROVIDER_CLEARING,
            debit: Money.zero(),
            credit: input.grossAmount,
          },
        ],
        createdBy: input.createdBy,
      });
      const settlement: Settlement = {
        id: settlementId,
        businessId: input.businessId,
        providerAccountId: input.providerAccountId,
        reference: input.reference,
        grossAmount: input.grossAmount,
        feeAmount: input.feeAmount,
        feeTaxAmount: input.feeTaxAmount,
        netAmount: net,
        businessDate: input.businessDate,
        journalId: journal.id,
      };
      this.store.insertSettlement(settlement);
      if (!input.feeTaxAmount.isZero()) {
        // Recorded input tax for the GST workpaper, not an ITC-eligible
        // purchase: there is no supplier/catalogue rule and no taxable base to
        // attribute to a rate. The GST service keeps the amount in register
        // totals and reconciliation but flags it unresolved instead of
        // inventing a rate bucket.
        const feeTaxFact: DocumentTaxFact = {
          businessId: input.businessId,
          documentType: "SETTLEMENT",
          documentId: settlementId,
          documentDate: input.businessDate,
          supplyType: "INTRASTATE",
          placeOfSupplyState: "",
          hsn: "SETTLEMENT_FEE",
          taxableValue: Money.zero(),
          taxLines: [{ component: "CGST", rate: Decimal.zero(), amount: input.feeTaxAmount }],
        };
        this.store.insertTaxFact(feeTaxFact);
      }
      this.store.appendAudit(
        newAuditEvent(input.businessId, "settlement.post", "settlement", settlementId, this.deps.clock.now(), {
          actorId: input.createdBy,
          after: { gross: input.grossAmount, net, reference: input.reference },
        }),
      );
      this.store.commit();
      return settlement;
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /** Unallocated portion of a receipt still available for allocation. */
  allocatedPaise(businessId: string, receiptId: string): Money {
    const allocations = this.store
      .listAllocations(businessId)
      .filter((a) => a.receiptId === receiptId && !a.reversedByAllocationId);
    return allocations.reduce((sum, a) => sum.add(a.amount), Money.zero());
  }

  unallocated(businessId: string, receiptId: string): Money {
    const receipt = this.requireReceipt(businessId, receiptId);
    return receipt.amount.sub(this.allocatedPaise(businessId, receiptId));
  }

  /** Invoice balance after posted credit notes and allocations. */
  invoiceOutstanding(businessId: string, invoiceId: string): Money {
    const invoice = this.store.getInvoice(businessId, invoiceId);
    if (!invoice) throw domainError("NOT_FOUND", `Invoice ${invoiceId} not found`);
    const allocated = this.store
      .listAllocations(businessId)
      .filter((a) => a.targetType === "INVOICE" && a.targetId === invoiceId && !a.reversedByAllocationId)
      .reduce((sum, a) => sum.add(a.amount), Money.zero());
    const credited = this.store
      .listCreditNotes(businessId)
      .filter((n) => n.invoiceId === invoiceId && n.status === "POSTED")
      .reduce((sum, n) => sum.add(n.totals.total), Money.zero());
    return invoice.totals.total.sub(credited).sub(allocated);
  }

  /**
   * Deterministic open-invoice suggestions for a receipt. Suggestions never
   * allocate; same-amount ambiguity remains a reviewer decision.
   */
  allocationSuggestions(businessId: string, receiptId: string): AllocationSuggestion[] {
    const receipt = this.requireReceipt(businessId, receiptId);
    if (!receipt.partyId) return [];
    return this.store
      .listInvoices(businessId)
      .filter((i) => i.status === "POSTED" && i.buyerPartyId === receipt.partyId)
      .map((invoice) => ({
        invoiceId: invoice.id,
        number: invoice.number,
        invoiceDate: invoice.invoiceDate,
        dueDate: invoice.dueDate,
        outstanding: this.invoiceOutstanding(businessId, invoice.id),
        overdue: (invoice.dueDate ?? invoice.invoiceDate) < receipt.businessDate,
      }))
      .filter((row) => row.outstanding.isPositive())
      .sort((a, b) => (a.invoiceDate < b.invoiceDate ? -1 : a.invoiceDate > b.invoiceDate ? 1 : 0));
  }

  private resolveTarget(
    businessId: string,
    item: AllocationItem,
    amount: Money,
    requestedByTarget: Map<string, Money>,
    receiptPartyId?: string,
  ): { account: string; partyId?: string } {
    if (item.targetType === "ADVANCE") {
      if (!item.partyId) throw validationError("partyId", "Advance allocation requires a party");
      const party = this.store.getParty(businessId, item.partyId);
      if (!party) throw domainError("NOT_FOUND", `Party ${item.partyId} not found`);
      if (!party.active) throw validationError("partyId", "Party is inactive");
      if (receiptPartyId && item.partyId !== receiptPartyId) {
        throw validationError("partyId", "Advance party does not match the receipt party");
      }
      return { account: STANDARD_ACCOUNT_CODES.CUSTOMER_ADVANCES, partyId: item.partyId };
    }
    if (!item.targetId) throw validationError("targetId", "Invoice allocation requires a target invoice");
    const invoice = this.store.getInvoice(businessId, item.targetId);
    if (!invoice) throw domainError("NOT_FOUND", `Invoice ${item.targetId} not found`);
    if (invoice.status !== "POSTED") {
      throw domainError("INVALID_STATE_TRANSITION", "An invoice can only receive payment after posting");
    }
    if (item.partyId && item.partyId !== invoice.buyerPartyId) {
      throw validationError("partyId", "Allocation party does not own the target invoice");
    }
    if (receiptPartyId && receiptPartyId !== invoice.buyerPartyId) {
      throw validationError("partyId", "Receipt party does not own the target invoice");
    }
    const remaining = this.invoiceOutstanding(businessId, item.targetId).sub(
      requestedByTarget.get(`INVOICE:${item.targetId}`) ?? Money.zero(),
    );
    if (amount.greaterThan(remaining)) {
      throw domainError(
        "ALLOCATION_EXCEEDS_AMOUNT",
        `Allocation ${amount} exceeds invoice ${invoice.number} remaining ${remaining}`,
      );
    }
    return { account: STANDARD_ACCOUNT_CODES.RECEIVABLES, partyId: invoice.buyerPartyId };
  }

  private requireActiveAccount(businessId: string, code: string): void {
    const account = this.store.getAccount(businessId, code);
    if (!account) throw domainError("NOT_FOUND", `Account ${code} not found`);
    if (!account.active) throw validationError("account", `Account ${code} is inactive`);
  }

  private defaultClearingAccount(businessId: string, method: ReceiptMethod): string {
    if (method === "CASH") return STANDARD_ACCOUNT_CODES.CASH;
    if (method === "UPI" || method === "CARD") return STANDARD_ACCOUNT_CODES.PROVIDER_CLEARING;
    if (method === "BANK_TRANSFER") {
      const bank = this.store.listAccounts(businessId).find((a) => a.control === "BANK" && a.active);
      if (bank) return bank.code;
    }
    throw domainError("VALIDATION_ERROR", `Receipt method ${method} requires an explicit clearingAccount`);
  }

  private requireReceipt(businessId: string, id: string): Receipt {
    const receipt = this.store.getReceipt(businessId, id);
    if (!receipt) throw domainError("NOT_FOUND", `Receipt ${id} not found`);
    return receipt;
  }
}
