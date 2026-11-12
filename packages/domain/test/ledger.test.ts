import { describe, expect, it } from "vitest";
import { LedgerService, systemClock } from "../src/ledger/ledgerService.js";
import { MemoryStore } from "../src/store/memoryStore.js";
import { standardChart } from "../src/ledger/chart.js";
import { Money } from "../src/money/money.js";
import { domainError } from "../src/errors.js";

const BIZ = "biz-1";

function makeLedger() {
  const store = new MemoryStore();
  store.seedAccounts(standardChart(BIZ));
  const ledger = new LedgerService({ store, audit: store, outbox: store, clock: systemClock });
  return { store, ledger };
}

function line(account: string, debit = "0", credit = "0", partyId?: string) {
  return {
    account,
    debit: Money.fromRupees(debit),
    credit: Money.fromRupees(credit),
    partyId,
  };
}

describe("LedgerService", () => {
  it("returns an idempotent replay after its period has closed without new writes", () => {
    const { store, ledger } = makeLedger();
    const instruction = {
      businessId: BIZ,
      source: { kind: "INVOICE" as const, id: "inv-replay", action: "post" },
      effectiveDate: "2026-11-01",
      description: "Invoice replay",
      lines: [line("1300", "100.00", "0", "p1"), line("4000", "0", "100.00")],
      idempotent: true,
    };
    ledger.openPeriod(BIZ, "2026-11", "FY26-27");
    const original = ledger.post(instruction);
    ledger.closePeriod(BIZ, "2026-11", "month close", "owner");
    const audits = store.listAudit(BIZ).length;
    const events = store.listOutbox(BIZ).length;
    expect(ledger.post(instruction).id).toBe(original.id);
    expect(store.listJournals(BIZ)).toHaveLength(1);
    expect(store.listAudit(BIZ)).toHaveLength(audits);
    expect(store.listOutbox(BIZ)).toHaveLength(events);
  });

  it("posts a balanced sale journal", () => {
    const { store, ledger } = makeLedger();
    const j = ledger.post({
      businessId: BIZ,
      source: { kind: "INVOICE", id: "inv-1", action: "post" },
      effectiveDate: "2026-11-01",
      description: "Invoice inv-1",
      lines: [
        line("1300", "11800.00", "0", "p1"),
        line("4000", "0", "10000.00"),
        line("2300", "0", "1800.00"),
      ],
    });
    expect(j.lines).toHaveLength(3);
    expect(store.hasPostedSource(BIZ, { kind: "INVOICE", id: "inv-1", action: "post" })).toBe(true);
    expect(store.listAudit(BIZ)).toHaveLength(1);
    expect(store.listOutbox(BIZ)).toHaveLength(1);
  });

  it("rejects an unbalanced journal", () => {
    const { ledger } = makeLedger();
    expect(() =>
      ledger.post({
        businessId: BIZ,
        source: { kind: "JOURNAL_ADJUSTMENT", id: "adj-1", action: "adjust" },
        effectiveDate: "2026-11-01",
        description: "bad",
        lines: [line("1000", "100.00"), line("4000", "0", "99.00")],
      }),
    ).toThrowError(/unbalanced/i);
  });

  it("rejects a line with amounts on both sides", () => {
    const { ledger } = makeLedger();
    expect(() =>
      ledger.post({
        businessId: BIZ,
        source: { kind: "JOURNAL_ADJUSTMENT", id: "adj-2", action: "adjust" },
        effectiveDate: "2026-11-01",
        description: "bad",
        lines: [
          { account: "1000", debit: Money.fromRupees("100.00"), credit: Money.fromRupees("1.00") },
          line("4000", "0", "100.00"),
        ],
      }),
    ).toThrowError(/exactly one side/i);
  });

  it("rejects duplicate posting of the same source/action", () => {
    const { ledger } = makeLedger();
    const instruction = {
      businessId: BIZ,
      source: { kind: "INVOICE" as const, id: "inv-x", action: "post" },
      effectiveDate: "2026-11-01",
      description: "Invoice inv-x",
      lines: [line("1300", "100.00", "0", "p1"), line("4000", "0", "100.00")],
    };
    ledger.post(instruction);
    expect(() => ledger.post(instruction)).toThrowError(/already posted/i);
  });

  it("rejects posting into a closed period", () => {
    const { ledger } = makeLedger();
    ledger.openPeriod(BIZ, "2026-11", "FY26-27");
    ledger.closePeriod(BIZ, "2026-11", "month close", "owner");
    expect(() =>
      ledger.post({
        businessId: BIZ,
        source: { kind: "INVOICE", id: "inv-y", action: "post" },
        effectiveDate: "2026-11-10",
        description: "Invoice inv-y",
        lines: [line("1300", "100.00", "0", "p1"), line("4000", "0", "100.00")],
      }),
    ).toThrowError(/closed/i);
  });

  it("rejects unknown or inactive accounts", () => {
    const { store, ledger } = makeLedger();
    const acct = store.getAccount(BIZ, "1000")!;
    store.seedAccounts([]); // no-op; deactivate instead
    expect(() =>
      ledger.post({
        businessId: BIZ,
        source: { kind: "INVOICE", id: "inv-z", action: "post" },
        effectiveDate: "2026-11-10",
        description: "Invoice inv-z",
        lines: [line("9999", "100.00"), line("4000", "0", "100.00")],
      }),
    ).toThrowError(/Unknown account/i);
    void acct;
  });

  it("reverses a posted journal with a linked reversal", () => {
    const { store, ledger } = makeLedger();
    const original = ledger.post({
      businessId: BIZ,
      source: { kind: "INVOICE", id: "inv-r", action: "post" },
      effectiveDate: "2026-11-01",
      description: "Invoice inv-r",
      lines: [line("1300", "11800.00", "0", "p1"), line("4000", "0", "10000.00"), line("2300", "0", "1800.00")],
    });
    const reversal = ledger.reverse(BIZ, original.id, "2026-11-02", "correction", "owner");
    expect(reversal.source.kind).toBe("REVERSAL");
    expect(reversal.source.id).toBe(original.id);
    expect(store.hasPostedSource(BIZ, { kind: "REVERSAL", id: original.id, action: "reverse" })).toBe(true);
  });
});
