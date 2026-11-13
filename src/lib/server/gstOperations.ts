import { randomUUID } from "node:crypto";
import type { Db } from "@finos/database";
import { IrnSimulationAdapter, financialYearOf, type IrnGenerateRequest, type IrnGenerateResponse, type IrnStatusRequest, type IrnStatusResponse, type Result } from "@finos/integrations";
import type { Business, Invoice, Item, Party } from "@/lib/types";
import type { Workspace } from "./workspace";
import { pg } from "./pg";
import { buildIrnRequest, canonicalHash } from "./irnPayload";
import { IrnRepository, type DocumentIdentity, type IrnClaimRow, type IrnEnvironment, type IrnProvider } from "./irnRepository";
export { buildIrnRequest, canonicalHash } from "./irnPayload";
export type { IrnClaimRow } from "./irnRepository";

export interface IrnAdapter {
  name: IrnProvider;
  generateIrn(request: IrnGenerateRequest): Promise<Result<IrnGenerateResponse>>;
  getIrnStatus?(request: IrnStatusRequest): Promise<Result<IrnStatusResponse>>;
  // An adapter may expose this only after its document lookup protocol is verified.
  getIrnByDocDetails?(request: DocumentIdentity): Promise<Result<IrnStatusResponse & { document: DocumentIdentity }>>;
}
export interface IrnGenerateContext {
  businessId: string; invoiceId: string; actorId?: string; idempotencyKey: string;
  expectedVersion: bigint | null; body: Record<string, unknown>;
}
export interface IrnExecutionOptions { providerAdapter?: IrnAdapter; db?: Db; environment?: IrnEnvironment }
export interface IrnGenerateResult {
  ok: boolean; invoiceId: string; replayed: boolean; environment: IrnEnvironment;
  outcome: "SUCCESS" | "FAILED" | "UNKNOWN_OUTCOME" | "ALREADY_EXISTS";
  irn?: string; ackNo?: number; ackDt?: string; correlationId?: string;
  errors?: Array<{ field: string; message: string }>;
  response?: { Status: number; Irn?: string; AckNo?: number; AckDt?: string; Remarks?: string };
}
export class IrnPersistenceError extends Error {
  readonly correlationId = randomUUID();
  constructor() { super("IRN persistence unavailable. No new generation can proceed safely."); }
}
const environmentOf = () => process.env.NODE_ENV === "production" ? "LIVE" as const : "SIMULATION" as const;
function failed(invoiceId: string, environment: IrnEnvironment, field: string, message: string, outcome: "FAILED" | "UNKNOWN_OUTCOME" = "FAILED", replayed = false): IrnGenerateResult {
  return { ok: false, invoiceId, environment, replayed, outcome, errors: [{ field, message }] };
}
function successful(invoiceId: string, environment: IrnEnvironment, value: IrnGenerateResponse, replayed: boolean): IrnGenerateResult {
  return { ok: true, invoiceId, environment, replayed, outcome: replayed ? "ALREADY_EXISTS" : "SUCCESS", irn: value.irn, ackNo: Number(value.ackNo), ackDt: new Date(value.ackDt).toISOString(), response: { Status: 1, Irn: value.irn, AckNo: Number(value.ackNo), AckDt: new Date(value.ackDt).toISOString(), ...(environment === "SIMULATION" ? { Remarks: "SIMULATION ? not a legal e-invoice" } : {}) } };
}
function validResult(value: IrnGenerateResponse): boolean {
  return Boolean(value && /^[a-f0-9]{64}$/i.test(value.irn) && /^\d+$/.test(value.ackNo) && Number.isSafeInteger(Number(value.ackNo)) && Number(value.ackNo) > 0 && Number.isFinite(Date.parse(value.ackDt)));
}
async function replay(repository: IrnRepository, claim: IrnClaimRow): Promise<IrnGenerateResult> {
  if (claim.status === "SUCCESS") {
    const artifact = await repository.artifact(claim.business_id,claim.invoice_id,claim.environment);
    if (!artifact || artifact.irn !== claim.irn) throw new IrnPersistenceError();
    return successful(claim.invoice_id,claim.environment,{ irn: artifact.irn, ackNo: artifact.ack_no, ackDt: new Date(artifact.ack_dt).toISOString() },true);
  }
  if (claim.status === "FAILED") return failed(claim.invoice_id,claim.environment,"irn","Provider confirmed rejection. Correct the document and use a new idempotency key.","FAILED",true);
  return failed(claim.invoice_id,claim.environment,"irn","Generation is pending or unresolved. Reconcile before retrying.","UNKNOWN_OUTCOME",true);
}

/** Durable repository is the sole authority, including same-process replays. */
export async function executeIrnGeneration(context: IrnGenerateContext, workspace: Pick<Workspace,"version">, inv: Invoice, party: Party, business: Business, items: Item[] = [], options: IrnExecutionOptions = {}): Promise<IrnGenerateResult> {
  const repository = new IrnRepository(options.db ?? pg());
  const environment = options.environment ?? environmentOf();
  const config = await repository.db.withBusiness(context.businessId, async (client) => (await client.query<{ provider_name: IrnProvider }>("SELECT provider_name FROM finos.provider_configs WHERE business_id=$1 AND provider_type IN ('IRN','BOTH') AND status='ACTIVE' ORDER BY created_at DESC,id LIMIT 1",[context.businessId])).rows[0]);
  let adapter = options.providerAdapter;
  const provider = adapter?.name ?? config?.provider_name ?? (environment === "SIMULATION" ? "SIMULATION" : "NIC");
  if (environment === "SIMULATION" && provider === "SIMULATION" && process.env.NODE_ENV !== "production" && !adapter) {
    const simulation = new IrnSimulationAdapter();
    adapter = { name: "SIMULATION", generateIrn: (request) => simulation.generate(request) };
  }
  const addresses = await repository.addresses(context.businessId,party.id,business);
  const payload = buildIrnRequest(inv,party,business,items,addresses);
  const document: DocumentIdentity = { supplierGstin: payload.supplierGstin, docType: payload.docType as "INV", docNumber: payload.docNumber, docDate: payload.docDate };
  // GST legal identity is financial year, not invoice UUID, exact date, or provider.
  const documentKey = canonicalHash({ supplierGstin: document.supplierGstin, docType: document.docType, docNumber: document.docNumber.toUpperCase(), financialYear: financialYearOf(document.docDate) });
  const input = { businessId: context.businessId, invoiceId: context.invoiceId, idempotencyKey: context.idempotencyKey, hash: canonicalHash(payload), provider, environment, document, documentKey, sourceVersion: workspace.version, expectedVersion: context.expectedVersion };
  // Check key binding before readiness so a provider switch cannot silently replay it.
  const keyed = await repository.byKey(context.businessId,context.idempotencyKey);
  if (keyed) {
    // claim() verifies the complete binding and returns without checking a stale version.
    const existing = await repository.claim(input);
    return replay(repository,existing.claim);
  }
  const blocked = await repository.latest(context.businessId,context.invoiceId,environment);
  if (!adapter || (environment === "LIVE" && provider === "SIMULATION") || (environment === "SIMULATION" && provider !== "SIMULATION") || (process.env.NODE_ENV === "production" && environment !== "LIVE")) {
    if (blocked) return replay(repository,blocked);
    return failed(inv.id,environment,"provider","Verified live IRN adapter is not configured for this deployment.");
  }
  const { claim, dispatch } = await repository.claim(input);
  if (!dispatch) return replay(repository,claim);
  // No transaction spans provider I/O. A crash leaves the committed PENDING fence.
  let response: Result<IrnGenerateResponse>;
  try { response = await adapter.generateIrn(payload); }
  catch { response = { ok: false, error: { status: "UNKNOWN_OUTCOME", reason: "Provider transport/parse failure" } }; }
  let outcome: "SUCCESS" | "FAILED" | "UNKNOWN_OUTCOME" = "UNKNOWN_OUTCOME";
  let value: IrnGenerateResponse | undefined;
  if (response?.ok === true && validResult(response.value)) { outcome = "SUCCESS"; value = response.value; }
  else if (response?.ok === false && (
    ["VALIDATION_ERROR", "NOT_CONFIGURED"].includes(response.error?.status) ||
    (response.error?.status === "FAILED" && response.error.retryable === false &&
      (!response.error.httpStatus || (response.error.httpStatus >= 400 && response.error.httpStatus < 500 && response.error.httpStatus !== 408)))
  )) outcome = "FAILED";
  try { await repository.finalize(claim,outcome,value); }
  catch {
    // Rollback retains PENDING. Never retry dispatch after an uncertain finalize commit.
    return { ...failed(inv.id,environment,"irn","IRN response could not be committed. Reconciliation is required.","UNKNOWN_OUTCOME"), correlationId: randomUUID() };
  }
  if (outcome === "SUCCESS" && value) return successful(inv.id,environment,value,false);
  return failed(inv.id,environment,"irn",outcome === "FAILED" ? "Provider confirmed rejection. Correct the document and use a new idempotency key." : "Provider outcome is unknown. Reconcile before retrying.",outcome === "FAILED" ? "FAILED" : "UNKNOWN_OUTCOME");
}

export async function checkExistingSuccessfulIrn(businessId: string, invoiceId: string, options: Pick<IrnExecutionOptions,"db" | "environment"> = {}) {
  const row = await new IrnRepository(options.db ?? pg()).artifact(businessId,invoiceId,options.environment ?? environmentOf());
  return row ? { irn: row.irn, ackNo: row.ack_no, ackDt: new Date(row.ack_dt).toISOString() } : null;
}
export async function findClaimByIdempotencyKey(businessId: string, key: string, db: Db = pg()) { return new IrnRepository(db).byKey(businessId,key); }

/** GET stays read only. Authorized POST can finalize only a verified exact match. */
export async function reconcileIrnStatus(businessId: string, invoiceId: string, options: IrnExecutionOptions & { finalize?: boolean } = {}): Promise<{ irn: string; status: string; ackNo?: string; ackDt?: string } | null> {
  const environment = options.environment ?? environmentOf();
  if (process.env.NODE_ENV === "production" && environment !== "LIVE") return null;
  const repository = new IrnRepository(options.db ?? pg());
  const local = await repository.artifact(businessId,invoiceId,environment);
  if (local) return { irn: local.irn, status: "ACTIVE", ackNo: local.ack_no, ackDt: new Date(local.ack_dt).toISOString() };
  const claim = await repository.latest(businessId,invoiceId,environment);
  const adapter = options.providerAdapter;
  if (!claim || !adapter || adapter.name !== claim.provider_name) return null;
  let response: Result<IrnStatusResponse> | undefined;
  try {
    if (claim.irn && adapter.getIrnStatus) {
      response = await adapter.getIrnStatus({ irn: claim.irn });
      if (response.ok && response.value.irn !== claim.irn) return null;
    } else if (claim.document_identity && adapter.getIrnByDocDetails) {
      const found = await adapter.getIrnByDocDetails(claim.document_identity);
      if (!found.ok || canonicalHash(found.value.document) !== canonicalHash(claim.document_identity)) return null;
      response = found;
    }
  } catch { return null; }
  if (!response?.ok) return null;
  const value = response.value;
  if (value.status !== "ACTIVE" || !value.ackNo || !value.ackDt || !validResult({ irn: value.irn, ackNo: value.ackNo, ackDt: value.ackDt })) return null;
  if (options.finalize) await repository.finalize(claim,"SUCCESS",{ irn: value.irn, ackNo: value.ackNo, ackDt: value.ackDt },true);
  return { irn: value.irn, status: value.status, ackNo: value.ackNo, ackDt: value.ackDt };
}
