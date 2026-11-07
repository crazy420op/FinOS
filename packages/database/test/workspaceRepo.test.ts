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

describe("WorkspaceRepo tax fact aggregation (no database)", () => {
  it("accumulates duplicate-HSN tax facts instead of dropping them", async () => {
    const fact = (taxable: string, amount: string): Domain.DocumentTaxFact => ({
      businessId: BIZ,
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
      { op: "tax_fact_insert", record: fact("100", "9") },
      { op: "tax_fact_insert", record: fact("200", "18") },
    ] as unknown as Domain.StoreChange[];
    await repo.flush(client, changes);

    const inserts = queries.filter((q) => q.text.includes("finos.document_tax_lines"));
    expect(inserts).toHaveLength(2);
    for (const insert of inserts) {
      expect(insert.text).toContain("DO UPDATE");
      expect(insert.text).toContain("taxable_paise = finos.document_tax_lines.taxable_paise + EXCLUDED.taxable_paise");
      expect(insert.text).toContain("amount_paise = finos.document_tax_lines.amount_paise + EXCLUDED.amount_paise");
    }
  });
});
