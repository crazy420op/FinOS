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
const processed = worker.runOnce(BUSINESS);
console.log(`[worker] processed ${processed} outbox message(s) for ${BUSINESS}`);
