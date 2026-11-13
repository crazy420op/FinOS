import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Db } from "@finos/database";
import {
  executeIrnGeneration,
  checkExistingSuccessfulIrn,
  findClaimByIdempotencyKey,
  computeCanonicalIrnHash,
  type IrnAdapter,
} from "./gstOperations";

const DATABASE_URL = process.env.FINOS_TEST_DATABASE_URL ?? "";

function createTestInvoice(businessId: string, invoiceId: string, partyId: string) {
  return {
    id: invoiceId,
    businessId,
    seriesId: "series-test",
    number: `INV-${invoiceId.slice(0, 8)}`,
    date: "2026-11-13",
    partyId,
    status: "posted",
    lines: [
      {
        itemId: "item-1",
        name: "Software Consulting",
        description: "Implementation of IRN orchestration",
        hsn: "998314",
        quantity: 1,
        unit: "NOS",
        unitPrice: 100000,
        taxable: 100000,
        taxRate: 0.18,
        cgst: 9000,
        sgst: 9000,
        igst: 0,
      },
    ],
    taxable: 100000,
    cgst: 9000,
    sgst: 9000,
    igst: 0,
    total: 118000,
  };
}

function createTestParty(businessId: string, partyId: string) {
  return {
    id: partyId,
    businessId,
    name: "Enterprise Buyer Pvt Ltd",
    gstin: "27AAAAA0000A1Z5",
    pan: "AAAAA0000A",
    state: "27",
    isComposition: false,
    address: {
      line1: "123 Business Park",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400001",
    },
  };
}

function createTestBusiness(businessId: string) {
  return {
    id: businessId,
    legalName: "FinOS Core Systems Private Limited",
    tradeName: "FinOS",
    gstin: "27AABCF1234F1Z6",
    state: "27",
    stateCode: "27",
    placeOfSupply: "27",
  };
}

describe.skipIf(!DATABASE_URL)("GST Operations IRN Orchestration (PostgreSQL Integration)", () => {
  let admin: Db;
  let runtimeDb: Db;
  const businessIdA = randomUUID();
  const businessIdB = randomUUID();
  const partyIdA = randomUUID();
  const partyIdB = randomUUID();

  beforeAll(async () => {
    // 1. Ensure migrations are applied to test database
    execFileSync(
      process.execPath,
      [fileURLToPath(new URL("../../../scripts/migrate.mjs", import.meta.url))],
      {
        env: { ...process.env, FINOS_DATABASE_URL: DATABASE_URL },
        timeout: 45_000,
      },
    );

    // 2. Connect admin
    admin = new Db({ connectionString: DATABASE_URL });

    // 3. Connect runtime as finos_app with fresh password
    const runtimePassword = randomUUID();
    await admin.pool.query(`ALTER ROLE finos_app PASSWORD '${runtimePassword}'`);
    const runtimeUrl = new URL(DATABASE_URL);
    runtimeUrl.username = "finos_app";
    runtimeUrl.password = runtimePassword;
    runtimeDb = new Db({ connectionString: runtimeUrl.toString() });

    // 4. Seed test businesses and parties
    for (const [bizId, partyId] of [
      [businessIdA, partyIdA],
      [businessIdB, partyIdB],
    ]) {
      await admin.pool.query(
        `INSERT INTO finos.businesses (id, legal_name, name, state, state_code, place_of_supply)
         VALUES ($1, $2, 'FinOS Test', 'Maharashtra', '27', '27')
         ON CONFLICT (id) DO NOTHING`,
        [bizId, `FinOS Test Biz ${bizId.slice(0, 6)}`],
      );
      await admin.pool.query(
        `INSERT INTO finos.business_state (business_id, version)
         VALUES ($1, 1)
         ON CONFLICT (business_id) DO NOTHING`,
        [bizId],
      );
      await admin.pool.query(
        `INSERT INTO finos.parties (id, business_id, name, gstin, kind)
         VALUES ($1, $2, 'Enterprise Buyer', '27AAAAA0000A1Z5', 'CUSTOMER')
         ON CONFLICT (business_id, id) DO NOTHING`,
        [partyId, bizId],
      );
    }
  }, 60_000);

  async function seedInvoice(bizId: string, invoiceId: string, partyId: string) {
    await admin.pool.query(
      `INSERT INTO finos.invoices (
         id, business_id, number, status, buyer_party_id, place_of_supply, supply_type, invoice_date,
         taxable_paise, tax_paise, total_paise
       ) VALUES ($1, $2, $3, 'POSTED', $4, '27', 'INTRASTATE', '2026-11-13', 10000000, 1800000, 11800000)
       ON CONFLICT (business_id, id) DO NOTHING`,
      [invoiceId, bizId, `INV-${invoiceId.slice(0, 8)}`, partyId],
    );
  }

  afterAll(async () => {
    if (admin) {
      for (const bizId of [businessIdA, businessIdB]) {
        await admin.pool.query(`DELETE FROM finos.provider_events WHERE business_id = $1`, [bizId]);
        await admin.pool.query(`DELETE FROM finos.gst_operations WHERE business_id = $1`, [bizId]);
        await admin.pool.query(`DELETE FROM finos.invoice_irns WHERE business_id = $1`, [bizId]);
        await admin.pool.query(`DELETE FROM finos.invoices WHERE business_id = $1`, [bizId]);
        await admin.pool.query(`DELETE FROM finos.parties WHERE business_id = $1`, [bizId]);
        await admin.pool.query(`DELETE FROM finos.gst_irn_claims WHERE business_id = $1`, [bizId]);
        await admin.pool.query(`DELETE FROM finos.business_state WHERE business_id = $1`, [bizId]);
        await admin.pool.query(`DELETE FROM finos.businesses WHERE id = $1`, [bizId]);
      }
      await admin.end();
    }
    if (runtimeDb) {
      await runtimeDb.end();
    }
  });

  it("1. Injectable fake live adapter seam successfully generates and persists IRN end-to-end", async () => {
    const invoiceId = randomUUID();
    await seedInvoice(businessIdA, invoiceId, partyIdA);
    const inv = createTestInvoice(businessIdA, invoiceId, partyIdA);
    const party = createTestParty(businessIdA, partyIdA);
    const business = createTestBusiness(businessIdA);
    const idemKey = `test-key-${randomUUID()}`;

    const expectedIrn = "1111222233334444555566667777888899990000111122223333444455556666";
    const fakeAdapter: IrnAdapter = {
      name: "NIC",
      generateIrn: async (_req) => ({
        ok: true,
        value: {
          irn: expectedIrn,
          ackNo: "123456789012345",
          ackDt: "2026-11-13T10:00:00.000Z",
          signedInvoice: "signed-inv",
          signedQrCode: "signed-qr",
        },
      }),
    };

    const result = await executeIrnGeneration(
      {
        businessId: businessIdA,
        invoiceId,
        actorId: businessIdA,
        idempotencyKey: idemKey,
        expectedVersion: null,
        body: { invoiceId },
      },
      null,
      inv,
      party,
      business,
      inv.lines,
      {
        db: runtimeDb,
        providerAdapter: fakeAdapter,
        environment: "LIVE",
      },
    );

    expect(result.ok).toBe(true);
    expect(result.irn).toBe(expectedIrn);
    expect(result.outcome).toBe("SUCCESS");

    // Verify claim in database under RLS
    const claim = await findClaimByIdempotencyKey(businessIdA, idemKey, runtimeDb);
    expect(claim).toBeDefined();
    expect(claim!.status).toBe("SUCCESS");
    expect(claim!.irn).toBe(expectedIrn);
    expect(claim!.provider_name).toBe("NIC");

    // Verify active IRN in invoice_irns
    const existing = await checkExistingSuccessfulIrn(businessIdA, invoiceId, {
      environment: "LIVE",
      db: runtimeDb,
    });
    expect(existing).toBeDefined();
    expect(existing!.irn).toBe(expectedIrn);

    // Verify idempotent replay returns ALREADY_EXISTS with identical IRN
    const replay = await executeIrnGeneration(
      {
        businessId: businessIdA,
        invoiceId,
        actorId: businessIdA,
        idempotencyKey: idemKey,
        expectedVersion: null,
        body: { invoiceId },
      },
      null,
      inv,
      party,
      business,
      inv.lines,
      {
        db: runtimeDb,
        providerAdapter: fakeAdapter,
        environment: "LIVE",
      },
    );
    expect(replay.ok).toBe(true);
    expect(replay.replayed).toBe(true);
    expect(replay.irn).toBe(expectedIrn);
  });

  it("2. Same idempotency key with modified payload throws IDEMPOTENCY_CONFLICT", async () => {
    const invoiceId = randomUUID();
    await seedInvoice(businessIdA, invoiceId, partyIdA);
    const inv = createTestInvoice(businessIdA, invoiceId, partyIdA);
    const party = createTestParty(businessIdA, partyIdA);
    const business = createTestBusiness(businessIdA);
    const idemKey = `conflict-key-${randomUUID()}`;

    const fakeAdapter: IrnAdapter = {
      name: "NIC",
      generateIrn: async () => ({
        ok: true,
        value: {
          irn: "2222222233334444555566667777888899990000111122223333444455556666",
          ackNo: "987654321",
          ackDt: "2026-11-13T10:00:00.000Z",
          signedInvoice: "signed-inv",
          signedQrCode: "signed-qr",
        },
      }),
    };

    // First request succeeds
    await executeIrnGeneration(
      {
        businessId: businessIdA,
        invoiceId,
        actorId: businessIdA,
        idempotencyKey: idemKey,
        expectedVersion: null,
        body: { invoiceId },
      },
      null,
      inv,
      party,
      business,
      inv.lines,
      {
        db: runtimeDb,
        providerAdapter: fakeAdapter,
        environment: "LIVE",
      },
    );

    // Second request with same idempotency key but changed body payload
    await expect(
      executeIrnGeneration(
        {
          businessId: businessIdA,
          invoiceId,
          actorId: businessIdA,
          idempotencyKey: idemKey,
          expectedVersion: null,
          body: { invoiceId, modifiedPayload: "tampered_value" },
        },
        null,
        inv,
        party,
        business,
        inv.lines,
        {
          db: runtimeDb,
          providerAdapter: fakeAdapter,
          environment: "LIVE",
        },
      ),
    ).rejects.toThrow(/IDEMPOTENCY_CONFLICT/);
  });

  it("3. Concurrent different keys for same document identity blocks duplicate generation", async () => {
    const invoiceId = randomUUID();
    await seedInvoice(businessIdA, invoiceId, partyIdA);
    const inv = createTestInvoice(businessIdA, invoiceId, partyIdA);
    const party = createTestParty(businessIdA, partyIdA);
    const business = createTestBusiness(businessIdA);

    const key1 = `conc-key-1-${randomUUID()}`;
    const key2 = `conc-key-2-${randomUUID()}`;

    let callCount = 0;
    const fakeAdapter: IrnAdapter = {
      name: "NIC",
      generateIrn: async () => {
        callCount++;
        // Introduce small artificial latency to allow concurrency overlap
        await new Promise((r) => setTimeout(r, 40));
        return {
          ok: true,
          value: {
            irn: "3333222233334444555566667777888899990000111122223333444455556666",
            ackNo: "1122334455",
            ackDt: "2026-11-13T10:00:00.000Z",
            signedInvoice: "signed-inv",
            signedQrCode: "signed-qr",
          },
        };
      },
    };

    // Run both concurrently
    const [res1, res2] = await Promise.all([
      executeIrnGeneration(
        {
          businessId: businessIdA,
          invoiceId,
          actorId: businessIdA,
          idempotencyKey: key1,
          expectedVersion: null,
          body: { invoiceId },
        },
        null,
        inv,
        party,
        business,
        inv.lines,
        { db: runtimeDb, providerAdapter: fakeAdapter, environment: "LIVE" },
      ),
      executeIrnGeneration(
        {
          businessId: businessIdA,
          invoiceId,
          actorId: businessIdA,
          idempotencyKey: key2,
          expectedVersion: null,
          body: { invoiceId },
        },
        null,
        inv,
        party,
        business,
        inv.lines,
        { db: runtimeDb, providerAdapter: fakeAdapter, environment: "LIVE" },
      ),
    ]);

    // One must succeed as SUCCESS
    // The other must either see ALREADY_EXISTS or UNKNOWN_OUTCOME (in-flight block)
    // CRITICAL: Remote provider must NOT be dispatched twice for the same invoice!
    expect(callCount).toBe(1);
    const generated = [res1, res2].filter((r) => r.ok && r.outcome === "SUCCESS");
    expect(generated.length).toBe(1);
  });

  it("4. Crash simulation: unresolved PENDING claim durably blocks resend", async () => {
    const invoiceId = randomUUID();
    await seedInvoice(businessIdA, invoiceId, partyIdA);
    const inv = createTestInvoice(businessIdA, invoiceId, partyIdA);
    const party = createTestParty(businessIdA, partyIdA);
    const business = createTestBusiness(businessIdA);
    const idemKey = `crash-key-${randomUUID()}`;
    const canonicalHash = computeCanonicalIrnHash(inv, party, business, { invoiceId });

    // Insert an unresolved PENDING claim directly into PostgreSQL (simulating crash mid-flight)
    await runtimeDb.withBusiness(businessIdA, async (client) => {
      await client.query(
        `INSERT INTO finos.gst_irn_claims (
           id, business_id, invoice_id, provider_name, environment,
           idempotency_key, request_hash, status
         ) VALUES ($1, $2, $3, 'NIC', 'LIVE', $4, $5, 'PENDING')`,
        [randomUUID(), businessIdA, invoiceId, idemKey, canonicalHash],
      );
    });

    let adapterCalled = false;
    const fakeAdapter: IrnAdapter = {
      name: "NIC",
      generateIrn: async () => {
        adapterCalled = true;
        return {
          ok: true,
          value: {
            irn: "never-called",
            ackNo: "1",
            ackDt: "2026-11-13T00:00:00.000Z",
            signedInvoice: "signed-inv",
            signedQrCode: "signed-qr",
          },
        };
      },
    };

    // Attempt generation with same invoice
    const result = await executeIrnGeneration(
      {
        businessId: businessIdA,
        invoiceId,
        actorId: businessIdA,
        idempotencyKey: idemKey,
        expectedVersion: null,
        body: { invoiceId },
      },
      null,
      inv,
      party,
      business,
      inv.lines,
      { db: runtimeDb, providerAdapter: fakeAdapter, environment: "LIVE" },
    );

    // Must block resend without calling adapter
    expect(adapterCalled).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe("UNKNOWN_OUTCOME");
    expect(result.errors?.[0]?.message).toContain("unresolved");
  });

  it("5. Atomic finalize failure retains claim and records UNKNOWN_OUTCOME", async () => {
    const invoiceId = randomUUID();
    await seedInvoice(businessIdA, invoiceId, partyIdA);
    const inv = createTestInvoice(businessIdA, invoiceId, partyIdA);
    const party = createTestParty(businessIdA, partyIdA);
    const business = createTestBusiness(businessIdA);
    const idemKey = `fail-finalize-${randomUUID()}`;

    const fakeAdapter: IrnAdapter = {
      name: "NIC",
      generateIrn: async () => ({
        ok: true,
        value: {
          irn: "4444222233334444555566667777888899990000111122223333444455556666",
          ackNo: "8877665544",
          ackDt: "2026-11-13T10:00:00.000Z",
          signedInvoice: "signed-inv",
          signedQrCode: "signed-qr",
        },
      }),
    };

    // Create a proxy DB that fails when inserting into finos.invoice_irns
    const failingDb = {
      withBusiness: async <T>(bizId: string, fn: (client: any) => Promise<T>): Promise<T> => {
        return runtimeDb.withBusiness(bizId, async (client) => {
          const proxiedClient = {
            query: async (text: any, params?: any) => {
              if (typeof text === "string" && text.includes("INSERT INTO finos.invoice_irns")) {
                throw new Error("Simulated database constraint crash during finalize");
              }
              return client.query(text, params);
            },
          };
          return fn(proxiedClient);
        });
      },
    } as unknown as Db;

    const result = await executeIrnGeneration(
      {
        businessId: businessIdA,
        invoiceId,
        actorId: businessIdA,
        idempotencyKey: idemKey,
        expectedVersion: null,
        body: { invoiceId },
      },
      null,
      inv,
      party,
      business,
      inv.lines,
      { db: failingDb, providerAdapter: fakeAdapter, environment: "LIVE" },
    );

    // Finalize failure must return UNKNOWN_OUTCOME (since external remote provider already succeeded)
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe("UNKNOWN_OUTCOME");

    // The claim in the database must reflect UNKNOWN_OUTCOME
    const claim = await findClaimByIdempotencyKey(businessIdA, idemKey, runtimeDb);
    expect(claim).toBeDefined();
    expect(claim!.status).toBe("UNKNOWN_OUTCOME");
  });

  it("6. RLS cross-tenant isolation: Tenant B cannot access Tenant A claims or IRNs", async () => {
    const invoiceId = randomUUID();
    await seedInvoice(businessIdA, invoiceId, partyIdA);
    const invA = createTestInvoice(businessIdA, invoiceId, partyIdA);
    const partyA = createTestParty(businessIdA, partyIdA);
    const businessA = createTestBusiness(businessIdA);
    const idemKeyA = `tenant-a-key-${randomUUID()}`;

    const fakeAdapter: IrnAdapter = {
      name: "NIC",
      generateIrn: async () => ({
        ok: true,
        value: {
          irn: "5555222233334444555566667777888899990000111122223333444455556666",
          ackNo: "5544332211",
          ackDt: "2026-11-13T10:00:00.000Z",
          signedInvoice: "signed-inv",
          signedQrCode: "signed-qr",
        },
      }),
    };

    // Tenant A generates IRN
    const resA = await executeIrnGeneration(
      {
        businessId: businessIdA,
        invoiceId,
        actorId: businessIdA,
        idempotencyKey: idemKeyA,
        expectedVersion: null,
        body: { invoiceId },
      },
      null,
      invA,
      partyA,
      businessA,
      invA.lines,
      { db: runtimeDb, providerAdapter: fakeAdapter, environment: "LIVE" },
    );
    expect(resA.ok).toBe(true);

    // Query under Tenant B's session using RLS
    await runtimeDb.withBusiness(businessIdB, async (client) => {
      // 1. Tenant B cannot see Tenant A's claim
      const claimsRes = await client.query(
        `SELECT * FROM finos.gst_irn_claims WHERE idempotency_key = $1`,
        [idemKeyA],
      );
      expect(claimsRes.rows.length).toBe(0);

      // 2. Tenant B cannot see Tenant A's invoice_irns
      const irnRes = await client.query(
        `SELECT * FROM finos.invoice_irns WHERE irn = $1`,
        [resA.irn],
      );
      expect(irnRes.rows.length).toBe(0);
    });
  });

  it("7. Simulation vs Live isolation: SIMULATION IRN is never reused for LIVE requests", async () => {
    const invoiceId = randomUUID();
    await seedInvoice(businessIdA, invoiceId, partyIdA);
    const inv = createTestInvoice(businessIdA, invoiceId, partyIdA);
    const party = createTestParty(businessIdA, partyIdA);
    const business = createTestBusiness(businessIdA);

    // 1. Generate SIMULATION IRN
    const simKey = `sim-key-${randomUUID()}`;
    const simRes = await executeIrnGeneration(
      {
        businessId: businessIdA,
        invoiceId,
        actorId: businessIdA,
        idempotencyKey: simKey,
        expectedVersion: null,
        body: { invoiceId },
      },
      null,
      inv,
      party,
      business,
      inv.lines,
      { db: runtimeDb, environment: "SIMULATION" },
    );
    expect(simRes.ok).toBe(true);
    expect(simRes.irn).toHaveLength(64);

    // 2. Now request LIVE IRN for the same invoice using fake live adapter
    const liveKey = `live-key-${randomUUID()}`;
    const liveIrn = "6666222233334444555566667777888899990000111122223333444455556666";
    const fakeLiveAdapter: IrnAdapter = {
      name: "NIC",
      generateIrn: async () => ({
        ok: true,
        value: {
          irn: liveIrn,
          ackNo: "9988776655",
          ackDt: "2026-11-13T10:00:00.000Z",
          signedInvoice: "signed-inv",
          signedQrCode: "signed-qr",
        },
      }),
    };

    const liveRes = await executeIrnGeneration(
      {
        businessId: businessIdA,
        invoiceId,
        actorId: businessIdA,
        idempotencyKey: liveKey,
        expectedVersion: null,
        body: { invoiceId },
      },
      null,
      inv,
      party,
      business,
      inv.lines,
      { db: runtimeDb, providerAdapter: fakeLiveAdapter, environment: "LIVE" },
    );

    // LIVE must NOT return the SIMULATION IRN! It must generate a new real LIVE IRN.
    expect(liveRes.ok).toBe(true);
    expect(liveRes.irn).toBe(liveIrn);
    expect(liveRes.irn).not.toBe(simRes.irn);
    expect(liveRes.outcome).toBe("SUCCESS");
  });
});
