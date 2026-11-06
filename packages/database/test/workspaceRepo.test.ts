import { describe, expect, it } from "vitest";
import { Money } from "@finos/domain";
import type * as Domain from "@finos/domain";
import { Db } from "../src/pool.js";
import { WorkspaceRepo, VersionConflictError } from "../src/workspaceRepo.js";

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

  it("throws in strict mode when a change op has no mapper", async () => {
    const { client, queries } = recordingClient(() => []);
    const repo = new WorkspaceRepo(fakeDb(client));
    const bogus = { op: "statement_import_insert", record: { id: "x" } } as unknown as Domain.StoreChange;
    await expect(repo.flush(client, [bogus])).rejects.toThrow(/Unmapped change op: statement_import_insert/);
    expect(queries.length).toBe(0);
  });

  it("flushes changes up to (not after) the failing op", async () => {
    const { client, queries } = recordingClient(() => []);
    const repo = new WorkspaceRepo(fakeDb(client));
    const bad = { op: "bill_insert", record: { id: "x" } } as unknown as Domain.StoreChange;
    await expect(
      repo.flush(client, [
        { op: "tax_category_insert", record: { id: "1c1c1c1c-1c1c-4c1c-8c1c-1c1c1c1c1c1c", businessId: BIZ, name: "GST 18%" } },
        bad,
      ]),
    ).rejects.toThrow(/Unmapped change op: bill_insert/);
    expect(queries.length).toBe(1);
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
        written.length; // mark used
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
