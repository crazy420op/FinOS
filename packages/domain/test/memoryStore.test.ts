import { describe, expect, it } from "vitest";
import { MemoryStore, type MemoryState } from "../src/store/memoryStore.js";
import { Decimal } from "../src/money/decimal.js";
import { Money } from "../src/money/money.js";
import type { Journal } from "../src/ledger/types.js";
import type { Party } from "../src/parties/types.js";
import type { Invoice, InvoiceLine } from "../src/sales/types.js";
import type { AuditEvent } from "../src/port/audit.js";
import type { OutboxMessage } from "../src/port/outbox.js";

const BIZ = "bench-business";

function makeParty(overrides: Partial<Party> = {}): Party {
  return {
    id: "party-1",
    businessId: BIZ,
    name: "Acme Traders",
    kind: "CUSTOMER",
    addresses: [
      { line1: "1 MG Road", city: "Pune", stateCode: "27", pincode: "411001" },
    ],
    creditDays: 30,
    active: true,
    version: 1,
    createdAt: "2026-04-01",
    updatedAt: "2026-04-01",
    ...overrides,
  };
}

function makeJournal(): Journal {
  return {
    id: "jnl-1",
    businessId: BIZ,
    source: { kind: "OPENING_BALANCE", id: "invoice-1", action: "post" },
    effectiveDate: "2026-04-01",
    periodKey: "2026-04",
    description: "Synthetic posting",
    lines: [
      {
        account: "ACC-001",
        debit: Money.fromPaise(100_000n),
        credit: Money.fromPaise(0n),
        description: "Synthetic debit",
      },
    ],
    createdAt: "2026-04-01T06:00:00.000Z",
  };
}

function makeInvoice(): Invoice {
  const line: InvoiceLine = {
    id: "line-1",
    itemId: "item-1",
    description: "Synthetic line",
    hsn: "8479",
    quantity: Decimal.fromString("10"),
    unit: "NOS",
    unitPrice: Decimal.fromString("1000"),
    discountRate: Decimal.zero(),
    taxableValue: Money.fromPaise(1_000_000n),
    taxLines: [
      {
        component: "CGST",
        rate: Decimal.fromString("0.09"),
        amount: Money.fromPaise(90_000n),
      },
    ],
    taxAmount: Money.fromPaise(90_000n),
    lineTotal: Money.fromPaise(1_090_000n),
    cogs: Money.fromPaise(500_000n),
  };
  return {
    id: "invoice-1",
    businessId: BIZ,
    seriesId: "series-1",
    number: "INV-000001",
    status: "POSTED",
    version: 2,
    buyerPartyId: "party-1",
    placeOfSupply: "27",
    supplyType: "INTRASTATE",
    invoiceDate: "2026-04-01",
    lines: [line],
    totals: {
      taxable: Money.fromPaise(1_000_000n),
      tax: Money.fromPaise(90_000n),
      total: Money.fromPaise(1_090_000n),
    },
    journalIds: ["jnl-1"],
    createdAt: "2026-04-01T06:00:00.000Z",
    postedAt: "2026-04-01T06:00:00.000Z",
  };
}

type SyntheticPayload = {
  at: Date;
  byInvoice: Map<string, { note: string; amount: Money }>;
  tags: Set<{ code: string }>;
};

function makePayload(): SyntheticPayload {
  return {
    at: new Date("2026-04-01T06:00:00.000Z"),
    byInvoice: new Map([
      ["invoice-1", { note: "kept", amount: Money.fromPaise(1_090_000n) }],
    ]),
    tags: new Set([{ code: "CGST" }, { code: "SGST" }]),
  };
}

function makeOutbox(payload: unknown, id = "outbox-1", sequence = 7n): OutboxMessage {
  return {
    id,
    businessId: BIZ,
    aggregateType: "invoice",
    aggregateId: "invoice-1",
    eventType: "journal.posted",
    payload,
    createdAt: "2026-04-01T06:00:00.000Z",
    sequence,
  };
}

function makeAudit(payload: unknown): AuditEvent {
  return {
    id: "audit-1",
    businessId: BIZ,
    action: "synthetic.post",
    targetType: "invoice",
    targetId: "invoice-1",
    after: payload,
    at: "2026-04-01T06:00:00.000Z",
  };
}

function emptyState(): MemoryState {
  return new MemoryStore().snapshot();
}

function hydrateFixture() {
  const state = emptyState();
  const party = makeParty();
  const journal = makeJournal();
  const invoice = makeInvoice();
  const payload = makePayload();
  state.parties.push(party);
  state.journals.push(journal);
  state.invoices.push(invoice);
  state.outbox.push(makeOutbox(payload));
  state.audit.push(makeAudit(payload));
  state.openingPosted.add(BIZ);

  const store = new MemoryStore();
  store.hydrate(state);
  return { state, store, party, journal, invoice, payload };
}

describe("MemoryStore hydration and snapshots", () => {
  it("rebuilds derived indexes from hydrated rows", () => {
    const { store } = hydrateFixture();
    expect(store.listOutbox(BIZ)[0]!.sequence).toBe(7n);
    expect(store.hasOpeningBalances(BIZ)).toBe(true);
  });

  it("detaches the working set from the input state, including nested value types", () => {
    const { state, store, party, journal, invoice, payload } = hydrateFixture();

    party.name = "mutated input party";
    party.addresses[0]!.line1 = "mutated input address";
    journal.lines[0]!.debit = Money.fromPaise(1n);
    invoice.lines[0]!.quantity = Decimal.fromString("99");
    invoice.journalIds.push("jnl-2");
    payload.at.setUTCFullYear(2040);
    payload.byInvoice.get("invoice-1")!.note = "mutated input note";
    (payload.tags.values().next().value as { code: string }).code = "IGST";
    state.outbox.push(makeOutbox({}, "outbox-2", 8n));
    state.openingPosted.delete(BIZ);

    expect(store.getParty(BIZ, "party-1")!.name).toBe("Acme Traders");
    expect(store.getParty(BIZ, "party-1")!.addresses[0]!.line1).toBe("1 MG Road");
    expect(store.getJournal(BIZ, "jnl-1")!.lines[0]!.debit.toString()).toBe("1000.00");
    expect(store.getInvoice(BIZ, "invoice-1")!.lines[0]!.quantity.toString()).toBe("10");
    expect(store.getInvoice(BIZ, "invoice-1")!.journalIds).toEqual(["jnl-1"]);

    const storedPayload = store.listOutbox(BIZ)[0]!.payload as SyntheticPayload;
    expect(storedPayload.at.toISOString()).toBe("2026-04-01T06:00:00.000Z");
    expect(storedPayload.byInvoice.get("invoice-1")!.note).toBe("kept");
    expect([...storedPayload.tags][0]!.code).toBe("CGST");
    expect(store.listOutbox(BIZ)).toHaveLength(1);
    expect(store.hasOpeningBalances(BIZ)).toBe(true);
  });

  it("returns a deeply detached snapshot, not a shadow copy", () => {
    const { store, party, journal, invoice } = hydrateFixture();
    const snapshot = store.snapshot();

    expect(snapshot.parties[0]).not.toBe(party);
    expect(snapshot.journals[0]!.lines[0]!.debit).not.toBe(journal.lines[0]!.debit);
    expect(snapshot.invoices[0]!.lines[0]!.quantity).not.toBe(invoice.lines[0]!.quantity);
    expect(snapshot.parties[0]!.addresses[0]).not.toBe(party.addresses[0]);

    snapshot.parties[0]!.name = "mutated snapshot party";
    snapshot.parties[0]!.addresses[0]!.line1 = "mutated snapshot address";
    snapshot.journals[0]!.lines[0]!.debit = Money.fromPaise(1n);
    snapshot.invoices[0]!.lines[0]!.quantity = Decimal.fromString("99");
    snapshot.invoices[0]!.journalIds.push("jnl-2");
    const snapshotPayload = snapshot.outbox[0]!.payload as SyntheticPayload;
    snapshotPayload.at.setUTCFullYear(2040);
    snapshotPayload.byInvoice.get("invoice-1")!.note = "mutated snapshot note";
    (snapshotPayload.tags.values().next().value as { code: string }).code = "IGST";
    snapshot.parties.push(makeParty({ id: "party-2" }));
    snapshot.openingPosted.delete(BIZ);

    expect(store.getParty(BIZ, "party-1")!.name).toBe("Acme Traders");
    expect(store.getParty(BIZ, "party-1")!.addresses[0]!.line1).toBe("1 MG Road");
    expect(store.getJournal(BIZ, "jnl-1")!.lines[0]!.debit.toString()).toBe("1000.00");
    expect(store.getInvoice(BIZ, "invoice-1")!.lines[0]!.quantity.toString()).toBe("10");
    expect(store.getInvoice(BIZ, "invoice-1")!.journalIds).toEqual(["jnl-1"]);
    expect(store.getParty(BIZ, "party-2")).toBeUndefined();
    expect(store.hasOpeningBalances(BIZ)).toBe(true);
    const storedPayload = store.listOutbox(BIZ)[0]!.payload as SyntheticPayload;
    expect(storedPayload.at.toISOString()).toBe("2026-04-01T06:00:00.000Z");
    expect(storedPayload.byInvoice.get("invoice-1")!.note).toBe("kept");
    expect([...storedPayload.tags][0]!.code).toBe("CGST");
  });

  it("round-trips a snapshot through hydrate without retaining an alias", () => {
    const { store } = hydrateFixture();
    const snapshot = store.snapshot();
    const restored = new MemoryStore();
    restored.hydrate(snapshot);
    expect(restored.getParty(BIZ, "party-1")!.name).toBe("Acme Traders");
    expect(restored.getInvoice(BIZ, "invoice-1")!.totals.total.toString()).toBe("10900.00");
  });
});

describe("MemoryStore transaction aliases and change log", () => {
  it.each([true, false])("detaches default-location lookup (isDefault=%s) across rollback", (isDefault) => {
    const store = new MemoryStore();
    store.insertLocation({
      id: "location-1", businessId: BIZ, code: "MAIN", name: "Main warehouse",
      active: true, isDefault,
    });
    store.drainChanges();
    store.begin();
    store.getDefaultLocation(BIZ)!.name = "mutated alias";
    expect(store.getLocation(BIZ, "location-1")!.name).toBe("Main warehouse");
    expect(store.pendingChangeCount()).toBe(0);
    store.rollback();
    expect(store.getDefaultLocation(BIZ)!.name).toBe("Main warehouse");
    expect(store.drainChanges()).toEqual([]);
  });

  it("detaches accessor and writer aliases and discards staged mutation on rollback", () => {
    const store = new MemoryStore();
    store.insertParty(makeParty());
    store.drainChanges();

    const retained = store.getParty(BIZ, "party-1")!;
    store.begin();
    const staged = store.getParty(BIZ, "party-1")!;
    expect(staged).not.toBe(retained);

    staged.name = "staged only";
    expect(store.getParty(BIZ, "party-1")!.name).toBe("Acme Traders");

    retained.name = "base after begin";
    expect(store.getParty(BIZ, "party-1")!.name).toBe("Acme Traders");

    store.rollback();
    expect(store.getParty(BIZ, "party-1")!.name).toBe("Acme Traders");
  });

  it("commit publishes only the staged generation, not later mutations of a pre-begin alias", () => {
    const store = new MemoryStore();
    store.insertParty(makeParty());
    const retained = store.getParty(BIZ, "party-1")!;

    store.begin();
    store.updateParty(makeParty({ name: "staged only", version: 2 }), 1);
    retained.name = "base after begin";
    store.commit();

    expect(store.getParty(BIZ, "party-1")!.name).toBe("staged only");
    expect(store.snapshot().parties[0]!.name).toBe("staged only");
  });

  it("detaches retained writer inputs, returned values, and drained changes", () => {
    const store = new MemoryStore();
    const inserted = makeParty();
    store.insertParty(inserted);
    const changes = store.drainChanges();
    inserted.addresses[0]!.line1 = "mutated input";
    changes[0]!.record = { replaced: true };

    const returned = store.getParty(BIZ, "party-1")!;
    returned.addresses[0]!.line1 = "mutated output";
    expect(store.getParty(BIZ, "party-1")!.addresses[0]!.line1).toBe("1 MG Road");
  });

  it("rolls back rows and only the log entries appended inside the failed transaction", () => {
    const store = new MemoryStore();
    store.insertParty(makeParty());
    expect(store.pendingChangeCount()).toBe(1);

    store.begin();
    store.insertParty(makeParty({ id: "party-2", name: "Second" }));
    store.insertInvoice(makeInvoice());
    store.markOpeningBalancesPosted(BIZ);
    expect(store.pendingChangeCount()).toBe(3);
    store.rollback();

    expect(store.pendingChangeCount()).toBe(1);
    expect(store.drainChanges()[0]!.op).toBe("party_insert");
    expect(store.getParty(BIZ, "party-1")).toBeDefined();
    expect(store.getParty(BIZ, "party-2")).toBeUndefined();
    expect(store.snapshot().invoices).toHaveLength(0);
    expect(store.hasOpeningBalances(BIZ)).toBe(false);
  });

  it("commit keeps staged rows and log entries, and hydrate clears both", () => {
    const store = new MemoryStore();
    store.begin();
    store.insertParty(makeParty({ id: "party-2", name: "Second" }));
    store.insertInvoice(makeInvoice());
    store.markOpeningBalancesPosted(BIZ);

    expect(store.getParty(BIZ, "party-2")).toBeDefined();
    expect(store.pendingChangeCount()).toBe(2);

    store.commit();
    expect(store.getParty(BIZ, "party-2")!.name).toBe("Second");
    expect(store.snapshot().invoices).toHaveLength(1);
    expect(store.hasOpeningBalances(BIZ)).toBe(true);
    expect(store.pendingChangeCount()).toBe(2);

    store.hydrate(emptyState());
    expect(store.getParty(BIZ, "party-2")).toBeUndefined();
    expect(store.snapshot().invoices).toHaveLength(0);
    expect(store.hasOpeningBalances(BIZ)).toBe(false);
    expect(store.pendingChangeCount()).toBe(0);
  });
});
