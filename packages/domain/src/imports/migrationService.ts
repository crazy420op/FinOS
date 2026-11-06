import type { Instant } from "../dates.js";
import { domainError, validationError } from "../errors.js";
import { newId } from "../ids.js";
import type { LedgerService } from "../ledger/ledgerService.js";
import { STANDARD_ACCOUNT_CODES } from "../ledger/chart.js";
import type { LedgerStore } from "../ledger/store.js";
import type { AuditStore } from "../port/audit.js";
import { newAuditEvent } from "../port/audit.js";
import type { OutboxStore } from "../port/outbox.js";
import { newOutboxMessage } from "../port/outbox.js";
import type { InventoryStore } from "../inventory/store.js";
import type { InventoryService } from "../inventory/inventoryService.js";
import { Decimal, Money } from "../money/index.js";
import type { OpeningBalanceInput, OpeningItem, OpeningItemStore } from "./types.js";

export interface MigrationDeps {
  store: LedgerStore & InventoryStore & OpeningItemStore & AuditStore & OutboxStore;
  ledger: LedgerService;
  inventory: InventoryService;
  clock: { now(): Instant };
}

/**
 * Opening-balance migration. Posts the opening trial balance once (opening
 * equity carries the balancing figure), attaches AR/AP open-item detail and
 * seeds stock costing without double-posting the control balances.
 */
export class MigrationService {
  constructor(private readonly deps: MigrationDeps) {}

  postOpeningBalances(input: OpeningBalanceInput, actorId?: string): { journalId: string; openingItems: OpeningItem[] } {
    if (this.deps.store.hasOpeningBalances(input.businessId)) {
      throw domainError("DUPLICATE_POSTING", "Opening balances already posted for this business");
    }

    // 1. Trial balance must balance.
    const totalDebit = input.trialBalance.reduce((s, l) => s.add(l.debit), Money.zero());
    const totalCredit = input.trialBalance.reduce((s, l) => s.add(l.credit), Money.zero());
    if (!totalDebit.equals(totalCredit)) {
      throw domainError("UNBALANCED_JOURNAL", `Opening trial balance is unbalanced: debit ${totalDebit} vs credit ${totalCredit}`);
    }

    // 2. Subledger detail must reconcile to control accounts.
    const receivableControl = this.controlValue(input, STANDARD_ACCOUNT_CODES.RECEIVABLES);
    const payableControl = this.controlValue(input, STANDARD_ACCOUNT_CODES.PAYABLES);
    const inventoryControl = this.controlValue(input, STANDARD_ACCOUNT_CODES.INVENTORY);

    const arDetail = input.openReceivables.reduce((s, i) => s.add(i.amount), Money.zero());
    const apDetail = input.openPayables.reduce((s, i) => s.add(i.amount), Money.zero());
    const stockDetail = input.openingStock.reduce((s, i) => s.add(i.value), Money.zero());

    if (!receivableControl.equals(arDetail)) {
      throw domainError("VALIDATION_ERROR", `AR detail ${arDetail} does not equal receivables control ${receivableControl}`);
    }
    if (!payableControl.equals(apDetail)) {
      throw domainError("VALIDATION_ERROR", `AP detail ${apDetail} does not equal payables control ${payableControl}`);
    }
    if (!inventoryControl.equals(stockDetail)) {
      throw domainError("VALIDATION_ERROR", `Stock detail ${stockDetail} does not equal inventory control ${inventoryControl}`);
    }

    this.deps.store.begin();
    try {
      const journal = this.deps.ledger.apply({
        businessId: input.businessId,
        source: { kind: "OPENING_BALANCE", id: newId("open"), action: "post" },
        effectiveDate: input.cutoffDate,
        description: "Opening balances",
        lines: input.trialBalance.map((l) => ({
          account: l.account,
          debit: l.debit,
          credit: l.credit,
        })),
        createdBy: actorId,
      });

      // 3. Seed stock costing (no journal; control balance already posted above).
      // Each row needs its own source action: several items share one opening
      // journal, and source/action must be unique per movement.
      for (const [index, stock] of input.openingStock.entries()) {
        if (!stock.quantity.greaterThan(Decimal.zero())) {
          throw validationError("openingStock", `Opening stock row ${index + 1} must have positive quantity`);
        }
        if (stock.value.isNegative()) {
          throw validationError("openingStock", `Opening stock row ${index + 1} cannot have negative value`);
        }
        this.deps.inventory.receive(
          input.businessId,
          stock.itemId,
          stock.locationId,
          stock.quantity,
          stock.value,
          {
            kind: "OPENING_STOCK",
            id: journal.id,
            action: `seed:${stock.itemId}:${stock.locationId}:${index + 1}`,
          },
          input.cutoffDate,
          "Opening stock",
        );
      }

      // 4. Attach AR/AP open-item detail (not posted again).
      const openingItems: OpeningItem[] = [];
      for (const item of input.openReceivables) {
        openingItems.push({
          id: newId("ar"),
          businessId: input.businessId,
          type: "RECEIVABLE",
          partyId: item.partyId,
          reference: item.reference,
          amount: item.amount,
          dueDate: item.dueDate,
        });
      }
      for (const item of input.openPayables) {
        openingItems.push({
          id: newId("ap"),
          businessId: input.businessId,
          type: "PAYABLE",
          partyId: item.supplierId,
          reference: item.reference,
          amount: item.amount,
          dueDate: item.dueDate,
        });
      }
      for (const item of openingItems) this.deps.store.insertOpeningItem(item);

      this.deps.store.markOpeningBalancesPosted(input.businessId);
      this.deps.store.appendAudit(
        newAuditEvent(input.businessId, "migration.open", "business", input.businessId, this.deps.clock.now(), {
          actorId,
          after: { cutoffDate: input.cutoffDate },
        }),
      );
      this.deps.store.appendOutbox(
        newOutboxMessage(input.businessId, "business", input.businessId, "opening.posted", this.deps.clock.now(), {
          cutoffDate: input.cutoffDate,
        }),
      );
      this.deps.store.commit();
      return { journalId: journal.id, openingItems };
    } catch (err) {
      this.deps.store.rollback();
      throw err;
    }
  }

  private controlValue(input: OpeningBalanceInput, code: string): Money {
    const line = input.trialBalance.find((l) => l.account === code);
    if (!line) return Money.zero();
    return line.debit.sub(line.credit);
  }
}
