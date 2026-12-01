import type { BusinessDate, Instant } from "../dates.js";
import { domainError, validationError } from "../errors.js";
import { newId } from "../ids.js";
import type { AuditStore } from "../port/audit.js";
import { newAuditEvent } from "../port/audit.js";
import type { OutboxStore } from "../port/outbox.js";
import { newOutboxMessage } from "../port/outbox.js";
import type { LedgerStore } from "../ledger/store.js";
import { STANDARD_ACCOUNT_CODES } from "../ledger/chart.js";
import type { LedgerService } from "../ledger/ledgerService.js";
import type { InventoryStore } from "../inventory/store.js";
import type { InventoryService } from "../inventory/inventoryService.js";
import type { CatalogueStore } from "../catalogue/store.js";
import type { PartyStore } from "../parties/store.js";
import type { TaxStore } from "../tax/store.js";
import type { TaxService } from "../tax/taxService.js";
import { Decimal, Money, MONEY_SCALE, proratePaise } from "../money/index.js";
import { allocateDocumentNumber } from "../series.js";
import type { SalesStore } from "./store.js";
import type {
  CreditNote,
  CreditNoteLine,
  Invoice,
  InvoiceLine,
  InvoiceLineInput,
  InvoiceTotals,
  PartySnapshot,
} from "./types.js";

export interface CreateInvoiceDraftInput {
  businessId: string;
  buyerPartyId: string;
  invoiceDate: BusinessDate;
  dueDate?: BusinessDate;
  /** ISO state code of the place of supply, e.g. "27". */
  placeOfSupply: string;
  supplyType: "INTRASTATE" | "INTERSTATE";
  lines: InvoiceLineInput[];
  notes?: string;
  createdBy?: string;
}

export interface CreditNoteInput {
  businessId: string;
  invoiceId: string;
  businessDate: BusinessDate;
  reason: string;
  lines: Array<{ invoiceLineId: string; quantity: Decimal }>;
  /** Client-supplied id makes the whole command idempotent under retries. */
  creditNoteId?: string;
  createdBy?: string;
}

export interface SalesDeps {
  store: SalesStore &
    PartyStore &
    CatalogueStore &
    TaxStore &
    InventoryStore &
    LedgerStore &
    AuditStore &
    OutboxStore;
  ledger: LedgerService;
  tax: TaxService;
  inventory: InventoryService;
  clock: { now(): Instant };
  /** GST state code of the seller; default Maharashtra for the prototype. */
  sellerState?: string;
}

export class SalesService {
  constructor(private readonly deps: SalesDeps) {}

  private get store(): SalesDeps["store"] {
    return this.deps.store;
  }

  private get sellerState(): string {
    return this.deps.sellerState ?? "27";
  }

  /** Compute per-line taxable value, tax and totals (rounding policy: HALF_UP to paise). */
  computeLine(
    businessId: string,
    input: InvoiceLineInput,
    supplyType: "INTRASTATE" | "INTERSTATE",
    date: BusinessDate,
  ): InvoiceLine {
    this.validateLine(input);
    const gross = input.quantity.mul(input.unitPrice);
    const factor = Decimal.one().sub(input.discountRate);
    const net = gross.mul(factor);
    const taxableValue = Money.fromPaise(net.round(MONEY_SCALE, "HALF_UP").unscaled);

    const taxCategoryId = this.resolveTaxCategory(businessId, input);
    const rule = this.deps.tax.requireRule(businessId, taxCategoryId, supplyType, date);
    const calc = this.deps.tax.calculate(taxableValue, rule);

    return {
      ...input,
      taxCategoryId,
      taxableValue,
      taxLines: calc.taxLines,
      taxAmount: calc.totalTax,
      lineTotal: calc.total,
    };
  }

  private totals(lines: InvoiceLine[]): InvoiceTotals {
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

  createDraft(input: CreateInvoiceDraftInput): Invoice {
    this.validateDraftInput(input);
    const now = this.deps.clock.now();
    const lines = input.lines.map((l) =>
      this.computeLine(input.businessId, l, input.supplyType, input.invoiceDate),
    );
    const invoice: Invoice = {
      id: newId("inv"),
      businessId: input.businessId,
      seriesId: "",
      number: "",
      status: "DRAFT",
      version: 1,
      buyerPartyId: input.buyerPartyId,
      buyerSnapshot: this.snapshotParty(input.businessId, input.buyerPartyId),
      placeOfSupply: input.placeOfSupply,
      supplyType: input.supplyType,
      invoiceDate: input.invoiceDate,
      dueDate: input.dueDate,
      notes: input.notes,
      lines,
      totals: this.totals(lines),
      journalIds: [],
      createdAt: now,
    };
    this.store.insertInvoice(invoice);
    return invoice;
  }

  updateDraft(
    businessId: string,
    id: string,
    expectedVersion: number,
    input: Omit<CreateInvoiceDraftInput, "businessId" | "createdBy">,
  ): Invoice {
    const existing = this.store.getInvoice(businessId, id);
    if (!existing) throw domainError("NOT_FOUND", `Invoice ${id} not found`);
    if (existing.status !== "DRAFT" && existing.status !== "VALIDATED") {
      throw domainError("INVALID_STATE_TRANSITION", "Only draft or validated invoices can be edited");
    }
    this.validateDraftInput({ businessId, ...input });
    const lines = input.lines.map((l) =>
      this.computeLine(businessId, l, input.supplyType, input.invoiceDate),
    );
    const updated: Invoice = {
      ...existing,
      status: "DRAFT",
      buyerPartyId: input.buyerPartyId,
      buyerSnapshot: this.snapshotParty(businessId, input.buyerPartyId),
      placeOfSupply: input.placeOfSupply,
      supplyType: input.supplyType,
      invoiceDate: input.invoiceDate,
      dueDate: input.dueDate,
      notes: input.notes,
      lines,
      totals: this.totals(lines),
      version: existing.version + 1,
    };
    this.store.updateInvoice(updated, expectedVersion);
    return updated;
  }

  /**
   * Validate a draft without posting; returns the frozen computed lines and
   * moves the document to VALIDATED. Posting recomputes once more so a
   * validated document cannot be changed by a later tax-rule edit.
   */
  validateDraft(businessId: string, id: string): { lines: InvoiceLine[]; totals: InvoiceTotals } {
    const invoice = this.store.getInvoice(businessId, id);
    if (!invoice) throw domainError("NOT_FOUND", `Invoice ${id} not found`);
    if (invoice.status === "POSTED") return { lines: invoice.lines, totals: invoice.totals };
    if (invoice.status === "CANCELLED") {
      throw domainError("INVALID_STATE_TRANSITION", "A cancelled invoice cannot be validated");
    }
    this.validateDraftInput({ ...invoice, businessId, lines: invoice.lines });
    const lines = invoice.lines.map((l) =>
      this.computeLine(businessId, l, invoice.supplyType, invoice.invoiceDate),
    );
    const totals = this.totals(lines);
    if (invoice.status === "DRAFT") {
      this.store.updateInvoice(
        { ...invoice, status: "VALIDATED", lines, totals, version: invoice.version + 1 },
        invoice.version,
      );
    }
    return { lines, totals };
  }

  /**
   * Post a draft: allocate a number, freeze details, issue stock, post the
   * invoice and COGS journals, and mark the document POSTED in one transaction.
   * Re-posting the same invoice id is idempotent.
   */
  post(businessId: string, id: string, actorId?: string): Invoice {
    const invoice = this.store.getInvoice(businessId, id);
    if (!invoice) throw domainError("NOT_FOUND", `Invoice ${id} not found`);
    if (invoice.status === "POSTED") return invoice;
    if (invoice.status === "CANCELLED") {
      throw domainError("INVALID_STATE_TRANSITION", "A cancelled invoice cannot be posted");
    }

    this.validateDraftInput({ ...invoice, businessId, lines: invoice.lines });
    const lines = invoice.lines.map((l) =>
      this.computeLine(businessId, l, invoice.supplyType, invoice.invoiceDate),
    );
    const totals = this.totals(lines);

    this.store.begin();
    try {
      const { series, number } = this.allocateInvoiceNumber(businessId, invoice);

      // 1. Stock issue and COGS. One movement per invoice line: two lines for
      // the same item must not collide on the source/action key.
      const cogsLines: InvoiceLine[] = lines.map((line) => {
        if (!line.itemId) return { ...line };
        const { cogs } = this.deps.inventory.issue(
          businessId,
          line.itemId,
          this.primaryLocationId(businessId),
          line.quantity,
          { kind: "SALE_ISSUE", id: invoice.id, action: `issue:${line.id}` },
          invoice.invoiceDate,
        );
        return { ...line, cogs };
      });

      // 2. Invoice journal: receivables = total, sales = taxable, output GST = tax.
      const journalLines = [
        {
          account: STANDARD_ACCOUNT_CODES.RECEIVABLES,
          debit: totals.total,
          credit: Money.zero(),
          partyId: invoice.buyerPartyId,
        },
        {
          account: STANDARD_ACCOUNT_CODES.SALES,
          debit: Money.zero(),
          credit: totals.taxable,
        },
        ...(totals.tax.isZero()
          ? []
          : [
              {
                account: STANDARD_ACCOUNT_CODES.OUTPUT_GST,
                debit: Money.zero(),
                credit: totals.tax,
              },
            ]),
      ];
      const invoiceJournal = this.deps.ledger.apply({
        businessId,
        source: { kind: "INVOICE", id: invoice.id, action: "post" },
        effectiveDate: invoice.invoiceDate,
        description: `Invoice ${number}`,
        lines: journalLines,
        createdBy: actorId,
      });

      // 3. COGS journal (only if any stock was consumed).
      const cogsTotal = cogsLines.reduce((sum, l) => sum.add(l.cogs ?? Money.zero()), Money.zero());
      if (!cogsTotal.isZero()) {
        this.deps.ledger.apply({
          businessId,
          source: { kind: "STOCK_MOVEMENT", id: invoice.id, action: "cogs" },
          effectiveDate: invoice.invoiceDate,
          description: `Cost of goods sold for invoice ${number}`,
          lines: [
            { account: STANDARD_ACCOUNT_CODES.COGS, debit: cogsTotal, credit: Money.zero() },
            { account: STANDARD_ACCOUNT_CODES.INVENTORY, debit: Money.zero(), credit: cogsTotal },
          ],
          createdBy: actorId,
        });
      }

      // 4. Tax facts.
      const buyer = this.store.getParty(businessId, invoice.buyerPartyId);
      for (const line of cogsLines) {
        const rule = this.deps.tax.requireRule(
          businessId,
          line.taxCategoryId!,
          invoice.supplyType,
          invoice.invoiceDate,
        );
        this.store.insertTaxFact({
          businessId,
          documentType: "INVOICE",
          documentId: invoice.id,
          documentDate: invoice.invoiceDate,
          ruleId: rule.id,
          supplyType: invoice.supplyType,
          placeOfSupplyState: invoice.placeOfSupply,
          partyId: invoice.buyerPartyId,
          partyGstin: buyer?.gstin,
          hsn: line.hsn,
          taxableValue: line.taxableValue,
          taxLines: line.taxLines,
        });
      }

      const now = this.deps.clock.now();
      const posted: Invoice = {
        ...invoice,
        seriesId: series.id,
        number,
        status: "POSTED",
        version: invoice.version + 1,
        buyerSnapshot: this.snapshotParty(businessId, invoice.buyerPartyId),
        lines: cogsLines,
        totals,
        journalIds: [invoiceJournal.id],
        postedAt: now,
      };
      this.store.insertInvoiceReplacingDraft(posted);

      this.store.appendAudit(
        newAuditEvent(businessId, "invoice.post", "invoice", invoice.id, now, {
          actorId,
          after: { number: posted.number, totals },
        }),
      );
      this.store.appendOutbox(
        newOutboxMessage(businessId, "invoice", invoice.id, "invoice.posted", now, {
          number: posted.number,
          total: totals.total,
        }),
      );
      this.store.commit();
      return posted;
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /**
   * Credit note: reduces the receivable and reverses sales/output tax in
   * proportion to the original invoice line. Physical goods are restored to
   * stock at their original posted COGS; a linked COGS reversal keeps the
   * inventory control account aligned with the costing subledger.
   */
  recordCreditNote(input: CreditNoteInput): CreditNote {
    const creditId = input.creditNoteId ?? newId("cn");
    const existing = this.store.getCreditNote(input.businessId, creditId);
    if (existing) return existing;
    if (!input.reason.trim()) throw validationError("reason", "A credit note reason is required");
    if (!input.lines.length) throw validationError("lines", "A credit note requires at least one line");
    const invoice = this.store.getInvoice(input.businessId, input.invoiceId);
    if (!invoice) throw domainError("NOT_FOUND", `Invoice ${input.invoiceId} not found`);
    if (invoice.status !== "POSTED") {
      throw domainError("INVALID_STATE_TRANSITION", "A credit note requires a posted invoice");
    }
    if (input.businessDate < invoice.invoiceDate) {
      throw validationError("businessDate", "Credit note date cannot precede the invoice date");
    }

    const previous = this.store
      .listCreditNotes(input.businessId)
      .filter((n) => n.invoiceId === invoice.id && n.status === "POSTED");
    const lines: CreditNoteLine[] = input.lines.map((requested) => {
      const original = invoice.lines.find((l) => l.id === requested.invoiceLineId);
      if (!original) {
        throw domainError("NOT_FOUND", `Invoice line ${requested.invoiceLineId} not found on ${invoice.number}`);
      }
      if (!requested.quantity.greaterThan(Decimal.zero())) {
        throw validationError("quantity", "Credit quantity must be positive");
      }
      const alreadyCredited = previous
        .flatMap((n) => n.lines)
        .filter((l) => l.invoiceLineId === original.id)
        .reduce((sum, l) => sum.add(l.quantity), Decimal.zero());
      const available = original.quantity.sub(alreadyCredited);
      if (requested.quantity.greaterThan(available)) {
        throw domainError(
          "VALIDATION_ERROR",
          `Credit quantity ${requested.quantity} exceeds ${available} available on invoice line ${original.id}`,
        );
      }
      // Public callers may pass quantities at any scale; align both scales
      // before the HALF_UP proration so a 1.500 qty and a 1.5 base agree.
      const taxableValue = Money.fromPaise(
        proratePaise(original.taxableValue.paise, requested.quantity, original.quantity),
      );
      const taxLines = original.taxLines.map((taxLine) => ({
        component: taxLine.component,
        rate: taxLine.rate,
        amount: Money.fromPaise(
          proratePaise(taxLine.amount.paise, requested.quantity, original.quantity),
        ),
      }));
      const taxAmount = taxLines.reduce((sum, l) => sum.add(l.amount), Money.zero());
      return {
        ...original,
        invoiceLineId: original.id,
        quantity: requested.quantity,
        taxableValue,
        taxLines,
        taxAmount,
        lineTotal: taxableValue.add(taxAmount),
        cogs: original.cogs
          ? Money.fromPaise(
              proratePaise(original.cogs.paise, requested.quantity, original.quantity),
            )
          : undefined,
      };
    });
    const totals = this.totals(lines);

    this.store.begin();
    try {
      const now = this.deps.clock.now();
      const { number } = allocateDocumentNumber(
        this.store,
        input.businessId,
        "CREDIT_NOTE",
        input.businessDate,
      );

      // 1. Restore physical stock at the original sold cost.
      let restoredCost = Money.zero();
      for (const line of lines) {
        if (!line.itemId) continue;
        const cost = line.cogs ?? Money.zero();
        if (line.quantity.isZero()) continue;
        this.deps.inventory.receive(
          input.businessId,
          line.itemId,
          this.primaryLocationId(input.businessId),
          line.quantity,
          cost,
          { kind: "SALES_RETURN", id: creditId, action: `return:${line.invoiceLineId}` },
          input.businessDate,
          input.reason,
        );
        restoredCost = restoredCost.add(cost);
      }

      // 2. Sales/tax reversal.
      const journal = this.deps.ledger.apply({
        businessId: input.businessId,
        source: { kind: "CREDIT_NOTE", id: creditId, action: "post" },
        effectiveDate: input.businessDate,
        description: `Credit note ${number}: ${input.reason}`,
        lines: [
          {
            account: STANDARD_ACCOUNT_CODES.SALES,
            debit: totals.taxable,
            credit: Money.zero(),
          },
          ...(totals.tax.isZero()
            ? []
            : [
                {
                  account: STANDARD_ACCOUNT_CODES.OUTPUT_GST,
                  debit: totals.tax,
                  credit: Money.zero(),
                },
              ]),
          {
            account: STANDARD_ACCOUNT_CODES.RECEIVABLES,
            debit: Money.zero(),
            credit: totals.total,
            partyId: invoice.buyerPartyId,
          },
        ],
        createdBy: input.createdBy,
      });

      // 3. COGS reversal for returned goods.
      let stockJournalId: string | undefined;
      if (!restoredCost.isZero()) {
        stockJournalId = this.deps.ledger.apply({
          businessId: input.businessId,
          source: { kind: "STOCK_MOVEMENT", id: creditId, action: "cogs-return" },
          effectiveDate: input.businessDate,
          description: `Stock restored by credit note ${number}`,
          lines: [
            { account: STANDARD_ACCOUNT_CODES.INVENTORY, debit: restoredCost, credit: Money.zero() },
            { account: STANDARD_ACCOUNT_CODES.COGS, debit: Money.zero(), credit: restoredCost },
          ],
          createdBy: input.createdBy,
        }).id;
      }

      // 4. Negative tax facts for the GST workpapers.
      const buyer = this.store.getParty(input.businessId, invoice.buyerPartyId);
      for (const line of lines) {
        const rule = this.deps.tax.requireRule(
          input.businessId,
          line.taxCategoryId!,
          invoice.supplyType,
          input.businessDate,
        );
        this.store.insertTaxFact({
          businessId: input.businessId,
          documentType: "CREDIT_NOTE",
          documentId: creditId,
          documentDate: input.businessDate,
          ruleId: rule.id,
          supplyType: invoice.supplyType,
          placeOfSupplyState: invoice.placeOfSupply,
          partyId: invoice.buyerPartyId,
          partyGstin: buyer?.gstin,
          hsn: line.hsn,
          taxableValue: line.taxableValue.negate(),
          taxLines: line.taxLines.map((t) => ({ ...t, amount: t.amount.negate() })),
        });
      }

      const note: CreditNote = {
        id: creditId,
        businessId: input.businessId,
        number,
        status: "POSTED",
        invoiceId: invoice.id,
        buyerPartyId: invoice.buyerPartyId,
        businessDate: input.businessDate,
        reason: input.reason,
        lines,
        totals,
        journalIds: [journal.id],
        stockJournalId,
        createdAt: now,
        postedAt: now,
        createdBy: input.createdBy,
      };
      this.store.insertCreditNote(note);
      this.store.appendAudit(
        newAuditEvent(input.businessId, "credit_note.post", "credit_note", creditId, now, {
          actorId: input.createdBy,
          after: { invoiceId: invoice.id, totals, reason: input.reason },
        }),
      );
      this.store.appendOutbox(
        newOutboxMessage(input.businessId, "credit_note", creditId, "credit_note.posted", now, {
          number,
          total: totals.total,
        }),
      );
      this.store.commit();
      return note;
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /** Total of credit notes posted against an invoice (for collection checks). */
  creditedTotal(businessId: string, invoiceId: string): Money {
    return this.store
      .listCreditNotes(businessId)
      .filter((n) => n.invoiceId === invoiceId && n.status === "POSTED")
      .reduce((sum, n) => sum.add(n.totals.total), Money.zero());
  }

  cancelDraft(businessId: string, id: string, reason: string, actorId?: string): Invoice {
    const invoice = this.store.getInvoice(businessId, id);
    if (!invoice) throw domainError("NOT_FOUND", `Invoice ${id} not found`);
    if (invoice.status !== "DRAFT" && invoice.status !== "VALIDATED") {
      throw domainError("INVALID_STATE_TRANSITION", "Only unposted invoices can be cancelled");
    }
    if (!reason.trim()) throw validationError("reason", "A cancellation reason is required");
    const cancelled: Invoice = {
      ...invoice,
      status: "CANCELLED",
      version: invoice.version + 1,
      cancelledAt: this.deps.clock.now(),
      cancellationReason: reason,
    };
    this.store.updateInvoice(cancelled, invoice.version);
    this.store.appendAudit(
      newAuditEvent(businessId, "invoice.cancel", "invoice", id, this.deps.clock.now(), {
        actorId,
        reason,
      }),
    );
    return cancelled;
  }

  private allocateInvoiceNumber(
    businessId: string,
    invoice: Invoice,
  ): { series: { id: string }; number: string } {
    // The series row is locked/updated in the caller's transaction. A number
    // collision is impossible in normal operation but the loop protects
    // against a manually imported legacy series.
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      const allocated = allocateDocumentNumber(this.store, businessId, "INVOICE", invoice.invoiceDate);
      if (!this.store.hasInvoiceNumber(businessId, allocated.series.id, allocated.number)) {
        return { series: allocated.series, number: allocated.number };
      }
    }
    throw domainError("INVARIANT_VIOLATION", "Could not allocate a unique invoice number");
  }

  private primaryLocationId(businessId: string): string {
    const location =
      this.store.getDefaultLocation(businessId) ??
      this.store.listLocations(businessId).find((l) => l.active && l.isDefault) ??
      this.store.listLocations(businessId).find((l) => l.active);
    if (!location) throw domainError("NOT_FOUND", "No active stock location");
    return location.id;
  }

  private resolveTaxCategory(businessId: string, line: InvoiceLineInput): string {
    if (line.itemId) {
      const item = this.store.getItem(businessId, line.itemId);
      if (!item) throw domainError("NOT_FOUND", `Item ${line.itemId} not found`);
      if (!item.active) throw validationError("itemId", `Item ${item.sku} is inactive`);
      return item.taxCategoryId;
    }
    if (line.taxCategoryId) {
      if (!this.store.getTaxCategory(businessId, line.taxCategoryId)) {
        throw domainError("NOT_FOUND", `Tax category ${line.taxCategoryId} not found`);
      }
      return line.taxCategoryId;
    }
    throw validationError("taxCategoryId", "Line requires an item or a tax category");
  }

  private snapshotParty(businessId: string, partyId: string): PartySnapshot {
    const party = this.store.getParty(businessId, partyId);
    if (!party) throw domainError("NOT_FOUND", `Party ${partyId} not found`);
    return {
      partyId,
      name: party.name,
      gstin: party.gstin,
      stateCode: party.addresses[0]?.stateCode ?? "",
      addressLines: party.addresses.map((a) => [a.line1, a.line2, a.city, a.pincode].filter(Boolean).join(", ")),
    };
  }

  private validateLine(input: InvoiceLineInput): void {
    if (!input.id) throw validationError("id", "Each line requires a stable id");
    if (!input.description.trim()) throw validationError("description", "Line description is required");
    if (!input.quantity.greaterThan(Decimal.zero())) {
      throw validationError("quantity", "Line quantity must be positive");
    }
    if (input.unitPrice.isNegative()) throw validationError("unitPrice", "Unit price cannot be negative");
    if (input.discountRate.isNegative() || input.discountRate.greaterThan(Decimal.one())) {
      throw validationError("discountRate", "Discount rate must be between 0 and 1");
    }
    if (!input.unit.trim()) throw validationError("unit", "Unit is required");
    if (!input.hsn.trim()) throw validationError("hsn", "HSN/SAC is required");
  }

  private validateDraftInput(input: CreateInvoiceDraftInput): void {
    if (!input.lines.length) throw validationError("lines", "Invoice must have at least one line");
    if (!input.buyerPartyId) throw validationError("buyerPartyId", "Buyer is required");
    const buyer = this.store.getParty(input.businessId, input.buyerPartyId);
    if (!buyer) throw domainError("NOT_FOUND", `Buyer ${input.buyerPartyId} not found`);
    if (!buyer.active) throw validationError("buyerPartyId", "Buyer is inactive");
    if (buyer.kind === "SUPPLIER") throw validationError("buyerPartyId", "Party is not a customer");
    if (!/^\d{2}$/.test(input.placeOfSupply)) {
      throw validationError("placeOfSupply", "Place of supply must be a two-digit GST state code");
    }
    const derived = this.deps.tax.determineSupplyType(this.sellerState, input.placeOfSupply);
    if (input.supplyType !== derived) {
      throw validationError(
        "supplyType",
        `Supply type ${input.supplyType} conflicts with seller state ${this.sellerState} and place of supply ${input.placeOfSupply}`,
      );
    }
    if (input.dueDate && input.dueDate < input.invoiceDate) {
      throw validationError("dueDate", "Due date cannot precede the invoice date");
    }
    const ids = new Set<string>();
    for (const line of input.lines) {
      this.validateLine(line);
      if (ids.has(line.id)) throw validationError("lines", `Duplicate line id ${line.id}`);
      ids.add(line.id);
    }
  }
}
