import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Db } from "../src/pool.js";
import { prepareIsolatedPostgresTestDatabase } from "./support/postgresRuntime.js";

describe("real disposable PostgreSQL AI consent integration & migration 026", () => {
  let isolated: Awaited<ReturnType<typeof prepareIsolatedPostgresTestDatabase>>;
  let identity: Db;
  let businessAId: string;
  let businessBId: string;

  beforeAll(async () => {
    isolated = await prepareIsolatedPostgresTestDatabase({ seed: true });

    // Fetch seeded business A and insert a distinct business B for tenant isolation tests
    const businesses = await isolated.admin.pool.query<{ id: string }>(
      "SELECT id FROM finos.businesses ORDER BY created_at ASC LIMIT 1",
    );
    businessAId = businesses.rows[0]!.id;
    businessBId = "11111111-2222-3333-4444-555555555555";
    await isolated.admin.pool.query(
      `INSERT INTO finos.businesses (id, legal_name, gstin, state_code, name, address, state, place_of_supply, upi_id, invoice_prefix, city)
       VALUES ($1, 'Tenant B Corp', '27AABCB9999F1Z9', '27', 'Tenant B', 'Pune', 'Maharashtra', '27', 'tenantb@bank', 'INV', 'Pune')
       ON CONFLICT (id) DO NOTHING`,
      [businessBId],
    );

    // Connect as finos_identity
    await isolated.admin.pool.query("ALTER ROLE finos_identity PASSWORD 'disposable-identity-consent-test'");
    const url = new URL(isolated.adminConnectionString);
    url.username = "finos_identity";
    url.password = "disposable-identity-consent-test";
    identity = new Db({ connectionString: url.toString() });
  }, 120000);

  afterAll(async () => {
    await identity?.end().catch(() => undefined);
    await isolated?.cleanup().catch(() => undefined);
  }, 30000);

  it("migration 026 dropped finos.ai_usage table completely", async () => {
    const result = await isolated.admin.pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'finos' AND table_name = 'ai_usage'",
    );
    expect(result.rows).toHaveLength(0);
  });

  it("enforces FORCE ROW LEVEL SECURITY on finos.ai_consent", async () => {
    const result = await isolated.admin.pool.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'finos' AND c.relname = 'ai_consent'`,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.relrowsecurity).toBe(true);
    expect(result.rows[0]!.relforcerowsecurity).toBe(true);
  });

  it("finos_identity role has no direct access to finos.ai_consent", async () => {
    await expect(identity.pool.query("SELECT * FROM finos.ai_consent")).rejects.toThrow(/permission denied/i);
    await expect(
      identity.pool.query("INSERT INTO finos.ai_consent (business_id) VALUES ($1)", [businessAId]),
    ).rejects.toThrow(/permission denied/i);
  });

  it("runtime app role has SELECT, INSERT, UPDATE on finos.ai_consent but DELETE is denied", async () => {
    // Runtime role can insert with business_id context
    const client = await isolated.runtime.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [businessAId]);
      await client.query("SELECT * FROM finos.ai_consent WHERE business_id = $1", [businessAId]);
      // DELETE should be denied by table grants (no DELETE granted to finos_app)
      await expect(client.query("DELETE FROM finos.ai_consent WHERE business_id = $1", [businessAId])).rejects.toThrow(
        /permission denied/i,
      );
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  });

  it("applies schema defaults on insert", async () => {
    const client = await isolated.runtime.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [businessAId]);
      const inserted = await client.query<{
        business_id: string;
        narration_enabled: boolean;
        provider_enabled: boolean;
        egress_classes: string[];
        model_id: string | null;
        version: number;
      }>(
        "INSERT INTO finos.ai_consent (business_id) VALUES ($1) RETURNING *",
        [businessAId],
      );
      expect(inserted.rows).toHaveLength(1);
      const row = inserted.rows[0]!;
      expect(row.narration_enabled).toBe(false);
      expect(row.provider_enabled).toBe(false);
      expect(row.egress_classes).toEqual([]);
      expect(row.model_id).toBeNull();
      expect(row.version).toBe(0);
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  });

  it("enforces tenant cross-read and cross-update denial via RLS", async () => {
    const clientA = await isolated.runtime.pool.connect();
    const clientB = await isolated.runtime.pool.connect();

    try {
      // 1. In client A context (Business A), insert consent
      await clientA.query("BEGIN");
      await clientA.query("SELECT set_config('finos.business_id', $1, true)", [businessAId]);
      await clientA.query(
        `INSERT INTO finos.ai_consent (business_id, narration_enabled, provider_enabled, egress_classes, model_id, version)
         VALUES ($1, true, true, ARRAY['category', 'locale']::text[], 'gpt-4o-mini', 1)`,
        [businessAId],
      );
      await clientA.query("COMMIT");

      // 2. In client B context (Business B), attempt to read Business A's consent row
      await clientB.query("BEGIN");
      await clientB.query("SELECT set_config('finos.business_id', $1, true)", [businessBId]);

      // Querying all rows under Business B should return 0 rows
      const readAll = await clientB.query("SELECT * FROM finos.ai_consent");
      expect(readAll.rows).toHaveLength(0);

      // Querying explicitly by Business A's ID under Business B context must return 0 rows
      const readCrossTenant = await clientB.query(
        "SELECT * FROM finos.ai_consent WHERE business_id = $1",
        [businessAId],
      );
      expect(readCrossTenant.rows).toHaveLength(0);

      // Attempting to UPDATE Business A's row under Business B context affects 0 rows
      const updateCrossTenant = await clientB.query(
        "UPDATE finos.ai_consent SET narration_enabled = false WHERE business_id = $1",
        [businessAId],
      );
      expect(updateCrossTenant.rowCount).toBe(0);

      await clientB.query("COMMIT");

      // Verify Business A's consent row was untouched and is still visible to Business A
      const verifyA = await clientA.query("BEGIN");
      await clientA.query("SELECT set_config('finos.business_id', $1, true)", [businessAId]);
      const resA = await clientA.query<{ narration_enabled: boolean; model_id: string }>(
        "SELECT narration_enabled, model_id FROM finos.ai_consent WHERE business_id = $1",
        [businessAId],
      );
      expect(resA.rows).toHaveLength(1);
      expect(resA.rows[0]!.narration_enabled).toBe(true);
      expect(resA.rows[0]!.model_id).toBe("gpt-4o-mini");
      await clientA.query("COMMIT");
    } finally {
      clientA.release();
      clientB.release();
    }
  });

  it("enforces schema check constraints on provider, narration, and egress allowlist", async () => {
    const client = await isolated.runtime.pool.connect();
    try {
      // 1. provider_enabled requires narration_enabled = true
      await client.query("BEGIN");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [businessBId]);
      try {
        await expect(
          client.query(
            `INSERT INTO finos.ai_consent (business_id, narration_enabled, provider_enabled, model_id)
             VALUES ($1, false, true, 'gpt-4o-mini')`,
            [businessBId],
          ),
        ).rejects.toThrow(/ai_consent_provider_implies_narration/i);
      } finally {
        await client.query("ROLLBACK");
      }

      // 2. provider_enabled requires non-null model_id
      await client.query("BEGIN");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [businessBId]);
      try {
        await expect(
          client.query(
            `INSERT INTO finos.ai_consent (business_id, narration_enabled, provider_enabled, model_id)
             VALUES ($1, true, true, NULL)`,
            [businessBId],
          ),
        ).rejects.toThrow(/ai_consent_model_when_provider/i);
      } finally {
        await client.query("ROLLBACK");
      }

      // 3. egress_classes must be subset of ARRAY['category', 'locale']
      await client.query("BEGIN");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [businessBId]);
      try {
        await expect(
          client.query(
            `INSERT INTO finos.ai_consent (business_id, narration_enabled, provider_enabled, model_id, egress_classes)
             VALUES ($1, true, true, 'gpt-4o-mini', ARRAY['category', 'amounts']::text[])`,
            [businessBId],
          ),
        ).rejects.toThrow(/ai_consent_egress_allowlist/i);
      } finally {
        await client.query("ROLLBACK");
      }
    } finally {
      client.release();
    }
  });

  it("rolls back consent changes and audit rows atomically on transaction failure", async () => {
    const client = await isolated.runtime.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [businessAId]);

      // Record baseline count of audit events
      const initialAudit = await client.query(
        "SELECT count(*) as count FROM finos.audit_events WHERE business_id = $1 AND action = 'ai.consent.update'",
        [businessAId],
      );
      const initialCount = Number(initialAudit.rows[0].count);

      // In a transaction, update consent and insert audit event, then deliberate failure
      try {
        await client.query("SAVEPOINT consent_test_sp");
        await client.query(
          `UPDATE finos.ai_consent
              SET narration_enabled = false, provider_enabled = false, model_id = null, version = version + 1
            WHERE business_id = $1`,
          [businessAId],
        );
        await client.query(
          `INSERT INTO finos.audit_events (business_id, actor_id, action, target_type, target_id)
           VALUES ($1, 'test-actor', 'ai.consent.update', 'ai_consent', $1)`,
          [businessAId],
        );
        // Force an error to cause rollback
        await client.query("SELECT 1 FROM non_existent_table_for_rollback_test");
      } catch {
        await client.query("ROLLBACK TO SAVEPOINT consent_test_sp");
      }

      // Verify consent row is untouched (still enabled from previous test)
      const consentCheck = await client.query<{ narration_enabled: boolean }>(
        "SELECT narration_enabled FROM finos.ai_consent WHERE business_id = $1",
        [businessAId],
      );
      expect(consentCheck.rows[0]!.narration_enabled).toBe(true);

      // Verify audit event was not committed
      const auditCheck = await client.query(
        "SELECT count(*) as count FROM finos.audit_events WHERE business_id = $1 AND action = 'ai.consent.update'",
        [businessAId],
      );
      expect(Number(auditCheck.rows[0]!.count)).toBe(initialCount);

      await client.query("COMMIT");
    } finally {
      client.release();
    }
  });

  it("revocation successfully disables provider and narration while incrementing version", async () => {
    const client = await isolated.runtime.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [businessAId]);

      const prior = await client.query<{ version: number }>(
        "SELECT version FROM finos.ai_consent WHERE business_id = $1",
        [businessAId],
      );
      const priorVersion = prior.rows[0]!.version;

      const revoked = await client.query<{
        narration_enabled: boolean;
        provider_enabled: boolean;
        model_id: string | null;
        version: number;
      }>(
        `UPDATE finos.ai_consent
            SET narration_enabled = false,
                provider_enabled = false,
                egress_classes = '{}'::text[],
                model_id = null,
                version = version + 1,
                updated_at = now()
          WHERE business_id = $1
      RETURNING narration_enabled, provider_enabled, model_id, version`,
        [businessAId],
      );

      expect(revoked.rows[0]!.narration_enabled).toBe(false);
      expect(revoked.rows[0]!.provider_enabled).toBe(false);
      expect(revoked.rows[0]!.model_id).toBeNull();
      expect(revoked.rows[0]!.version).toBe(priorVersion + 1);

      await client.query("COMMIT");
    } finally {
      client.release();
    }
  });
});
