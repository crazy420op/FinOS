import { describe, expect, it } from "vitest";
import { Decimal, Money } from "@finos/domain";
import type * as Domain from "@finos/domain";
import { Db } from "../src/pool.js";
import { WorkspaceRepo, VersionConflictError } from "../src/workspaceRepo.js";
import { PgLedgerRepository } from "../src/pgStore.js";

type PoolClient = import("pg").PoolClient;

/** A fake BusinessId for the offline (fake-client) tests. */
const BIZ = "biz-fake";

function makeAccount(businessId: string): Domain.Account {
  return {
    businessId,
    code: "4000",
    name: "Sales",
    type: "INCOME",
    control: "SALES",
    normalSide: "CREDIT",
    active: true,
  };
}

/** Db stand-in that runs the callback against one canned client. */
function fakeDb(client: PoolClient): Db {
  return {
    withBusiness: <T,>(_businessId: string, fn: (c: PoolClient) => Promise<T>) => fn(client),
  } as unknown as Db;
}

interface LoggedQuery {
  text: string;
  values?: unknown[];
}

function recordingClient(rowsFor: (text: string) => unknown[]): { client: PoolClient; queries: LoggedQuery[] } {
  const queries: LoggedQuery[] = [];
  const client = {
    async query(text: string, values: unknown[]) {
      queries.push({ text, values });
      return { rows: rowsFor(text), rowCount: 1 };
    },
  } as unknown as PoolClient;
  return { client, queries };
}

describe("WorkspaceRepo.flush (dispatch, no database)", () => {
  it("maps every mapped change op to SQL without error", async () => {
    const { client, queries } = recordingClient(() => []);
    const repo = new WorkspaceRepo(fakeDb(client));

    const changes: Domain.StoreChange[] = [
      { op: "accounts_seed", record: [makeAccount(BIZ)] },
      {
        op: "period_upsert",
        record: {
          businessId: BIZ,
          periodKey: "2026-11",
          financialYear: "2026",
          status: "OPEN",
        },
      },
      {
        op: "series_upsert",
        record: {
          id: "2a2a2a2a-2a2a-4a2a-8a2a-2a2a2a2a2a2a",
          businessId: BIZ,
          documentType: "INVOICE",
          prefix: "INV",
          nextNumber: 3,
          financialYear: "2026",
        },
      },
      {
        op: "journal_insert",
        record: {
          id: "3a3a3a3a-3a3a-4a3a-8a3a-3a3a3a3a3a3a",
          businessId: BIZ,
          source: { kind: "INVOICE", id: "4a4a4a4a-4a4a-4a4a-8a4a-4a4a4a4a4a4a", action: "post" },
          effectiveDate: "2026-11-01",
          periodKey: "2026-11",
          description: "Invoice INV-1",
          lines: [
            { account: "1300", debit: Money.fromRupees("1"),
              credit: Money.fromRupees("0") },
            { account: "4000", debit: Money.zero(), credit: Money.fromRupees("1") },
          ],
          createdAt: "2026-11-01T10:00:00.000Z",
        },
      },
      {
        op: "party_insert",
        record: {
          id: "5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a",
          businessId: BIZ,
          name: "Acme",
          kind: "CUSTOMER",
          addresses: [{ line1: "1 MG road", city: "Pune", stateCode: "27", pincode: "411001" }],
          active: true,
          version: 1,
          createdAt: "2026-11-01",
          updatedAt: "2026-11-01",
        },
      },
      {
        op: "receipt_insert",
        record: {
          id: "6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a",
          businessId: BIZ,
          method: "BANK_TRANSFER",
          amount: Money.fromRupees("5000"),
          status: "CONFIRMED",
          businessDate: "2026-11-02",
          receivedAt: "2026-11-02T05:00:00.000Z",
        },
      },
      {
        op: "allocation_insert",
        record: {
          id: "7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a",
          businessId: BIZ,
          receiptId: "6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a",
          amount: Money.fromRupees("5000"),
          targetType: "INVOICE",
          targetId: "4a4a4a4a-4a4a-4a4a-8a4a-4a4a4a4a4a4a",
          businessDate: "2026-11-02",
        },
      },
      {
        op: "idempotency_put",
        record: {
          businessId: BIZ,
          operation: "invoice.post",
          key: "k1",
          requestHash: "h",
          response: { ok: true },
          createdAt: "2026-11-01T10:00:00.000Z",
          expiresAt: "2027-01-30T10:00:00.000Z",
        },
      },
    ];

    await repo.flush(client, changes);
    expect(queries.length).toBeGreaterThan(changes.length); // journal inserts its lines
    expect(queries[0]!.text).toContain("finos.accounts");
  });

  it("persists later-phase records through the domain-record mapper", async () => {
    const { client, queries } = recordingClient(() => []);
    const repo = new WorkspaceRepo(fakeDb(client));
    const change = { op: "statement_import_insert", record: { id: "x", businessId: BIZ } } as unknown as Domain.StoreChange;
    await repo.flush(client, [change]);
    expect(queries[0]!.text).toContain("finos.domain_records");
  });

  it("flushes normalized and later-phase records in order", async () => {
    const { client, queries } = recordingClient(() => []);
    const repo = new WorkspaceRepo(fakeDb(client));
    const later = { op: "bill_insert", record: { id: "x", businessId: BIZ } } as unknown as Domain.StoreChange;
    await repo.flush(client, [
      { op: "tax_category_insert", record: { id: "1c1c1c1c-1c1c-4c1c-8c1c-1c1c1c1c1c1c", businessId: BIZ, name: "GST 18%" } },
      later,
    ]);
    expect(queries.length).toBe(2);
  });
});

describe("WorkspaceRepo version guard (fake transaction)", () => {
  it("creates the version row before trying to lock a first commit", async () => {
    const { client, queries } = recordingClient(text => text.startsWith("SELECT") ? [{ version: "0" }] : []);
    const next = await new WorkspaceRepo(fakeDb(client)).persist(BIZ, 0n, []);
    expect(next).toBe(1n);
    expect(queries[0]!.text).toContain("ON CONFLICT (business_id) DO NOTHING");
    expect(queries[1]!.text).toContain("FOR UPDATE");
  });

  it("throws VersionConflictError when the stored version moved", async () => {
    let versionRow = { version: "9" };
    const { client } = recordingClient((text) => (text.includes("business_state") ? [versionRow] : []));
    const repo = new WorkspaceRepo(fakeDb(client));
    await expect(repo.persist(BIZ, 3n, [])).rejects.toBeInstanceOf(VersionConflictError);
    await expect(repo.persist(BIZ, 3n, [])).rejects.toThrow(/expected 3, found 9/);
  });

  it("accepts a matching version and returns version+1", async () => {
    let versionRow = { version: "3" };
    const written: unknown[][] = [];
    const client = {
      async query(text: string, values: unknown[]) {
        if (text.includes("business_state")) {
          if (text.startsWith("SELECT")) return { rows: [versionRow], rowCount: 1 };
          if (text.startsWith("INSERT")) {
            if (text.includes("DO NOTHING")) return { rows: [], rowCount: 0 };
            written.push(values as unknown[]);
            versionRow = { version: "4" };
            return { rows: [], rowCount: 1 };
          }
        }
        return { rows: [], rowCount: 0 };
      },
    } as unknown as PoolClient;
    const repo = new WorkspaceRepo(fakeDb(client));
    const next = await repo.persist(BIZ, 3n, []);
    expect(next).toBe(4n);
    expect(written.length).toBe(1);
  });

  it("treats an unknown business as version 0", async () => {
    const { client } = recordingClient(() => []);
    const repo = new WorkspaceRepo(fakeDb(client));
    expect(await repo.getVersion(BIZ)).toBe(0n);
  });
});

describe("WorkspaceRepo date mapping (no database)", () => {
  it("does not shift a pg date to the previous day", async () => {
    // pg parses a `date` column as local midnight; read local components.
    const partyRow = {
      id: "party-date",
      name: "Acme",
      gstin: null,
      kind: "CUSTOMER",
      terms: null,
      active: true,
      version: 1,
      created_at: new Date(2026, 10, 1),
      updated_at: new Date(2026, 10, 1),
    };
    const { client } = recordingClient((text) => (text.includes("FROM finos.parties") ? [partyRow] : []));
    const state = await new WorkspaceRepo(fakeDb(client)).hydrate(BIZ);
    expect(state.parties[0]!.createdAt).toBe("2026-11-01");
    expect(state.parties[0]!.updatedAt).toBe("2026-11-01");
  });

  it("keeps an already-calendar-shaped date string unchanged", async () => {
    const partyRow = {
      id: "party-string",
      name: "Acme",
      gstin: null,
      kind: "CUSTOMER",
      terms: null,
      active: true,
      version: 1,
      created_at: "2026-11-01",
      updated_at: "2026-11-01",
    };
    const { client } = recordingClient((text) => (text.includes("FROM finos.parties") ? [partyRow] : []));
    const state = await new WorkspaceRepo(fakeDb(client)).hydrate(BIZ);
    expect(state.parties[0]!.createdAt).toBe("2026-11-01");
  });

  it("maps ledger journal effective dates without a UTC shift", async () => {
    const journalRow = {
      id: "journal-1",
      source_kind: "INVOICE",
      source_id: "source-1",
      source_action: "post",
      effective_date: new Date(2026, 10, 1),
      period_key: "2026-11",
      reversal_of: null,
      description: "Invoice INV-1",
      created_at: new Date("2026-11-01T10:00:00.000Z"),
      created_by: null,
    };
    const { client } = recordingClient((text) =>
      text.includes("FROM finos.journals") ? [journalRow] : [],
    );
    const repo = new PgLedgerRepository(fakeDb(client));
    const journal = await repo.getJournal(BIZ, "journal-1");
    expect(journal!.effectiveDate).toBe("2026-11-01");
  });
});

describe("WorkspaceRepo hydrate ordering (no database)", () => {
  it("applies an insert before a newer update for the same record", async () => {
    const inserted = {
      id: "po-1",
      businessId: BIZ,
      number: "PO/1",
      status: "DRAFT",
      supplierPartyId: "supplier-1",
      orderDate: "2026-11-01",
      lines: [],
      version: 1,
      createdAt: "2026-11-01T00:00:00.000Z",
    };
    const updated = { ...inserted, status: "APPROVED", version: 2 };
    const rows = [
      { op: "purchase_order_update", payload: updated },
      { op: "purchase_order_insert", payload: inserted },
    ];
    const { client } = recordingClient((text) => (text.includes("domain_records") ? rows : []));
    const state = await new WorkspaceRepo(fakeDb(client)).hydrate(BIZ);
    expect(state.purchaseOrders).toHaveLength(1);
    expect(state.purchaseOrders[0]!.status).toBe("APPROVED");
    expect(state.purchaseOrders[0]!.version).toBe(2);
  });
});

describe("WorkspaceRepo inventory multi-godown & batch support (fake client)", () => {
  it("flushes location updates, batches, reservations, transfers, and movements", async () => {
    const { client, queries } = recordingClient(() => []);
    const repo = new WorkspaceRepo(fakeDb(client));

    const changes: Domain.StoreChange[] = [
      {
        op: "location_insert",
        record: {
          id: "loc-1",
          businessId: BIZ,
          name: "Main Godown",
          active: true,
          code: "WH-01",
          kind: "WAREHOUSE",
          isDefault: true,
          address: { city: "Mumbai", stateCode: "27" },
        },
      },
      {
        op: "location_update",
        record: {
          id: "loc-1",
          businessId: BIZ,
          name: "Main Central Godown",
          active: true,
          code: "WH-01",
          kind: "WAREHOUSE",
          isDefault: true,
        },
      },
      {
        op: "batch_insert",
        record: {
          id: "batch-1",
          businessId: BIZ,
          itemId: "item-1",
          batchNumber: "B-2026-001",
          manufacturingDate: "2026-01-01",
          expiryDate: "2026-12-31",
          status: "ACTIVE",
        },
      },
      {
        op: "batch_update",
        record: {
          id: "batch-1",
          businessId: BIZ,
          itemId: "item-1",
          batchNumber: "B-2026-001",
          manufacturingDate: "2026-01-01",
          expiryDate: "2026-12-31",
          status: "QUARANTINED",
        },
      },
      {
        op: "batch_costing_upsert",
        record: {
          businessId: BIZ,
          itemId: "item-1",
          locationId: "loc-1",
          batchId: "batch-1",
          quantity: Decimal.fromString("100"),
          totalValue: Money.fromRupees("5000"),
          updatedAt: "2026-11-01",
        },
      },
      {
        op: "stock_reservation_insert",
        record: {
          id: "res-1",
          businessId: BIZ,
          itemId: "item-1",
          locationId: "loc-1",
          batchId: "batch-1",
          quantity: Decimal.fromString("10"),
          reservedForType: "ORDER",
          reservedForId: "ord-1",
          status: "ACTIVE",
          createdAt: "2026-11-01T10:00:00.000Z",
        },
      },
      {
        op: "stock_reservation_update",
        record: {
          id: "res-1",
          businessId: BIZ,
          itemId: "item-1",
          locationId: "loc-1",
          quantity: Decimal.fromString("10"),
          reservedForType: "ORDER",
          reservedForId: "ord-1",
          status: "FULFILLED",
          createdAt: "2026-11-01T10:00:00.000Z",
        },
      },
      {
        op: "stock_transfer_insert",
        record: {
          id: "xfer-1",
          businessId: BIZ,
          transferNumber: "TR-001",
          sourceLocationId: "loc-1",
          targetLocationId: "loc-2",
          status: "DRAFT",
          transferDate: "2026-11-01",
          lines: [
            {
              id: "xline-1",
              transferId: "xfer-1",
              itemId: "item-1",
              batchId: "batch-1",
              quantity: Decimal.fromString("20"),
            },
          ],
          createdAt: "2026-11-01T10:00:00.000Z",
        },
      },
      {
        op: "stock_transfer_update",
        record: {
          id: "xfer-1",
          businessId: BIZ,
          transferNumber: "TR-001",
          sourceLocationId: "loc-1",
          targetLocationId: "loc-2",
          status: "IN_TRANSIT",
          transferDate: "2026-11-01",
          shippedAt: "2026-11-01T11:00:00.000Z",
          lines: [
            {
              id: "xline-1",
              transferId: "xfer-1",
              itemId: "item-1",
              batchId: "batch-1",
              quantity: Decimal.fromString("20"),
              unitValue: Money.fromRupees("50"),
              totalValue: Money.fromRupees("1000"),
            },
          ],
          createdAt: "2026-11-01T10:00:00.000Z",
        },
      },
      {
        op: "movement_insert",
        record: {
          id: "move-1",
          businessId: BIZ,
          itemId: "item-1",
          locationId: "loc-1",
          quantity: Decimal.fromString("-20"),
          value: Money.fromRupees("-1000"),
          source: {
            kind: "TRANSFER_OUT",
            id: "xfer-1",
            action: "ship",
          },
          businessDate: "2026-11-01",
          batchId: "batch-1",
          transferId: "xfer-1",
        },
      },
    ];

    await repo.flush(client, changes);
    // Ensure all changes emitted expected SQL statements
    expect(queries.some((q) => q.text.includes("finos.locations") && q.text.includes("INSERT"))).toBe(true);
    expect(queries.some((q) => q.text.includes("finos.locations") && q.text.includes("UPDATE"))).toBe(true);
    expect(queries.some((q) => q.text.includes("finos.batches") && q.text.includes("INSERT"))).toBe(true);
    expect(queries.some((q) => q.text.includes("finos.batches") && q.text.includes("UPDATE"))).toBe(true);
    expect(queries.some((q) => q.text.includes("finos.batch_costings"))).toBe(true);
    expect(queries.some((q) => q.text.includes("finos.stock_reservations") && q.text.includes("INSERT"))).toBe(true);
    expect(queries.some((q) => q.text.includes("finos.stock_reservations") && q.text.includes("UPDATE"))).toBe(true);
    expect(queries.some((q) => q.text.includes("finos.stock_transfers") && q.text.includes("INSERT"))).toBe(true);
    expect(queries.some((q) => q.text.includes("finos.stock_transfer_lines") && q.text.includes("INSERT"))).toBe(true);
    expect(queries.some((q) => q.text.includes("finos.stock_transfers") && q.text.includes("UPDATE"))).toBe(true);
    expect(queries.some((q) => q.text.includes("finos.stock_movements") && q.text.includes("batch_id"))).toBe(true);
  });

  it("hydrates multi-godown locations, batches, reservations, transfers, and movements", async () => {
    const locRow = {
      id: "loc-1",
      name: "Main Godown",
      active: true,
      code: "WH-01",
      kind: "WAREHOUSE",
      is_default: true,
      address: { city: "Mumbai" },
    };
    const batchRow = {
      id: "b-1",
      item_id: "item-1",
      batch_number: "BATCH-99",
      manufacturing_date: new Date(2026, 0, 1),
      expiry_date: new Date(2026, 11, 31),
      status: "ACTIVE",
      attributes: { grade: "A" },
      created_at: new Date("2026-01-01T00:00:00.000Z"),
      updated_at: new Date("2026-01-01T00:00:00.000Z"),
    };
    const batchCostingRow = {
      item_id: "item-1",
      location_id: "loc-1",
      batch_id: "b-1",
      quantity: "50",
      value_paise: 250000,
      updated_at: new Date(2026, 0, 1),
    };
    const reservationRow = {
      id: "res-1",
      item_id: "item-1",
      location_id: "loc-1",
      batch_id: "b-1",
      quantity: "15",
      reserved_for_type: "ORDER",
      reserved_for_id: "ord-1",
      status: "ACTIVE",
      notes: "Hold for VIP",
      created_at: new Date("2026-01-01T00:00:00.000Z"),
      expires_at: null,
    };
    const transferRow = {
      id: "xfer-1",
      transfer_number: "TR-100",
      source_location_id: "loc-1",
      target_location_id: "loc-2",
      status: "IN_TRANSIT",
      transfer_date: new Date(2026, 0, 15),
      shipped_at: new Date("2026-01-15T10:00:00.000Z"),
      received_at: null,
      notes: "Transfer to shop",
      created_at: new Date("2026-01-15T09:00:00.000Z"),
    };
    const transferLineRow = {
      id: "line-1",
      transfer_id: "xfer-1",
      item_id: "item-1",
      batch_id: "b-1",
      quantity: "20",
      received_quantity: "0",
      unit_value_paise: 5000,
      total_value_paise: 100000,
    };
    const moveRow = {
      id: "m-1",
      item_id: "item-1",
      location_id: "loc-1",
      quantity: "-20",
      value_paise: -100000,
      source_kind: "TRANSFER_OUT",
      source_id: "xfer-1",
      source_action: "ship",
      business_date: new Date(2026, 0, 15),
      reason: null,
      batch_id: "b-1",
      transfer_id: "xfer-1",
    };

    const { client } = recordingClient((text) => {
      if (text.includes("FROM finos.locations")) return [locRow];
      if (text.includes("FROM finos.batches")) return [batchRow];
      if (text.includes("FROM finos.batch_costings")) return [batchCostingRow];
      if (text.includes("FROM finos.stock_reservations")) return [reservationRow];
      if (text.includes("FROM finos.stock_transfers")) return [transferRow];
      if (text.includes("FROM finos.stock_transfer_lines")) return [transferLineRow];
      if (text.includes("FROM finos.stock_movements")) return [moveRow];
      return [];
    });

    const state = await new WorkspaceRepo(fakeDb(client)).hydrate(BIZ);

    expect(state.locations).toHaveLength(1);
    expect(state.locations[0]!.code).toBe("WH-01");
    expect(state.locations[0]!.kind).toBe("WAREHOUSE");
    expect(state.locations[0]!.isDefault).toBe(true);

    expect(state.batches).toHaveLength(1);
    expect(state.batches[0]!.batchNumber).toBe("BATCH-99");
    expect(state.batches[0]!.status).toBe("ACTIVE");

    expect(state.batchCostings).toHaveLength(1);
    expect(state.batchCostings[0]!.quantity.toString()).toBe("50");
    expect(state.batchCostings[0]!.totalValue.paise).toBe(250000n);

    expect(state.stockReservations).toHaveLength(1);
    expect(state.stockReservations[0]!.quantity.toString()).toBe("15");
    expect(state.stockReservations[0]!.notes).toBe("Hold for VIP");

    expect(state.stockTransfers).toHaveLength(1);
    expect(state.stockTransfers[0]!.transferNumber).toBe("TR-100");
    expect(state.stockTransfers[0]!.lines).toHaveLength(1);
    expect(state.stockTransfers[0]!.lines[0]!.quantity.toString()).toBe("20");

    expect(state.movements).toHaveLength(1);
    expect(state.movements[0]!.batchId).toBe("b-1");
    expect(state.movements[0]!.transferId).toBe("xfer-1");
  });
});

describe("WorkspaceRepo tax fact persistence (no database)", () => {
  it("appends one immutable source-fact row per identity instead of merging by HSN", async () => {
    const fact = (id: string, taxable: string, amount: string): Domain.DocumentTaxFact => ({
      businessId: BIZ,
      id,
      documentType: "BILL",
      documentId: "bill-1",
      documentDate: "2026-11-01",
      ruleId: "rule-1",
      supplyType: "INTRASTATE",
      placeOfSupplyState: "27",
      hsn: "8479",
      taxableValue: Money.fromRupees(taxable),
      taxLines: [{ component: "CGST", rate: Decimal.fromString("0.09"), amount: Money.fromRupees(amount) }],
    });
    const { client, queries } = recordingClient(() => []);
    const repo = new WorkspaceRepo(fakeDb(client));
    const changes = [
      { op: "tax_fact_insert", record: fact("fact-1", "100", "9") },
      { op: "tax_fact_insert", record: fact("fact-2", "200", "18") },
    ] as unknown as Domain.StoreChange[];
    await repo.flush(client, changes);

    const inserts = queries.filter((q) => q.text.includes("finos.document_tax_facts"));
    expect(inserts).toHaveLength(2);
    for (const insert of inserts) {
      expect(insert.text).toContain("ON CONFLICT (business_id, id) DO NOTHING");
    }
    expect(inserts.map((insert) => insert.values?.[1])).toEqual(["fact-1", "fact-2"]);
    expect(inserts[0]!.values?.[12]).toBe(
      JSON.stringify([{ component: "CGST", rate: "0.09", amount: "9.00" }]),
    );
    expect(queries.some((q) => q.text.includes("finos.document_tax_lines"))).toBe(false);
  });

  it("refuses to persist a source fact without an identity", async () => {
    const { client } = recordingClient(() => []);
    const repo = new WorkspaceRepo(fakeDb(client));
    const changes = [
      {
        op: "tax_fact_insert",
        record: {
          businessId: BIZ,
          documentType: "BILL",
          documentId: "bill-1",
          documentDate: "2026-11-01",
          ruleId: "rule-1",
          supplyType: "INTRASTATE",
          placeOfSupplyState: "27",
          hsn: "8479",
          taxableValue: Money.fromRupees("100"),
          taxLines: [],
        },
      },
    ] as unknown as Domain.StoreChange[];
    await expect(repo.flush(client, changes)).rejects.toThrow(/missing its source-fact identity/);
  });
});
