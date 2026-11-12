import {
  MemoryStore,
  standardChart,
  bankAccount,
  LedgerService,
  systemClock,
  Money,
} from "@finos/domain";
import { Worker } from "./worker.js";

/**
 * Standalone demo of the background worker. Seeding a tiny business, posting a
 * journal, then draining the outbox demonstrates the claim -> process -> ack
 * loop without a database.
 */
if (process.env.NODE_ENV === "production") {
  throw new Error("The demonstration worker cannot run in production; configure a durable delivery adapter and real handlers first.");
}

const BUSINESS = "biz-worker";

const store = new MemoryStore();
const bank = bankAccount(BUSINESS, "b1", "Demo Bank");
store.seedAccounts([...standardChart(BUSINESS), bank]);
const ledger = new LedgerService({ store, audit: store, outbox: store, clock: systemClock });

ledger.post({
  businessId: BUSINESS,
  source: { kind: "JOURNAL_ADJUSTMENT", id: "demo-1", action: "adjust" },
  effectiveDate: "2026-11-01",
  description: "Demo adjustment",
  lines: [
    { account: "1000", debit: Money.fromRupees("100.00"), credit: Money.zero() },
    { account: "3000", debit: Money.zero(), credit: Money.fromRupees("100.00") },
  ],
});

const worker = new Worker(store);
const processed = await worker.runOnce(BUSINESS);
console.log(`[worker] processed ${processed} outbox message(s) for ${BUSINESS}`);
