// State repository — the durable persistence layer.
//
// Consistency model: the client's Zustand store is the working copy; the
// server holds the authoritative snapshot. `saveState` replaces the whole
// dataset inside one transaction (wipe + insert). For a single-business
// dataset (~hundreds of rows) this is instant and always consistent — no
// incremental diffing bugs possible. Multi-tenant production would move to
// per-entity commands, but the repository interface stays the same.
//
// BigInt note: Prisma maps BigInt columns to JS BigInt; the client domain
// types use `number` (safe: paise values stay far below 2^53). We convert
// at the boundary.

import { prisma } from "./db";
import { buildSeed } from "@/lib/seedBuilder";
import { execSync } from "child_process";
import type {
  Account,
  Bill,
  Business,
  Invoice,
  Item,
  Journal,
  Party,
  Payment,
  Receipt,
  StockMovement,
} from "@/lib/types";

// ---------- persisted "app state" payload (config/UI slices) ----------

export interface PersistedAppState {
  partner: {
    code: string;
    tier: "Associate" | "Partner" | "Principal";
    commissionRatePct: number;
    joinedAt: string;
  };
  costCenters: { id: string; code: string; name: string; parentId?: string; active: boolean }[];
  budgets: { id: string; accountCode: string; period: string; costCenterId?: string; amount: number }[];
  periodLocks: Record<
    string,
    { locked: boolean; lockedAt?: string; lockedBy?: string; reason?: string }
  >;
  invoiceTemplate: {
    accentColor: string;
    font: "Inter" | "Roboto" | "System";
    showLogo: boolean;
    showQR: boolean;
    showPaymentTerms: boolean;
    defaultPaymentTermsDays: number;
  };
  customFields: {
    id: string;
    label: string;
    entity: "party" | "item" | "invoice";
    type: "text" | "number" | "date" | "select";
    required: boolean;
    options: string[];
  }[];
  settings: Record<string, unknown>;
}

export interface PersistedState {
  business: Business;
  accounts: Account[];
  parties: Party[];
  items: Item[];
  invoices: Invoice[];
  bills: Bill[];
  receipts: Receipt[];
  payments: Payment[];
  journals: Journal[];
  stockMovements: StockMovement[];
  appState?: PersistedAppState;
}

// ---------- BigInt <-> Number ----------

function bi(n: number | null | undefined): bigint | null {
  if (n === null || n === undefined) return null;
  return BigInt(Math.round(n));
}
function num(b: bigint | null | undefined): number {
  if (b === null || b === undefined) return 0;
  return Number(b);
}

// ---------- first-run provisioning ----------
//
// On a fresh clone there is no SQLite file and no tables. Instead of forcing a
// manual `npx prisma db push` step, the first state request provisions the
// schema automatically. Works identically on Windows / macOS / Linux.

let dbReady = false;

async function ensureDb(): Promise<void> {
  if (dbReady) return;
  try {
    await prisma.business.findFirst();
  } catch {
    // Tables (or the DB file) missing — create them via the bundled Prisma CLI.
    execSync("npx prisma db push --skip-generate --accept-data-loss", {
      stdio: "inherit",
      cwd: process.cwd(),
    });
  }
  dbReady = true;
}

// ---------- load ----------

export async function loadState(): Promise<PersistedState> {
  await ensureDb();
  const [businessRow, accountRows, partyRows, itemRows, invoiceRows, billRows, receiptRows, paymentRows, movementRows, journalRows, appRow] =
    await prisma.$transaction([
      prisma.business.findFirst(),
      prisma.account.findMany(),
      prisma.party.findMany(),
      prisma.item.findMany(),
      prisma.invoice.findMany(),
      prisma.bill.findMany(),
      prisma.receipt.findMany(),
      prisma.payment.findMany(),
      prisma.stockMovement.findMany(),
      prisma.journal.findMany(),
      prisma.appStateRow.findUnique({ where: { id: "default" } }),
    ]);

  // Auto-seed on first run
  if (!businessRow || accountRows.length === 0) {
    const seeded = buildSeed();
    await saveState({
      business: seeded.business,
      accounts: seeded.accounts,
      parties: seeded.parties,
      items: seeded.items,
      invoices: seeded.invoices,
      bills: seeded.bills,
      receipts: seeded.receipts,
      payments: seeded.payments,
      journals: seeded.journals,
      stockMovements: seeded.stockMovements,
      appState: undefined, // client defaults apply
    });
    return loadState();
  }

  const invoices: Invoice[] = invoiceRows.map((r) => ({
    id: r.id,
    number: r.number,
    partyId: r.partyId,
    partySnapshot: JSON.parse(r.partySnapshot),
    date: r.date,
    status: r.status as Invoice["status"],
    lines: JSON.parse(r.lines),
    taxable: num(r.taxable),
    cgst: num(r.cgst),
    sgst: num(r.sgst),
    igst: num(r.igst),
    total: num(r.total),
    allocated: num(r.allocated),
    cogs: num(r.cogs),
    isInterState: r.isInterState,
    createdAt: r.createdAt,
    notes: r.notes ?? undefined,
    irn: r.irn ?? undefined,
    irnAckNo: r.irnAckNo !== null ? num(r.irnAckNo) : undefined,
    irnAckDt: r.irnAckDt ?? undefined,
  }));

  const bills: Bill[] = billRows.map((r) => ({
    id: r.id,
    number: r.number,
    partyId: r.partyId,
    partySnapshot: JSON.parse(r.partySnapshot),
    date: r.date,
    status: r.status as Bill["status"],
    lines: JSON.parse(r.lines),
    taxable: num(r.taxable),
    cgst: num(r.cgst),
    sgst: num(r.sgst),
    igst: num(r.igst),
    total: num(r.total),
    allocated: num(r.allocated),
    createdAt: r.createdAt,
  }));

  const receipts: Receipt[] = receiptRows.map((r) => ({
    id: r.id,
    number: r.number,
    partyId: r.partyId,
    invoiceIds: JSON.parse(r.invoiceIds),
    date: r.date,
    amount: num(r.amount),
    method: r.method as Receipt["method"],
    providerRef: r.providerRef ?? undefined,
    status: r.status as Receipt["status"],
    fee: r.fee !== null ? num(r.fee) : undefined,
    feeTax: r.feeTax !== null ? num(r.feeTax) : undefined,
    allocated: num(r.allocated),
    createdAt: r.createdAt,
  }));

  const payments: Payment[] = paymentRows.map((r) => ({
    id: r.id,
    number: r.number,
    partyId: r.partyId,
    billIds: JSON.parse(r.billIds),
    date: r.date,
    amount: num(r.amount),
    method: r.method as Payment["method"],
    status: r.status as Payment["status"],
    allocated: num(r.allocated),
    createdAt: r.createdAt,
  }));

  const stockMovements: StockMovement[] = movementRows.map((r) => ({
    id: r.id,
    itemId: r.itemId,
    date: r.date,
    type: r.type as StockMovement["type"],
    qty: r.qty,
    rate: num(r.rate),
    value: num(r.value),
    refType: r.refType as StockMovement["refType"],
    refId: r.refId ?? undefined,
    runningQty: r.runningQty,
    runningValue: num(r.runningValue),
  }));

  const journals: Journal[] = journalRows.map((r) => ({
    id: r.id,
    number: r.number,
    date: r.date,
    source: r.source,
    refId: r.refId ?? undefined,
    description: r.description,
    lines: JSON.parse(r.lines),
    reversalOf: r.reversalOf ?? undefined,
    postedAt: r.postedAt,
  }));

  const appState: PersistedAppState | undefined = appRow
    ? (JSON.parse(appRow.payload) as PersistedAppState)
    : undefined;

  return {
    business: {
      id: businessRow.id,
      name: businessRow.name,
      legalName: businessRow.legalName,
      gstin: businessRow.gstin,
      city: businessRow.city,
      state: businessRow.state,
      placeOfSupply: businessRow.placeOfSupply,
      fy: businessRow.fy,
      period: businessRow.period,
      currency: "INR" as const,
    },
    accounts: accountRows.map((r) => ({
      code: r.code,
      name: r.name,
      type: r.type as Account["type"],
      isControl: r.isControl,
      openingBalance: num(r.openingBalance),
    })),
    parties: partyRows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type as Party["type"],
      gstin: r.gstin ?? undefined,
      phone: r.phone ?? undefined,
      email: r.email ?? undefined,
      city: r.city,
      state: r.state,
      placeOfSupply: r.placeOfSupply,
      creditDays: r.creditDays,
      openingReceivable: num(r.openingReceivable),
      openingPayable: num(r.openingPayable),
      createdAt: r.createdAt,
    })),
    items: itemRows.map((r) => ({
      id: r.id,
      sku: r.sku,
      name: r.name,
      hsn: r.hsn,
      unit: r.unit,
      taxRate: r.taxRate,
      salePrice: num(r.salePrice),
      purchasePrice: num(r.purchasePrice),
      openingQty: r.openingQty,
      openingValue: num(r.openingValue),
      reorderLevel: r.reorderLevel,
    })),
    invoices,
    bills,
    receipts,
    payments,
    journals,
    stockMovements,
    appState,
  };
}

// ---------- save ----------

export async function saveState(state: PersistedState): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // Wipe (order: children first)
    await tx.invoice.deleteMany();
    await tx.bill.deleteMany();
    await tx.receipt.deleteMany();
    await tx.payment.deleteMany();
    await tx.stockMovement.deleteMany();
    await tx.journal.deleteMany();
    await tx.party.deleteMany();
    await tx.item.deleteMany();
    await tx.account.deleteMany();
    await tx.business.deleteMany();
    await tx.appStateRow.deleteMany();

    // Insert
    await tx.business.create({
      data: {
        id: state.business.id,
        name: state.business.name,
        legalName: state.business.legalName,
        gstin: state.business.gstin,
        city: state.business.city,
        state: state.business.state,
        placeOfSupply: state.business.placeOfSupply,
        fy: state.business.fy,
        period: state.business.period,
        currency: state.business.currency,
      },
    });

    if (state.accounts.length)
      await tx.account.createMany({
        data: state.accounts.map((a) => ({
          code: a.code,
          name: a.name,
          type: a.type,
          isControl: a.isControl,
          openingBalance: bi(a.openingBalance) ?? BigInt(0),
        })),
      });

    if (state.parties.length)
      await tx.party.createMany({
        data: state.parties.map((p) => ({
          id: p.id,
          name: p.name,
          type: p.type,
          gstin: p.gstin ?? null,
          phone: p.phone ?? null,
          email: p.email ?? null,
          city: p.city,
          state: p.state,
          placeOfSupply: p.placeOfSupply,
          creditDays: p.creditDays,
          openingReceivable: bi(p.openingReceivable) ?? BigInt(0),
          openingPayable: bi(p.openingPayable) ?? BigInt(0),
          createdAt: p.createdAt,
        })),
      });

    if (state.items.length)
      await tx.item.createMany({
        data: state.items.map((i) => ({
          id: i.id,
          sku: i.sku,
          name: i.name,
          hsn: i.hsn,
          unit: i.unit,
          taxRate: i.taxRate,
          salePrice: bi(i.salePrice) ?? BigInt(0),
          purchasePrice: bi(i.purchasePrice) ?? BigInt(0),
          openingQty: i.openingQty,
          openingValue: bi(i.openingValue) ?? BigInt(0),
          reorderLevel: i.reorderLevel,
        })),
      });

    if (state.invoices.length)
      await tx.invoice.createMany({
        data: state.invoices.map((i) => ({
          id: i.id,
          number: i.number,
          partyId: i.partyId,
          partySnapshot: JSON.stringify(i.partySnapshot),
          date: i.date,
          status: i.status,
          lines: JSON.stringify(i.lines),
          taxable: bi(i.taxable) ?? BigInt(0),
          cgst: bi(i.cgst) ?? BigInt(0),
          sgst: bi(i.sgst) ?? BigInt(0),
          igst: bi(i.igst) ?? BigInt(0),
          total: bi(i.total) ?? BigInt(0),
          allocated: bi(i.allocated) ?? BigInt(0),
          cogs: bi(i.cogs) ?? BigInt(0),
          isInterState: i.isInterState,
          createdAt: i.createdAt,
          notes: i.notes ?? null,
          irn: i.irn ?? null,
          irnAckNo: i.irnAckNo !== undefined ? bi(i.irnAckNo) : null,
          irnAckDt: i.irnAckDt ?? null,
        })),
      });

    if (state.bills.length)
      await tx.bill.createMany({
        data: state.bills.map((b) => ({
          id: b.id,
          number: b.number,
          partyId: b.partyId,
          partySnapshot: JSON.stringify(b.partySnapshot),
          date: b.date,
          status: b.status,
          lines: JSON.stringify(b.lines),
          taxable: bi(b.taxable) ?? BigInt(0),
          cgst: bi(b.cgst) ?? BigInt(0),
          sgst: bi(b.sgst) ?? BigInt(0),
          igst: bi(b.igst) ?? BigInt(0),
          total: bi(b.total) ?? BigInt(0),
          allocated: bi(b.allocated) ?? BigInt(0),
          createdAt: b.createdAt,
        })),
      });

    if (state.receipts.length)
      await tx.receipt.createMany({
        data: state.receipts.map((r) => ({
          id: r.id,
          number: r.number,
          partyId: r.partyId,
          invoiceIds: JSON.stringify(r.invoiceIds),
          date: r.date,
          amount: bi(r.amount) ?? BigInt(0),
          method: r.method,
          providerRef: r.providerRef ?? null,
          status: r.status,
          fee: r.fee !== undefined ? bi(r.fee) : null,
          feeTax: r.feeTax !== undefined ? bi(r.feeTax) : null,
          allocated: bi(r.allocated) ?? BigInt(0),
          createdAt: r.createdAt,
        })),
      });

    if (state.payments.length)
      await tx.payment.createMany({
        data: state.payments.map((p) => ({
          id: p.id,
          number: p.number,
          partyId: p.partyId,
          billIds: JSON.stringify(p.billIds),
          date: p.date,
          amount: bi(p.amount) ?? BigInt(0),
          method: p.method,
          status: p.status,
          allocated: bi(p.allocated) ?? BigInt(0),
          createdAt: p.createdAt,
        })),
      });

    if (state.stockMovements.length)
      await tx.stockMovement.createMany({
        data: state.stockMovements.map((m) => ({
          id: m.id,
          itemId: m.itemId,
          date: m.date,
          type: m.type,
          qty: m.qty,
          rate: bi(m.rate) ?? BigInt(0),
          value: bi(m.value) ?? BigInt(0),
          refType: m.refType,
          refId: m.refId ?? null,
          runningQty: m.runningQty,
          runningValue: bi(m.runningValue) ?? BigInt(0),
        })),
      });

    if (state.journals.length)
      await tx.journal.createMany({
        data: state.journals.map((j) => ({
          id: j.id,
          number: j.number,
          date: j.date,
          source: j.source,
          refId: j.refId ?? null,
          description: j.description,
          lines: JSON.stringify(j.lines),
          reversalOf: j.reversalOf ?? null,
          postedAt: j.postedAt,
        })),
      });

    if (state.appState) {
      await tx.appStateRow.create({
        data: { id: "default", payload: JSON.stringify(state.appState) },
      });
    }
  });
}
