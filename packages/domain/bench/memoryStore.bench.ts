// Store isolation/copy benchmark. Synthetic data only — no customer records.
// Run with: npx vitest run --config packages/domain/vitest.bench.config.ts
import { describe, it } from "vitest";
import { MemoryStore, type MemoryState } from "../src/store/memoryStore.js";
import { deepClone } from "../src/store/clone.js";
import { Decimal, Money } from "../src/money/index.js";
import { baselineDeepClone } from "./cloneBaseline.js";

const BIZ = "bench-business";

interface Size {
  accounts: number;
  parties: number;
  invoices: number;
  linesPerInvoice: number;
  journals: number;
  linesPerJournal: number;
  movements: number;
  receipts: number;
  allocations: number;
  audit: number;
  outbox: number;
  idempotency: number;
}

const SMALL: Size = {
  accounts: 40,
  parties: 120,
  invoices: 250,
  linesPerInvoice: 6,
  journals: 500,
  linesPerJournal: 2,
  movements: 500,
  receipts: 200,
  allocations: 350,
  audit: 500,
  outbox: 500,
  idempotency: 100,
};

const LARGE: Size = {
  accounts: 180,
  parties: 900,
  invoices: 6_000,
  linesPerInvoice: 6,
  journals: 12_000,
  linesPerJournal: 4,
  movements: 12_000,
  receipts: 5_000,
  allocations: 9_000,
  audit: 12_000,
  outbox: 12_000,
  idempotency: 2_000,
};

function money(paise: number): Money {
  return Money.fromPaise(BigInt(paise));
}

function dec(n: number, scale: number): Decimal {
  return Decimal.of(BigInt(n), scale);
}

function buildState(size: Size): MemoryState {
  const accounts = Array.from({ length: size.accounts }, (_, i) => ({
    businessId: BIZ,
    code: `ACC-${String(i).padStart(4, "0")}`,
    name: `Synthetic account ${i}`,
    type: "ASSET" as const,
    control: null,
    normalSide: "DEBIT" as const,
    active: true,
    meta: { providerAccountId: `provider-${i}` },
  }));

  const parties = Array.from({ length: size.parties }, (_, i) => ({
    id: `party-${i}`,
    businessId: BIZ,
    name: `Synthetic party ${i}`,
    gstin: i % 3 === 0 ? `27ABCDE${i}E1Z5` : undefined,
    phone: `+91-90000-${String(i).padStart(5, "0")}`,
    kind: "CUSTOMER" as const,
    addresses: [
      {
        line1: `${i} Synthetic Road`,
        city: "Pune",
        stateCode: "27",
        pincode: "411001",
      },
    ],
    creditDays: 30,
    active: true,
    version: 1,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
  }));

  const invoices = Array.from({ length: size.invoices }, (_, i) => {
    const lines = Array.from({ length: size.linesPerInvoice }, (_, l) => ({
      id: `inv-${i}-line-${l}`,
      itemId: `item-${l}`,
      description: `Synthetic line ${l}`,
      hsn: "8479",
      quantity: dec(2_500_000, 6),
      unit: "NOS",
      unitPrice: dec(1_000_000, 6),
      discountRate: dec(0, 6),
      taxableValue: money(100_000),
      taxLines: [
        { code: "CGST", amount: money(9_000), rate: dec(90_000, 6) },
        { code: "SGST", amount: money(9_000), rate: dec(90_000, 6) },
      ],
      taxAmount: money(18_000),
      lineTotal: money(118_000),
      cogs: money(50_000),
    }));
    return {
      id: `invoice-${i}`,
      businessId: BIZ,
      seriesId: "series-1",
      number: `INV-${String(i).padStart(6, "0")}`,
      status: "POSTED" as const,
      version: 2,
      buyerPartyId: `party-${i % size.parties}`,
      buyerSnapshot: {
        partyId: `party-${i % size.parties}`,
        name: `Synthetic party ${i % size.parties}`,
        stateCode: "27",
        addressLines: ["1 Synthetic Road", "Pune"],
      },
      placeOfSupply: "27",
      supplyType: "INTRASTATE" as const,
      invoiceDate: "2026-04-01",
      dueDate: "2026-04-30",
      notes: "Synthetic benchmark document",
      lines,
      totals: { taxable: money(100_000), tax: money(18_000), total: money(118_000) },
      journalIds: [`jnl-${i}`],
      createdAt: "2026-04-01T06:00:00.000Z",
      postedAt: "2026-04-01T06:00:00.000Z",
    };
  });

  const journals = Array.from({ length: size.journals }, (_, i) => {
    const lines = Array.from({ length: size.linesPerJournal }, (_, l) => ({
      account: `ACC-${String((i + l) % size.accounts).padStart(4, "0")}`,
      partyId: `party-${(i + l) % size.parties}`,
      debit: money(100_000 + l),
      credit: money(0),
      description: `Synthetic posting ${i}/${l}`,
    }));
    return {
      id: `jnl-${i}`,
      businessId: BIZ,
      source: { kind: "INVOICE" as const, id: `invoice-${i}`, action: "post" },
      effectiveDate: "2026-04-01",
      periodKey: "2026-04",
      description: `Synthetic journal ${i}`,
      lines,
      createdAt: "2026-04-01T06:00:00.000Z",
    };
  });

  const movements = Array.from({ length: size.movements }, (_, i) => ({
    id: `move-${i}`,
    businessId: BIZ,
    itemId: `item-${i % 250}`,
    locationId: "loc-1",
    direction: "IN" as const,
    quantity: dec(2_500_000, 6),
    value: money(100_000),
    source: { kind: "PURCHASE" as const, id: `bill-${i}`, action: "receive" },
    businessDate: "2026-04-01",
    createdAt: "2026-04-01T06:00:00.000Z",
  }));

  const receipts = Array.from({ length: size.receipts }, (_, i) => ({
    id: `receipt-${i}`,
    businessId: BIZ,
    amount: money(50_000),
    unallocated: money(10_000),
    method: "BANK_TRANSFER" as const,
    businessDate: "2026-04-01",
    status: "CONFIRMED" as const,
    version: 1,
    journalId: `jnl-${i}`,
    createdAt: "2026-04-01T06:00:00.000Z",
  }));

  const allocations = Array.from({ length: size.allocations }, (_, i) => ({
    id: `allocation-${i}`,
    businessId: BIZ,
    receiptId: `receipt-${i % size.receipts}`,
    amount: money(5_000),
    targetType: "INVOICE" as const,
    targetId: `invoice-${i % size.invoices}`,
    businessDate: "2026-04-01",
    createdAt: "2026-04-01T06:00:00.000Z",
  }));

  return {
    accounts,
    periods: [{ businessId: BIZ, periodKey: "2026-04", financialYear: "FY26-27", status: "OPEN" }],
    journals,
    audit: Array.from({ length: size.audit }, (_, i) => ({
      id: `audit-${i}`,
      businessId: BIZ,
      action: "synthetic.audit",
      targetType: "invoice",
      targetId: `invoice-${i % size.invoices}`,
      at: "2026-04-01T06:00:00.000Z",
      after: { synthetic: true, index: i },
    })),
    outbox: Array.from({ length: size.outbox }, (_, i) => ({
      id: `outbox-${i}`,
      businessId: BIZ,
      aggregateType: "invoice",
      aggregateId: `invoice-${i % size.invoices}`,
      eventType: "journal.posted",
      payload: { synthetic: true, index: i },
      createdAt: "2026-04-01T06:00:00.000Z",
      sequence: BigInt(i + 1),
    })),
    outboxSequence: { [BIZ]: BigInt(size.outbox) },
    parties,
    beneficiaries: [],
    items: [],
    taxCategories: [],
    unitConversions: [],
    taxRules: [],
    taxFacts: [],
    gstSnapshots: [],
    locations: [],
    costing: [],
    movements,
    batches: [],
    batchCostings: [],
    stockReservations: [],
    stockTransfers: [],
    invoices,
    series: [],
    creditNotes: [],
    purchaseOrders: [],
    bills: [],
    billPayments: [],
    purchaseReturns: [],
    supplierAdjustments: [],
    bankAccounts: [],
    statementImports: [],
    statementRows: [],
    paymentRequests: [],
    receipts,
    allocations,
    refunds: [],
    settlements: [],
    payoutProposals: [],
    payoutAttempts: [],
    openingItems: [],
    openingPosted: new Set<string>([BIZ]),
    idempotency: Array.from({ length: size.idempotency }, (_, i) => ({
      businessId: BIZ,
      operation: "synthetic.operation",
      key: `key-${i}`,
      requestHash: `hash-${i}`,
      response: { synthetic: true },
      expiresAt: "2099-01-01T00:00:00.000Z",
    })),
  } as unknown as MemoryState;
}

function percentile(sorted: number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
}

function summarize(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    meanMs: Number((samples.reduce((sum, value) => sum + value, 0) / samples.length).toFixed(3)),
    p50Ms: Number(percentile(sorted, 50).toFixed(3)),
    p95Ms: Number(percentile(sorted, 95).toFixed(3)),
  };
}

function measure(repetitions: number, warmup: number, fn: () => void): number[] {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < repetitions; i += 1) {
    const started = performance.now();
    fn();
    samples.push(performance.now() - started);
  }
  return samples;
}

describe("MemoryStore copy benchmark", () => {
  it("compares the baseline and current deep clone on the same state", () => {
    let sink: unknown;
    for (const [label, size, repetitions] of [
      ["small", SMALL, 20],
      ["large", LARGE, 5],
    ] as const) {
      const state = buildState(size);
      const samples = { baseline: [] as number[], current: [] as number[] };
      // Warm both implementations in alternating order, then alternate every
      // timed repetition so JIT state unpredictability affects both equally.
      for (let i = 0; i < 3; i += 1) {
        baselineDeepClone(state);
        deepClone(state);
      }
      for (let i = 0; i < repetitions; i += 1) {
        const order = i % 2 === 0
          ? (["baseline", "current"] as const)
          : (["current", "baseline"] as const);
        for (const implementation of order) {
          const started = performance.now();
          sink = implementation === "baseline" ? baselineDeepClone(state) : deepClone(state);
          samples[implementation].push(performance.now() - started);
        }
      }
      const baseline = summarize(samples.baseline);
      const current = summarize(samples.current);
      console.log(`\n[bench] clone comparison ${label}`, {
        baseline,
        current,
        meanSpeedup: Number((baseline.meanMs / current.meanMs).toFixed(2)),
        p50Speedup: Number((baseline.p50Ms / current.p50Ms).toFixed(2)),
      });
      if (sink === undefined) throw new Error("benchmark sink was not populated");
    }
  }, 300_000);

  it("prints snapshot and transaction measurements", () => {
    for (const [label, size, repetitions] of [
      ["small", SMALL, 30],
      ["large", LARGE, 8],
    ] as const) {
      const state = buildState(size);
      const store = new MemoryStore();
      store.hydrate(state);
      const recordCount = Object.values(state).reduce<number>(
        (total, value) => total + (Array.isArray(value) ? value.length : 0),
        0,
      );
      console.log(`\n[bench] ${label}: ~${recordCount} records`);

      console.log(
        "[bench] snapshot",
        summarize(measure(repetitions, 3, () => store.snapshot())),
      );

      console.log(
        "[bench] begin+commit",
        summarize(measure(repetitions, 3, () => {
          store.begin();
          store.commit();
        })),
      );

      let writeSequence = 0;
      const nextParty = () => {
        writeSequence += 1;
        return {
          id: `bench-party-${writeSequence}`,
          businessId: BIZ,
          name: "Bench party",
          kind: "CUSTOMER" as const,
          addresses: [{ line1: "1 Bench Road", city: "Pune", stateCode: "27", pincode: "411001" }],
          creditDays: 30,
          active: true,
          version: 1,
          createdAt: "2026-04-01",
          updatedAt: "2026-04-01",
        };
      };

      console.log(
        "[bench] begin+2writes+commit",
        summarize(measure(repetitions, 3, () => {
          const party = nextParty();
          store.begin();
          store.insertParty(party);
          store.updateParty({ ...party, name: "Bench party updated", version: 2 }, 1);
          store.commit();
        })),
      );

      console.log(
        "[bench] begin+2writes+rollback",
        summarize(measure(repetitions, 3, () => {
          const party = nextParty();
          store.begin();
          store.insertParty(party);
          store.updateParty({ ...party, name: "Bench party updated", version: 2 }, 1);
          store.rollback();
        })),
      );

      const snapshot = store.snapshot();
      console.log(
        "[bench] hydrate(snapshot)",
        summarize(measure(repetitions, 2, () => store.hydrate(snapshot))),
      );
    }
  }, 180_000);
});
