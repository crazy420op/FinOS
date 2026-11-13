import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prepareIsolatedPostgresTestDatabase } from "../../../packages/database/test/support/postgresRuntime";
import { executeIrnGeneration, reconcileIrnStatus, type IrnAdapter } from "./gstOperations";
import { IrnRepository } from "./irnRepository";
import { irnFixture } from "./irnTestFixture";
import { attachInvoiceIrns } from "./invoiceIrns";

describe("durable IRN orchestration on an isolated PostgreSQL cluster", () => {
  let isolated: Awaited<ReturnType<typeof prepareIsolatedPostgresTestDatabase>>;
  beforeAll(async () => { isolated = await prepareIsolatedPostgresTestDatabase(); }, 120_000);
  afterAll(async () => { await isolated?.cleanup(); }, 30_000);

  async function fixture() {
    const f = irnFixture();
    await isolated.admin.pool.query(`INSERT INTO finos.businesses (id,name,legal_name,gstin,address,city,state_code)
      VALUES ($1,$2,$3,$4,$5,$6,'27')`, [f.businessId,f.profile.name,f.profile.legalName,f.profile.gstin,f.profile.address,f.profile.city]);
    await isolated.admin.pool.query("INSERT INTO finos.business_state (business_id,version) VALUES ($1,1)",[f.businessId]);
    await isolated.admin.pool.query("INSERT INTO finos.parties (business_id,id,name,gstin,kind) VALUES ($1,$2,$3,$4,'CUSTOMER')",[f.businessId,f.partyId,f.party.name,f.party.gstin]);
    await isolated.admin.pool.query(`INSERT INTO finos.party_addresses (business_id,party_id,line1,city,state_code,pincode)
      VALUES ($1,$2,'8 Market Road','Pune','27','411001')`,[f.businessId,f.partyId]);
    await isolated.admin.pool.query(`INSERT INTO finos.invoices (business_id,id,number,status,buyer_party_id,place_of_supply,supply_type,invoice_date,taxable_paise,tax_paise,total_paise)
      VALUES ($1,$2,$3,'POSTED',$4,'27','INTRASTATE',$5,100000,18000,118000)`,[f.businessId,f.invoiceId,f.inv.number,f.partyId,f.inv.date]);
    return f;
  }
  const value = () => ({ irn: randomUUID().replaceAll("-", "").repeat(2), ackNo: "123456789012345", ackDt: "2026-11-13T12:00:00Z" });
  function adapter(): IrnAdapter {
    return { name: "NIC", generateIrn: vi.fn(async () => ({ ok: true as const, value: value() })) };
  }
  function execute(f: ReturnType<typeof irnFixture>, provider = adapter(), key = f.context.idempotencyKey, environment: "LIVE" | "SIMULATION" = "LIVE") {
    return executeIrnGeneration({ ...f.context, idempotencyKey: key },f.workspace,f.inv,f.party,f.business,f.items,{ db: isolated.runtime,environment,providerAdapter: provider });
  }

  it("finalizes production DTO values and replays durably with a stale version", async () => {
    const f = await fixture(), provider = adapter();
    const first = await execute(f,provider);
    expect(first.ok).toBe(true);
    expect(provider.generateIrn).toHaveBeenCalledWith(expect.objectContaining({ totalValue: 1180, items: [expect.objectContaining({ quantity: 2,unitPrice: 500,taxRate: 18 })] }));
    const replay = await execute({ ...f,context: { ...f.context,expectedVersion: BigInt(0) } },provider);
    expect(replay).toMatchObject({ ok: true,replayed: true,irn: first.irn });
    expect(provider.generateIrn).toHaveBeenCalledTimes(1);
    expect(String((await new IrnRepository(isolated.runtime).byKey(f.businessId,f.context.idempotencyKey))?.source_version)).toBe("1");
  });
  it("rejects changed material content under the same key", async () => {
    const f = await fixture(), provider = adapter();
    await execute(f,provider);
    f.items[0] = { ...f.items[0],name: "Changed catalogue description" };
    await expect(execute(f,provider)).rejects.toThrow("IDEMPOTENCY_CONFLICT");
    expect(provider.generateIrn).toHaveBeenCalledTimes(1);
  });
  it("fences concurrent different keys and provider switches before dispatch", async () => {
    const f = await fixture(), provider = adapter();
    const other = { ...provider,name: "GSP" as const };
    const results = await Promise.all([execute(f,provider,randomUUID()),execute(f,other,randomUUID())]);
    expect(results.some(result => result.ok)).toBe(true);
    expect(provider.generateIrn).toHaveBeenCalledTimes(1);
    expect((await isolated.admin.pool.query("SELECT * FROM finos.irn_artifacts WHERE business_id=$1",[f.businessId])).rows).toHaveLength(1);
  });
  it("never dispatches if the claim insert fails", async () => {
    const f = await fixture(), provider = adapter();
    await isolated.admin.pool.query(`CREATE FUNCTION finos.test_reject_claim() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected claim failure'; END $$;
      CREATE TRIGGER test_reject_claim BEFORE INSERT ON finos.gst_irn_claims FOR EACH ROW EXECUTE FUNCTION finos.test_reject_claim()`);
    try { await expect(execute(f,provider)).rejects.toThrow("injected claim failure"); }
    finally { await isolated.admin.pool.query("DROP TRIGGER test_reject_claim ON finos.gst_irn_claims; DROP FUNCTION finos.test_reject_claim()"); }
    expect(provider.generateIrn).not.toHaveBeenCalled();
  });
  it("keeps a crashed PENDING attempt blocked in a new repository context", async () => {
    const f = await fixture(), provider = adapter();
    let entered!: () => void;
    const dispatched = new Promise<void>(resolve => { entered = resolve; });
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    provider.generateIrn = vi.fn(async () => { entered(); await waiting; return { ok: true as const,value: value() }; });
    const first = execute(f,provider);
    await dispatched;
    const second = await execute(f,adapter(),randomUUID());
    expect(second.outcome).toBe("UNKNOWN_OUTCOME");
    expect(await new IrnRepository(isolated.runtime).latest(f.businessId,f.invoiceId,"LIVE")).toMatchObject({ status: "PENDING" });
    finish(); await first;
  });
  it("allows a new attempt after confirmed rejection and retains history", async () => {
    const f = await fixture();
    const rejected: IrnAdapter = { name: "NIC",generateIrn: vi.fn(async () => ({ ok: false as const,error: { status: "FAILED" as const,error: "Rejected",retryable: false,httpStatus: 400 } })) };
    expect((await execute(f,rejected)).outcome).toBe("FAILED");
    expect((await execute(f,adapter(),randomUUID())).ok).toBe(true);
    const rows = (await isolated.admin.pool.query("SELECT status FROM finos.gst_irn_claims WHERE business_id=$1 ORDER BY created_at",[f.businessId])).rows;
    expect(rows.map(row => row.status)).toEqual(["FAILED","SUCCESS"]);
  });
  it("blocks ambiguous transport and server failures instead of retrying", async () => {
    for (const kind of ["throw","server"] as const) {
      const f = await fixture();
      const provider: IrnAdapter = { name: "NIC",generateIrn: vi.fn(async () => {
        if (kind === "throw") throw new Error("socket closed");
        return { ok: false as const,error: { status: "FAILED" as const,error: "Upstream 503",retryable: true,httpStatus: 503 } };
      }) };
      expect((await execute(f,provider)).outcome).toBe("UNKNOWN_OUTCOME");
      expect((await execute(f,provider,randomUUID())).outcome).toBe("UNKNOWN_OUTCOME");
      expect(provider.generateIrn).toHaveBeenCalledTimes(1);
    }
  });
  it("rolls back failed finalization, then reconciles the exact document", async () => {
    const f = await fixture(), provider = adapter(), remote = value();
    provider.generateIrn = vi.fn(async () => ({ ok: true as const,value: remote }));
    await isolated.admin.pool.query(`CREATE FUNCTION finos.test_reject_artifact() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected finalize failure'; END $$;
      CREATE TRIGGER test_reject_artifact BEFORE INSERT ON finos.irn_artifacts FOR EACH ROW EXECUTE FUNCTION finos.test_reject_artifact()`);
    try { expect((await execute(f,provider)).outcome).toBe("UNKNOWN_OUTCOME"); }
    finally { await isolated.admin.pool.query("DROP TRIGGER test_reject_artifact ON finos.irn_artifacts; DROP FUNCTION finos.test_reject_artifact()"); }
    expect((await isolated.admin.pool.query("SELECT * FROM finos.gst_operations WHERE business_id=$1",[f.businessId])).rows).toHaveLength(0);
    expect((await new IrnRepository(isolated.runtime).latest(f.businessId,f.invoiceId,"LIVE"))?.status).toBe("PENDING");
    provider.getIrnByDocDetails = async document => ({ ok: true,value: { ...remote,status: "ACTIVE",lastUpdated: remote.ackDt,document } });
    await reconcileIrnStatus(f.businessId,f.invoiceId,{ db: isolated.runtime,providerAdapter: provider,environment: "LIVE" });
    expect(await new IrnRepository(isolated.runtime).artifact(f.businessId,f.invoiceId,"LIVE")).toBeNull();
    await reconcileIrnStatus(f.businessId,f.invoiceId,{ db: isolated.runtime,providerAdapter: provider,environment: "LIVE",finalize: true });
    expect(await new IrnRepository(isolated.runtime).artifact(f.businessId,f.invoiceId,"LIVE")).toMatchObject({ irn: remote.irn });
  });
  it("separates simulation and live artifacts and attaches only verified live results", async () => {
    const f = await fixture();
    const sim = await execute(f,{ ...adapter(),name: "SIMULATION" },randomUUID(),"SIMULATION");
    await attachInvoiceIrns(f.state,f.businessId,isolated.runtime);
    expect(f.state.invoices[0].irn).toBeUndefined();
    const live = await execute(f,adapter(),randomUUID(),"LIVE");
    expect(live.irn).not.toBe(sim.irn);
    expect((await isolated.admin.pool.query("SELECT * FROM finos.irn_artifacts WHERE business_id=$1",[f.businessId])).rows).toHaveLength(2);
    await attachInvoiceIrns(f.state,f.businessId,isolated.runtime);
    expect(f.state.invoices[0].irn).toBe(live.irn);
  });
  it("enforces tenant isolation and append-only audit grants under the runtime role", async () => {
    const f = await fixture(), other = await fixture();
    await execute(f);
    expect(await isolated.runtime.withBusiness(other.businessId,async client => (await client.query("SELECT * FROM finos.gst_irn_claims WHERE business_id=$1",[f.businessId])).rows)).toHaveLength(0);
    await expect(isolated.runtime.withBusiness(f.businessId,client => client.query("UPDATE finos.gst_operations SET duration_ms=9 WHERE business_id=$1",[f.businessId]))).rejects.toMatchObject({ code: "42501" });
    await expect(isolated.runtime.withBusiness(f.businessId,client => client.query("DELETE FROM finos.gst_irn_claims WHERE business_id=$1",[f.businessId]))).rejects.toMatchObject({ code: "42501" });
  });
});
