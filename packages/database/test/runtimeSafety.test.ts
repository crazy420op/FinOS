import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Db } from "../src/pool.js";
import { assertRuntimeRole } from "../src/runtimeSafety.js";
import { prepareIsolatedPostgresTestDatabase } from "./support/postgresRuntime.js";

describe("production role preflight on real PostgreSQL", () => {
  let isolated: Awaited<ReturnType<typeof prepareIsolatedPostgresTestDatabase>>;
  let identity: Db;
  beforeAll(async () => {
    isolated = await prepareIsolatedPostgresTestDatabase();
    await isolated.admin.pool.query("ALTER ROLE finos_identity PASSWORD 'disposable-identity-test'");
    const url = new URL(isolated.adminConnectionString);
    url.username = "finos_identity"; url.password = "disposable-identity-test";
    identity = new Db({ connectionString: url.toString() });
  }, 120000);
  afterAll(async () => { await identity?.end(); await isolated?.cleanup(); }, 30000);
  it("accepts separated app and intentionally cross-tenant identity roles", async () => {
    await expect(assertRuntimeRole(isolated.runtime.pool, "workspace")).resolves.toBeUndefined();
    await expect(assertRuntimeRole(identity.pool, "identity")).resolves.toBeUndefined();
  });
  it("rejects admin credentials and swapped roles", async () => {
    await expect(assertRuntimeRole(isolated.admin.pool, "workspace")).rejects.toThrow("Unsafe");
    await expect(assertRuntimeRole(identity.pool, "workspace")).rejects.toThrow("Unsafe");
    await expect(assertRuntimeRole(isolated.runtime.pool, "identity")).rejects.toThrow("Unsafe");
  });
  it("rejects accidental ledger grants to identity", async () => {
    await isolated.admin.pool.query("GRANT SELECT ON finos.journals TO finos_identity");
    try { await expect(assertRuntimeRole(identity.pool, "identity")).rejects.toThrow("Unsafe"); }
    finally { await isolated.admin.pool.query("REVOKE SELECT ON finos.journals FROM finos_identity"); }
  });
  it("rejects accounting roles that can SET ROLE to the identity role", async () => {
    const grant = await isolated.admin.pool.query("SELECT format('GRANT finos_identity TO %I', $1::text) AS sql", [isolated.runtimeRoleName]);
    const revoke = await isolated.admin.pool.query("SELECT format('REVOKE finos_identity FROM %I', $1::text) AS sql", [isolated.runtimeRoleName]);
    await isolated.admin.pool.query(grant.rows[0].sql);
    try { await expect(assertRuntimeRole(isolated.runtime.pool, "workspace")).rejects.toThrow("Unsafe"); }
    finally { await isolated.admin.pool.query(revoke.rows[0].sql); }
  });
  it("rejects disabled ledger row-level security", async () => {
    await isolated.admin.pool.query("ALTER TABLE finos.journals DISABLE ROW LEVEL SECURITY");
    try { await expect(assertRuntimeRole(isolated.runtime.pool, "workspace")).rejects.toThrow("Unsafe"); }
    finally { await isolated.admin.pool.query("ALTER TABLE finos.journals ENABLE ROW LEVEL SECURITY"); }
  });
});
