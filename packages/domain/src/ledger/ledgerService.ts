import type { Instant } from "../dates.js";
import { accountingPeriodOf } from "../dates.js";
import { domainError } from "../errors.js";
import { newId } from "../ids.js";
import { Money } from "../money/index.js";
import type { AuditStore } from "../port/audit.js";
import { newAuditEvent } from "../port/audit.js";
import type { OutboxStore } from "../port/outbox.js";
import { newOutboxMessage } from "../port/outbox.js";
import type { LedgerStore } from "./store.js";
import type {
  AccountingPeriod,
  Journal,
  JournalLine,
  JournalSource,
  PostingInstruction,
} from "./types.js";

export interface Clock {
  now(): Instant;
}

export const systemClock: Clock = {
  now: () => new Date().toISOString(),
};

export interface LedgerDeps {
  store: LedgerStore;
  audit: AuditStore;
  outbox: OutboxStore;
  clock: Clock;
}

/** Control accounts that require a subledger party reference on adjustments. */
const SUBLEDGER_CONTROLS = new Set(["RECEIVABLES", "PAYABLES"]);

export class LedgerService {
  constructor(private readonly deps: LedgerDeps) {}

  private get store(): LedgerStore {
    return this.deps.store;
  }

  private now(): Instant {
    return this.deps.clock.now();
  }

  /** Post a balanced, validated journal atomically (own transaction). */
  post(instruction: PostingInstruction): Journal {
    this.store.begin();
    try {
      const journal = this.apply(instruction);
      this.store.commit();
      return journal;
    } catch (err) {
      this.store.rollback();
      throw err;
    }
  }

  /**
   * Validate and persist a journal without managing the transaction. Callers
   * that compose multiple writes (e.g. invoice + stock movement) begin and
   * commit the surrounding transaction themselves.
   */
  apply(instruction: PostingInstruction): Journal {
    const { businessId } = instruction;
    const lines = this.validateLines(businessId, instruction.lines);
    const periodKey = accountingPeriodOf(instruction.effectiveDate);

    if (this.store.hasPostedSource(businessId, instruction.source)) {
      if (instruction.idempotent) {
        const existing = this.store
          .listJournals(businessId)
          .find(
            (j) =>
              j.source.kind === instruction.source.kind &&
              j.source.id === instruction.source.id &&
              j.source.action === instruction.source.action,
          );
        if (existing) return existing;
      }
      throw domainError(
        "DUPLICATE_POSTING",
        `Source ${instruction.source.kind}/${instruction.source.id} action "${instruction.source.action}" already posted`,
      );
    }

    // Replaying an existing journal is a read; only new postings need an open period.
    this.ensurePeriodOpen(businessId, periodKey);

    const createdAt = this.now();
    const journal: Journal = {
      id: newId("jnl"),
      businessId,
      source: instruction.source,
      effectiveDate: instruction.effectiveDate,
      periodKey,
      description: instruction.description,
      lines,
      createdAt,
      createdBy: instruction.createdBy,
    };

    this.store.insertJournal(journal);
    this.deps.audit.appendAudit(
      newAuditEvent(businessId, "journal.post", "journal", journal.id, createdAt, {
        actorId: instruction.createdBy,
        after: { source: journal.source, periodKey },
      }),
    );
    this.deps.outbox.appendOutbox(
      newOutboxMessage(businessId, "journal", journal.id, "journal.posted", createdAt, {
        source: journal.source,
        periodKey,
      }),
    );
    return journal;
  }

  /** Post a manual adjustment. Control-account lines require a subledger party. */
  postAdjustment(instruction: Omit<PostingInstruction, "source"> & { reason: string }): Journal {
    for (const line of instruction.lines) {
      const account = this.store.getAccount(instruction.businessId, line.account);
      if (!account) {
        throw domainError("NOT_FOUND", `Unknown account ${line.account}`);
      }
      if (account.control && SUBLEDGER_CONTROLS.has(account.control) && !line.partyId) {
        throw domainError(
          "VALIDATION_ERROR",
          `Account ${line.account} is a subledger control account; a party reference is required`,
        );
      }
    }
    const source: JournalSource = {
      kind: "JOURNAL_ADJUSTMENT",
      id: newId("adj"),
      action: "adjust",
    };
    return this.post({ ...instruction, source });
  }

  /** Reverse a posted journal through a linked reversal journal. */
  reverse(
    businessId: string,
    journalId: string,
    effectiveDate: string,
    reason: string,
    createdBy?: string,
  ): Journal {
    return this.post(this.reversalInstruction(businessId, journalId, effectiveDate, reason, createdBy));
  }

  /**
   * Reverse a journal inside a caller-managed transaction. Services that must
   * reverse several effects atomically (a receipt and its allocations) use
   * this instead of `reverse`, which commits on its own.
   */
  reverseInTransaction(
    businessId: string,
    journalId: string,
    effectiveDate: string,
    reason: string,
    createdBy?: string,
  ): Journal {
    return this.apply(this.reversalInstruction(businessId, journalId, effectiveDate, reason, createdBy));
  }

  private reversalInstruction(
    businessId: string,
    journalId: string,
    effectiveDate: string,
    reason: string,
    createdBy?: string,
  ): PostingInstruction {
    const original = this.store.getJournal(businessId, journalId);
    if (!original) throw domainError("NOT_FOUND", `Journal ${journalId} not found`);
    if (original.source.kind === "REVERSAL") {
      throw domainError("INVALID_STATE_TRANSITION", "A reversal journal cannot itself be reversed");
    }
    const reversedLines: JournalLine[] = original.lines.map((line) => ({
      account: line.account,
      debit: line.credit,
      credit: line.debit,
      partyId: line.partyId,
      description: `Reversal of ${original.id}`,
    }));
    return {
      businessId,
      source: { kind: "REVERSAL", id: original.id, action: "reverse" },
      effectiveDate,
      description: reason || `Reversal of journal ${original.id}`,
      lines: reversedLines,
      createdBy,
    };
  }

  openPeriod(businessId: string, periodKey: string, financialYear: string): AccountingPeriod {
    const existing = this.store.getPeriod(businessId, periodKey);
    if (existing) return existing;
    const period: AccountingPeriod = { businessId, periodKey, financialYear, status: "OPEN" };
    this.store.upsertPeriod(period);
    return period;
  }

  closePeriod(businessId: string, periodKey: string, reason: string, actorId?: string): AccountingPeriod {
    const period = this.store.getPeriod(businessId, periodKey);
    if (!period) throw domainError("NOT_FOUND", `Period ${periodKey} not found`);
    if (period.status === "CLOSED") return period;
    const closed: AccountingPeriod = {
      ...period,
      status: "CLOSED",
      closedAt: this.now(),
      closedBy: actorId,
      closeReason: reason,
    };
    this.store.upsertPeriod(closed);
    this.deps.audit.appendAudit(
      newAuditEvent(businessId, "period.close", "period", periodKey, this.now(), { actorId, reason }),
    );
    return closed;
  }

  reopenPeriod(businessId: string, periodKey: string, reason: string, actorId?: string): AccountingPeriod {
    const period = this.store.getPeriod(businessId, periodKey);
    if (!period) throw domainError("NOT_FOUND", `Period ${periodKey} not found`);
    if (period.status === "OPEN") return period;
    const reopened: AccountingPeriod = {
      ...period,
      status: "OPEN",
      closedAt: undefined,
      closedBy: undefined,
      closeReason: undefined,
    };
    this.store.upsertPeriod(reopened);
    this.deps.audit.appendAudit(
      newAuditEvent(businessId, "period.reopen", "period", periodKey, this.now(), { actorId, reason }),
    );
    return reopened;
  }

  private ensurePeriodOpen(businessId: string, periodKey: string): void {
    let period = this.store.getPeriod(businessId, periodKey);
    if (!period) {
      period = { businessId, periodKey, financialYear: financialYearLabel(periodKey), status: "OPEN" };
      this.store.upsertPeriod(period);
    }
    if (period.status === "CLOSED") {
      throw domainError("PERIOD_CLOSED", `Period ${periodKey} is closed`);
    }
  }

  private validateLines(businessId: string, lines: JournalLine[]): JournalLine[] {
    if (lines.length < 2) {
      throw domainError("VALIDATION_ERROR", "A journal must have at least two lines");
    }
    let totalDebit = Money.zero();
    let totalCredit = Money.zero();
    for (const line of lines) {
      const debitIsZero = line.debit.isZero();
      const creditIsZero = line.credit.isZero();
      if (debitIsZero === creditIsZero) {
        throw domainError(
          "UNBALANCED_JOURNAL",
          "Each journal line must carry a positive amount on exactly one side",
        );
      }
      if (line.debit.isNegative() || line.credit.isNegative()) {
        throw domainError("VALIDATION_ERROR", "Journal line amounts must be positive");
      }
      const account = this.store.getAccount(businessId, line.account);
      if (!account) throw domainError("NOT_FOUND", `Unknown account ${line.account} for business`);
      if (!account.active) {
        throw domainError("VALIDATION_ERROR", `Account ${line.account} is inactive`);
      }
      totalDebit = totalDebit.add(line.debit);
      totalCredit = totalCredit.add(line.credit);
    }
    if (!totalDebit.equals(totalCredit)) {
      throw domainError(
        "UNBALANCED_JOURNAL",
        `Journal is unbalanced: debit ${totalDebit} vs credit ${totalCredit}`,
      );
    }
    return lines;
  }
}

function financialYearLabel(periodKey: string): string {
  const year = Number(periodKey.slice(0, 4));
  const month = Number(periodKey.slice(5, 7));
  const startYear = month >= 4 ? year : year - 1;
  return `FY${String(startYear).slice(2)}-${String(startYear + 1).slice(2)}`;
}
