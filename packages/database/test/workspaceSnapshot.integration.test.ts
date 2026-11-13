import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { PoolClient } from "pg";
import { Db } from "../src/pool.js";
import { WorkspaceRepo } from "../src/workspaceRepo.js";

const DATABASE_URL = process.env.FINOS_TEST_DATABASE_URL ?? "";

const suite: {
  admin?: Db;
  writer?: Db;
  runtime?: Db;
  businessId?: string;
  ruleId?: string;
  categoryId?: string;
  factId?: string;
} = {};

/**
 * A Db whose read-snapshot method uses the production BEGIN statement (or a
 * plain BEGIN for the RED case) and injects one external commit after the
 * first hydrate query. It wraps only the client passed to the repo, so the real
 * pool is never patched.
 */
function snapshotDb(mode: "repeatable" | "plain", inject: () => Promise<void>): Db {
  const base = suite.admin!;
  return {
    pool: base.pool,
    withBusiness: (businessId: string, fn: (client: PoolClient) => Promise<unknown>) =>
      base.withBusiness(businessId, fn),
    withReadSnapshot: async <T,>(businessId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> => {
      const client = await base.pool.connect();
      try {
        await client.query(
          mode === "plain" ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
        );
        await client.query("SELECT set_config('finos.business_id', $1, true)", [businessId]);
        let injected = false;
        const proxy = {
          query: async (text: unknown, values?: unknown) => {
            const result = await client.query(text as never, values as never);
            if (!injected && typeof text === "string" && text.includes("FROM finos.accounts")) {
              injected = true;
              await inject();
            }
            return result;
          },
        } as unknown as PoolClient;
        const result = await fn(proxy);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  } as unknown as Db;
}

async function commitNewerGeneration(): Promise<void> {
  const { businessId, ruleId, factId } = suite;
  const client = await suite.writer!.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO finos.document_tax_facts
         (business_id, id, document_type, document_id, document_date, rule_id, supply_type, place_of_supply, hsn, taxable_paise, tax_lines)
       VALUES ($1,$2,'INVOICE','concurrent-invoice','2026-11-20',$3,'INTRASTATE','27','7208',10000,$4)`,
      [businessId, factId, ruleId, JSON.stringify([{ component: "CGST", rate: "0.09", amount: "9.00" }])],
    );
    await client.query("UPDATE finos.business_state SET version = version + 1 WHERE business_id = $1", [businessId]);
    await client.query("UPDATE finos.businesses SET name = 'Newer name' WHERE id = $1", [businessId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function resetGeneration(): Promise<void> {
  const { admin, businessId } = suite;
  await admin!.pool.query("DELETE FROM finos.document_tax_facts WHERE business_id = $1", [businessId]);
  await admin!.pool.query("UPDATE finos.business_state SET version = 1 WHERE business_id = $1", [businessId]);
  await admin!.pool.query("UPDATE finos.businesses SET name = 'Older name' WHERE id = $1", [businessId]);
}

describe.skipIf(!DATABASE_URL)("workspace read snapshot on isolated PostgreSQL", () => {
  beforeAll(async () => {
    execFileSync(process.execPath, [fileURLToPath(new URL("../../../scripts/migrate.mjs", import.meta.url))], {
      env: { ...process.env, FINOS_DATABASE_URL: DATABASE_URL },
      timeout: 45_000,
    });
    const admin = new Db({ connectionString: DATABASE_URL });
    suite.admin = admin;
    suite.writer = new Db({ connectionString: DATABASE_URL });
    const businessId = randomUUID();
    const categoryId = randomUUID();
    const ruleId = randomUUID();
    suite.businessId = businessId;
    suite.categoryId = categoryId;
    suite.ruleId = ruleId;
    suite.factId = randomUUID();

    await admin.pool.query(
      `INSERT INTO finos.businesses (id, legal_name, name, state, state_code, place_of_supply)
       VALUES ($1,'Snapshot Co','Older name','Maharashtra','27','27')`,
      [businessId],
    );
    await admin.pool.query(`INSERT INTO finos.business_state (business_id, version) VALUES ($1, 1)`, [businessId]);
    await admin.pool.query(
      `INSERT INTO finos.tax_categories (id, business_id, name) VALUES ($1,$2,'GST 18%')`,
      [categoryId, businessId],
    );
    await admin.pool.query(
      `INSERT INTO finos.tax_rule_versions (id, business_id, tax_category_id, supply_type, effective_from, components)
       VALUES ($1,$2,$3,'INTRASTATE','2026-01-01',$4)`,
      [ruleId, businessId, categoryId, JSON.stringify([{ code: "CGST", rate: "0.09" }])],
    );

    const runtimePassword = randomUUID();
    await admin.pool.query(`ALTER ROLE finos_app PASSWORD '${runtimePassword}'`);
    const runtimeUrl = new URL(DATABASE_URL);
    runtimeUrl.username = "finos_app";
    runtimeUrl.password = runtimePassword;
    suite.runtime = new Db({ connectionString: runtimeUrl.toString() });
  }, 60_000);

  afterAll(async () => {
    const { admin, businessId } = suite;
    if (admin && businessId) {
      await admin.pool.query("SET statement_timeout = 3000");
      for (const table of [
        "document_tax_facts", "domain_records", "tax_rule_versions", "tax_categories",
        "business_state",
      ]) {
        await admin.pool.query(`DELETE FROM finos.${table} WHERE business_id = $1`, [businessId]);
      }
      await admin.pool.query(`DELETE FROM finos.businesses WHERE id = $1`, [businessId]);
    }
    if (suite.runtime) await suite.runtime.end();
    if (suite.writer) await suite.writer.end();
    if (admin) await admin.end();
  });

  it("RED: plain BEGIN mixes an older version/profile with a newer fact", async () => {
    await resetGeneration();
    const mixed = await new WorkspaceRepo(snapshotDb("plain", commitNewerGeneration)).loadSnapshot(
      suite.businessId!,
    );
    expect(mixed.version).toBe(1n);
    expect(mixed.profile?.name).toBe("Older name");
    expect(mixed.state.taxFacts).toHaveLength(1);
    expect(mixed.state.taxFacts[0]!.id).toBe(suite.factId);
  });

  it("GREEN: repeatable read returns one generation, and the next snapshot sees all of the newer one", async () => {
    await resetGeneration();
    const coherent = await new WorkspaceRepo(
      snapshotDb("repeatable", commitNewerGeneration),
    ).loadSnapshot(suite.businessId!);
    expect(coherent.version).toBe(1n);
    expect(coherent.profile?.name).toBe("Older name");
    expect(coherent.state.taxFacts).toEqual([]);

    // The injected commit is now durable; a fresh snapshot must see all of it.
    const newer = await new WorkspaceRepo(suite.admin!).loadSnapshot(suite.businessId!);
    expect(newer.version).toBe(2n);
    expect(newer.profile?.name).toBe("Newer name");
    expect(newer.state.taxFacts).toHaveLength(1);
    expect(newer.state.taxFacts[0]!.id).toBe(suite.factId);
  });

  it("reads the profile through the restricted runtime role without direct businesses access", async () => {
    const snapshot = await new WorkspaceRepo(suite.runtime!).loadSnapshot(suite.businessId!);
    expect(snapshot.profile?.id).toBe(suite.businessId);
    expect(snapshot.profile?.stateCode).toBe("27");
    expect(snapshot.profile?.name).toBe("Newer name");

    await expect(
      suite.runtime!.pool.query("SELECT id FROM finos.businesses WHERE id = $1", [suite.businessId]),
    ).rejects.toThrow(/permission denied/);
  });

  it("returns an empty snapshot for a nonexistent business", async () => {
    const missing = await new WorkspaceRepo(suite.runtime!).loadSnapshot(randomUUID());
    expect(missing.version).toBe(0n);
    expect(missing.profile).toBeUndefined();
    expect(missing.state.accounts).toEqual([]);
    expect(missing.state.taxFacts).toEqual([]);
    expect(missing.state.parties).toEqual([]);
  });
});
