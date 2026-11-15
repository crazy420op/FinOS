import { describe, it } from "vitest";
import { performance } from "node:perf_hooks";
import {
  buildPartyBalanceIndex,
  type PartyBalanceIndex,
} from "../src/lib/partyBalances";
import { partyPayable, partyReceivable } from "../src/lib/store";
import type { Bill, Invoice, Party, Receipt } from "../src/lib/types";

type StoreState = Parameters<typeof partyReceivable>[1];

interface FixtureShape {
  parties: number;
  invoices: number;
  bills: number;
  receipts: number;
}

interface Fixture {
  name: string;
  input: {
    parties: Party[];
    invoices: Invoice[];
    bills: Bill[];
    receipts: Receipt[];
  };
  state: StoreState;
}

const SHAPES: FixtureShape[] = [
  { parties: 30, invoices: 150, bills: 120, receipts: 200 },
  { parties: 250, invoices: 2_500, bills: 1_500, receipts: 4_000 },
  { parties: 1_000, invoices: 12_000, bills: 6_000, receipts: 20_000 },
];

const LINE = {
  itemId: "item-1",
  description: "Synthetic line",
  hsn: "9999",
  qty: 1,
  rate: 10_000,
  taxRate: 18,
  taxable: 10_000,
  cgst: 900,
  sgst: 900,
  igst: 0,
  total: 11_800,
};

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

function makeFixture(shape: FixtureShape, label: string): Fixture {
  const rnd = random(
    shape.parties + shape.invoices + shape.bills + shape.receipts,
  );
  const parties: Party[] = Array.from({ length: shape.parties }, (_, index) => ({
    id: `party-${index}`,
    name: `Party ${index}`,
    type: index % 3 === 0 ? "supplier" : index % 3 === 1 ? "both" : "customer",
    city: "Pune",
    state: "Maharashtra",
    placeOfSupply: "27-Maharashtra",
    creditDays: 30,
    openingReceivable: Math.round((rnd() - 0.35) * 5_000_00),
    openingPayable: Math.round((rnd() - 0.35) * 5_000_00),
    createdAt: "2026-04-01",
  }));

  const invoices: Invoice[] = Array.from({ length: shape.invoices }, (_, index) => {
    const party = parties[index % parties.length];
    const total = Math.round(50_000 + rnd() * 9_950_000);
    return {
      id: `invoice-${index}`,
      number: `INV-${String(index).padStart(6, "0")}`,
      partyId: index % 97 === 0 ? "missing-party" : party.id,
      partySnapshot: { name: party.name, placeOfSupply: party.placeOfSupply },
      date: "2026-10-10",
      status: "posted",
      lines: [LINE],
      taxable: total,
      cgst: 0,
      sgst: 0,
      igst: 0,
      total,
      allocated: Math.round(rnd() * total * 0.7),
      credited: rnd() < 0.15 ? Math.round(rnd() * total * 0.1) : undefined,
      cogs: 0,
      isInterState: false,
      createdAt: "2026-10-10T12:00:00Z",
    };
  });

  const bills: Bill[] = Array.from({ length: shape.bills }, (_, index) => {
    const party = parties[index % parties.length];
    const total = Math.round(50_000 + rnd() * 9_950_000);
    return {
      id: `bill-${index}`,
      number: `BILL-${String(index).padStart(6, "0")}`,
      partyId: index % 97 === 0 ? "missing-party" : party.id,
      partySnapshot: { name: party.name, placeOfSupply: party.placeOfSupply },
      date: "2026-10-10",
      status: "posted",
      lines: [LINE],
      taxable: total,
      cgst: 0,
      sgst: 0,
      igst: 0,
      total,
      allocated: Math.round(rnd() * total * 0.7),
      returned: rnd() < 0.15 ? Math.round(rnd() * total * 0.1) : undefined,
      createdAt: "2026-10-10T12:00:00Z",
    };
  });

  const receipts: Receipt[] = Array.from({ length: shape.receipts }, (_, index) => {
    const party = parties[index % parties.length];
    const isAdvance = rnd() < 0.35;
    return {
      id: `receipt-${index}`,
      number: `RCPT-${String(index).padStart(6, "0")}`,
      partyId: index % 97 === 0 ? "missing-party" : party.id,
      invoiceIds: isAdvance ? [] : [`invoice-${index % shape.invoices}`],
      date: "2026-10-10",
      amount: Math.round(1_000 + rnd() * 4_999_000),
      method: "upi",
      status: "verified",
      allocated: 0,
      createdAt: "2026-10-10T12:00:00Z",
    };
  });

  return {
    name: label,
    input: { parties, invoices, bills, receipts },
    state: { parties, invoices, bills, receipts } as unknown as StoreState,
  };
}

function matchesSearch(party: Party, search: string): boolean {
  if (!search) return true;
  return (
    party.name.toLowerCase().includes(search) ||
    (party.gstin ?? "").toLowerCase().includes(search) ||
    party.city.toLowerCase().includes(search)
  );
}

/**
 * Mirrors the Parties render before grouping: totals cards call both helpers for
 * every party, and each of the three tab contents filters and calls both helpers
 * per visible row. The drawer adds one more pair for the selected party.
 */
function baselineRender(fixture: Fixture, search: string): number {
  let totalReceivable = 0;
  let totalPayable = 0;
  for (const party of fixture.input.parties) {
    totalReceivable = totalReceivable + Math.max(0, partyReceivable(party.id, fixture.state));
    totalPayable = totalPayable + Math.max(0, partyPayable(party.id, fixture.state));
  }

  let checksum = 0;
  for (let tab = 0; tab < 3; tab++) {
    for (const party of fixture.input.parties) {
      if (!matchesSearch(party, search)) continue;
      checksum =
        checksum +
        Math.max(0, partyReceivable(party.id, fixture.state)) +
        Math.max(0, partyPayable(party.id, fixture.state));
    }
  }

  const selected = fixture.input.parties[0];
  checksum =
    checksum +
    Math.max(0, partyReceivable(selected.id, fixture.state)) +
    Math.max(0, partyPayable(selected.id, fixture.state));

  return totalReceivable + totalPayable + checksum;
}

/** Mirrors the optimized render: totals come from the memo index, rows are O(1). */
function indexedRender(fixture: Fixture, index: PartyBalanceIndex, search: string): number {
  let checksum = 0;
  for (let tab = 0; tab < 3; tab++) {
    for (const party of fixture.input.parties) {
      if (!matchesSearch(party, search)) continue;
      const balance = index.byPartyId.get(party.id);
      checksum =
        checksum +
        Math.max(0, balance ? balance.receivable : 0) +
        Math.max(0, balance ? balance.payable : 0);
    }
  }

  const selected = fixture.input.parties[0];
  const drawer = index.byPartyId.get(selected.id);
  checksum =
    checksum +
    Math.max(0, drawer ? drawer.receivable : 0) +
    Math.max(0, drawer ? drawer.payable : 0);

  return index.totalReceivable + index.totalPayable + checksum;
}

function timeSamples(fn: () => number, warmup: number, reps: number): number[] {
  let sink = 0;
  for (let i = 0; i < warmup; i++) sink += fn();
  const samples: number[] = [];
  for (let i = 0; i < reps; i++) {
    const start = performance.now();
    sink += fn();
    samples.push(performance.now() - start);
  }
  if (!Number.isFinite(sink)) throw new Error("Benchmark checksum is not finite");
  return samples;
}

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  const variance =
    samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
    Math.max(1, samples.length - 1);
  return {
    mean: Number(mean.toFixed(3)),
    stdDev: Number(Math.sqrt(variance).toFixed(3)),
    p50: Number(sorted[Math.floor(sorted.length * 0.5)].toFixed(3)),
    p95: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(3)),
    min: Number(sorted[0].toFixed(3)),
    max: Number(sorted[sorted.length - 1].toFixed(3)),
  };
}

function verifyFixture(fixture: Fixture): PartyBalanceIndex {
  const index = buildPartyBalanceIndex(fixture.input);
  for (const party of fixture.input.parties) {
    const balance = index.byPartyId.get(party.id);
    if (!balance) throw new Error(`Missing balance for ${party.id}`);

    const expectedReceivable = partyReceivable(party.id, fixture.state);
    const expectedPayable = partyPayable(party.id, fixture.state);
    if (
      !Object.is(balance.receivable, expectedReceivable) ||
      !Object.is(balance.payable, expectedPayable)
    ) {
      throw new Error(`Parity mismatch for ${party.id} in ${fixture.name}`);
    }
  }
  if (baselineRender(fixture, "") !== indexedRender(fixture, index, "")) {
    throw new Error(`Full render parity mismatch in ${fixture.name}`);
  }
  if (baselineRender(fixture, "1") !== indexedRender(fixture, index, "1")) {
    throw new Error(`Keystroke parity mismatch in ${fixture.name}`);
  }
  return index;
}

function runFixture(
  shape: FixtureShape,
  label: string,
  warmup: number,
  reps: number,
) {
  const fixture = makeFixture(shape, label);
  const index = verifyFixture(fixture);

  const baselineFull = stats(
    timeSamples(() => baselineRender(fixture, ""), warmup, reps),
  );
  const baselineKeystroke = stats(
    timeSamples(() => baselineRender(fixture, "1"), warmup, reps),
  );
  const coldSelector = stats(
    timeSamples(
      () => indexedRender(fixture, buildPartyBalanceIndex(fixture.input), ""),
      warmup,
      reps,
    ),
  );
  const warmRender = stats(
    timeSamples(() => indexedRender(fixture, index, ""), warmup, reps),
  );
  const warmKeystroke = stats(
    timeSamples(() => indexedRender(fixture, index, "1"), warmup, reps),
  );

  const speedup = (before: number, after: number) =>
    after > 0 ? Number((before / after).toFixed(2)) : null;

  const result = {
    fixture: label,
    shape,
    baseline: {
      fullRender: baselineFull,
      keystroke: baselineKeystroke,
    },
    optimized: {
      coldSelectorBuildAndRender: coldSelector,
      warmRender,
      warmKeystroke,
    },
    speedup: {
      fullRender: speedup(baselineFull.mean, warmRender.mean),
      keystroke: speedup(baselineKeystroke.mean, warmKeystroke.mean),
    },
  };

  console.log(
    `\n${label} (${shape.parties} parties, ${shape.invoices} invoices, ` +
      `${shape.bills} bills, ${shape.receipts} receipts)`,
  );
  console.log(
    `  baseline full render:    ${baselineFull.mean} ms +/- ${baselineFull.stdDev} (p95 ${baselineFull.p95})`,
  );
  console.log(
    `  baseline keystroke:      ${baselineKeystroke.mean} ms +/- ${baselineKeystroke.stdDev} (p95 ${baselineKeystroke.p95})`,
  );
  console.log(
    `  selector cold + render:  ${coldSelector.mean} ms +/- ${coldSelector.stdDev} (p95 ${coldSelector.p95})`,
  );
  console.log(
    `  selector warm render:    ${warmRender.mean} ms +/- ${warmRender.stdDev} (p95 ${warmRender.p95})`,
  );
  console.log(
    `  selector warm keystroke: ${warmKeystroke.mean} ms +/- ${warmKeystroke.stdDev} (p95 ${warmKeystroke.p95})`,
  );
  console.log(
    `  speedup full / key:      ${result.speedup.fullRender}x / ${result.speedup.keystroke}x`,
  );

  return result;
}

describe("party balance grouped selector benchmark", () => {
  it("prints baseline vs indexed render statistics", () => {
    const runtime = {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
    };
    const configs = [
      { shape: SHAPES[0], label: "Small", warmup: 10, reps: 40 },
      { shape: SHAPES[1], label: "Medium", warmup: 5, reps: 20 },
      { shape: SHAPES[2], label: "Large", warmup: 3, reps: 10 },
    ];

    console.log("\n=======================================================");
    console.log("    FinOS party balance grouped selector benchmark     ");
    console.log(
      ` Runtime: Node ${runtime.nodeVersion} (${runtime.platform} ${runtime.arch})`,
    );
    console.log(" Baseline = store helpers called per party/row");
    console.log(" Optimized = pure grouped selector + memoized lookups");
    console.log("=======================================================");

    const results = configs.map(({ shape, label, warmup, reps }) =>
      runFixture(shape, label, warmup, reps),
    );

    console.log("\n--- RAW JSON RESULTS ---");
    console.log(
      JSON.stringify(
        { timestamp: new Date().toISOString(), runtime, results },
        null,
        2,
      ),
    );
  }, 300_000);
});
