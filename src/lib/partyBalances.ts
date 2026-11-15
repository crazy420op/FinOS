import type { Bill, Invoice, Party, Receipt } from "./types";

/**
 * Signed party balances for the parties module.
 *
 * This is the grouped form of `partyReceivable` / `partyPayable` in
 * `src/lib/store.ts`. It derives the same numbers in a single pass per
 * document collection instead of filtering every collection once per party.
 *
 * Keep the accumulation and the final expression order in sync with the store
 * helpers. Money is integer paise, but these selectors must not change the
 * result of any existing floating-point arithmetic either.
 */
export interface PartyBalance {
  receivable: number;
  payable: number;
}

export interface PartyBalanceIndex {
  byPartyId: ReadonlyMap<string, PartyBalance>;
  totalReceivable: number;
  totalPayable: number;
}

export interface PartyBalanceInput {
  parties: readonly Party[];
  invoices: readonly Invoice[];
  bills: readonly Bill[];
  receipts: readonly Receipt[];
}

interface ReceivableAccumulator {
  billed: number;
  allocated: number;
  openingReceipts: number;
}

interface PayableAccumulator {
  billed: number;
  allocated: number;
  returned: number;
}

function receivableAccumulator(
  accumulators: Map<string, ReceivableAccumulator>,
  partyId: string,
): ReceivableAccumulator {
  let accumulator = accumulators.get(partyId);
  if (!accumulator) {
    accumulator = { billed: 0, allocated: 0, openingReceipts: 0 };
    accumulators.set(partyId, accumulator);
  }
  return accumulator;
}

function payableAccumulator(
  accumulators: Map<string, PayableAccumulator>,
  partyId: string,
): PayableAccumulator {
  let accumulator = accumulators.get(partyId);
  if (!accumulator) {
    accumulator = { billed: 0, allocated: 0, returned: 0 };
    accumulators.set(partyId, accumulator);
  }
  return accumulator;
}

/**
 * Build the per-party balance index in one pass over each document array.
 *
 * `parties` is walked twice: once to find the first opening balance for an id
 * (matching `.find()`), and once in its original order to preserve duplicate
 * party rows and per-party clamping in the totals.
 */
export function buildPartyBalanceIndex({
  parties,
  invoices,
  bills,
  receipts,
}: PartyBalanceInput): PartyBalanceIndex {
  const openings = new Map<string, { receivable: number; payable: number }>();
  for (const party of parties) {
    if (openings.has(party.id)) continue;
    openings.set(party.id, {
      receivable: party.openingReceivable ?? 0,
      payable: party.openingPayable ?? 0,
    });
  }

  const receivableAccumulators = new Map<string, ReceivableAccumulator>();
  for (const invoice of invoices) {
    const accumulator = receivableAccumulator(receivableAccumulators, invoice.partyId);
    // Same left fold as the helper: s + total - (credited ?? 0).
    accumulator.billed = accumulator.billed + invoice.total - (invoice.credited ?? 0);
    accumulator.allocated = accumulator.allocated + invoice.allocated;
  }

  for (const receipt of receipts) {
    if (receipt.invoiceIds.length !== 0) continue;
    const accumulator = receivableAccumulator(receivableAccumulators, receipt.partyId);
    accumulator.openingReceipts = accumulator.openingReceipts + receipt.amount;
  }

  const payableAccumulators = new Map<string, PayableAccumulator>();
  for (const bill of bills) {
    const accumulator = payableAccumulator(payableAccumulators, bill.partyId);
    accumulator.billed = accumulator.billed + bill.total;
    accumulator.allocated = accumulator.allocated + bill.allocated;
    accumulator.returned = accumulator.returned + (bill.returned ?? 0);
  }

  const byPartyId = new Map<string, PartyBalance>();
  let totalReceivable = 0;
  let totalPayable = 0;

  for (const party of parties) {
    const opening = openings.get(party.id)!;
    const receivableEntry = receivableAccumulators.get(party.id);
    const payableEntry = payableAccumulators.get(party.id);

    const receivable =
      opening.receivable +
      (receivableEntry ? receivableEntry.billed : 0) -
      (receivableEntry ? receivableEntry.allocated : 0) -
      (receivableEntry ? receivableEntry.openingReceipts : 0);

    const payable =
      opening.payable +
      (payableEntry ? payableEntry.billed : 0) -
      (payableEntry ? payableEntry.allocated : 0) -
      (payableEntry ? payableEntry.returned : 0);

    byPartyId.set(party.id, { receivable, payable });
    totalReceivable = totalReceivable + Math.max(0, receivable);
    totalPayable = totalPayable + Math.max(0, payable);
  }

  return { byPartyId, totalReceivable, totalPayable };
}
