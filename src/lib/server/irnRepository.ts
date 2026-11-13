import { randomUUID } from "node:crypto";
import type { Db } from "@finos/database";
import { VersionConflictError } from "@finos/database";
import type { PoolClient } from "pg";
import type { IrnGenerateResponse } from "@finos/integrations";
import { InputError, MissingWorkspaceVersionError } from "./commands";
import type { IrnAddresses } from "./irnPayload";

export type IrnEnvironment = "LIVE" | "SIMULATION";
export type IrnProvider = "NIC" | "GSP" | "SIMULATION";
export interface DocumentIdentity { supplierGstin: string; docType: "INV"; docNumber: string; docDate: string }
export interface IrnClaimRow {
  id: string; business_id: string; invoice_id: string; provider_name: IrnProvider; environment: IrnEnvironment;
  idempotency_key: string; request_hash: string; document_key: string; document_identity: DocumentIdentity | null;
  source_version: string | null; status: "PENDING" | "UNKNOWN_OUTCOME" | "FAILED" | "SUCCESS";
  irn: string | null; ack_no: string | null; ack_dt: Date | string | null;
}
export interface ClaimInput {
  businessId: string; invoiceId: string; idempotencyKey: string; hash: string; provider: IrnProvider;
  environment: IrnEnvironment; document: DocumentIdentity; documentKey: string;
  sourceVersion: bigint; expectedVersion: bigint | null;
}
export interface ArtifactRow { irn: string; ack_no: string; ack_dt: Date | string }

export class IrnRepository {
  constructor(readonly db: Db) {}
  async addresses(businessId: string, partyId: string, seller: { address?: string; city?: string; stateCode?: string }): Promise<IrnAddresses> {
    return this.db.withBusiness(businessId, async (client) => {
      const buyer = (await client.query<{ line1: string; line2: string | null; city: string; state_code: string; pincode: string }>("SELECT line1,line2,city,state_code,pincode FROM finos.party_addresses WHERE business_id=$1 AND party_id=$2 ORDER BY line1,line2,city,pincode", [businessId,partyId])).rows;
      if (buyer.length !== 1) throw new InputError("One unambiguous registered buyer address is required for IRN generation");
      return { seller: { address: seller.address ?? "", city: seller.city ?? "", stateCode: seller.stateCode ?? "" }, buyer: { line1: [buyer[0].line1,buyer[0].line2].filter(Boolean).join(", "), city: buyer[0].city ?? "", stateCode: buyer[0].state_code ?? "", pincode: buyer[0].pincode ?? "" } };
    });
  }
  async byKey(businessId: string, key: string): Promise<IrnClaimRow | null> {
    return this.db.withBusiness(businessId, async (client) => (await client.query<IrnClaimRow>("SELECT * FROM finos.gst_irn_claims WHERE business_id=$1 AND idempotency_key=$2", [businessId,key])).rows[0] ?? null);
  }
  async latest(businessId: string, invoiceId: string, environment: IrnEnvironment): Promise<IrnClaimRow | null> {
    return this.db.withBusiness(businessId, async (client) => (await client.query<IrnClaimRow>("SELECT * FROM finos.gst_irn_claims WHERE business_id=$1 AND invoice_id=$2 AND environment=$3 AND status <> 'FAILED' ORDER BY created_at DESC LIMIT 1", [businessId,invoiceId,environment])).rows[0] ?? null);
  }
  async artifact(businessId: string, invoiceId: string, environment: IrnEnvironment): Promise<ArtifactRow | null> {
    return this.db.withBusiness(businessId, async (client) => (await client.query<ArtifactRow>("SELECT irn,ack_no,ack_dt FROM finos.irn_artifacts WHERE business_id=$1 AND invoice_id=$2 AND environment=$3 AND status='ACTIVE' AND (environment='SIMULATION' OR verified_live)", [businessId,invoiceId,environment])).rows[0] ?? null);
  }
  /** The returned dispatch=true is observable only after COMMIT has succeeded. */
  async claim(input: ClaimInput): Promise<{ claim: IrnClaimRow; dispatch: boolean }> {
    return this.db.withBusiness(input.businessId, async (client) => {
      // Idempotency keys are global per business, including environment and provider binding.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`irn-key:${input.businessId}:${input.idempotencyKey}`]);
      const keyed = (await client.query<IrnClaimRow>("SELECT * FROM finos.gst_irn_claims WHERE business_id=$1 AND idempotency_key=$2", [input.businessId,input.idempotencyKey])).rows[0];
      if (keyed) {
        if (keyed.invoice_id !== input.invoiceId || keyed.environment !== input.environment || keyed.provider_name !== input.provider || keyed.request_hash !== input.hash) throw new InputError("IDEMPOTENCY_CONFLICT: Key is bound to a different invoice, payload, environment or provider");
        return { claim: keyed, dispatch: false };
      }
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`irn-doc:${input.businessId}:${input.environment}:${input.documentKey}`]);
      const existing = (await client.query<IrnClaimRow>("SELECT * FROM finos.gst_irn_claims WHERE business_id=$1 AND environment=$2 AND (invoice_id=$3 OR document_key=$4) AND status <> 'FAILED' ORDER BY created_at LIMIT 1", [input.businessId,input.environment,input.invoiceId,input.documentKey])).rows[0];
      if (existing) {
        if (existing.status === "SUCCESS" && existing.request_hash !== input.hash) throw new InputError("IRN_DOCUMENT_CONFLICT: Document already generated from different content");
        return { claim: existing, dispatch: false };
      }
      if (input.expectedVersion === null) throw new MissingWorkspaceVersionError();
      const current = (await client.query<{ version: string }>("SELECT version FROM finos.business_state WHERE business_id=$1 FOR UPDATE", [input.businessId])).rows[0];
      if (!current) throw new InputError("Business state is unavailable");
      if (BigInt(current.version) !== input.expectedVersion || BigInt(current.version) !== input.sourceVersion) throw new VersionConflictError(input.businessId,BigInt(current.version),input.expectedVersion);
      const claim = (await client.query<IrnClaimRow>(`INSERT INTO finos.gst_irn_claims
        (id,business_id,invoice_id,provider_name,environment,idempotency_key,request_hash,status,source_version,document_identity,document_key)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING',$8,$9,$10) RETURNING *`,
        [randomUUID(),input.businessId,input.invoiceId,input.provider,input.environment,input.idempotencyKey,input.hash,input.sourceVersion.toString(),input.document,input.documentKey])).rows[0];
      if (!claim) throw new Error("IRN claim was not persisted");
      return { claim, dispatch: true };
    });
  }
  /** Conditional fencing and all evidence/artifacts are committed together. */
  async finalize(claim: IrnClaimRow, outcome: "SUCCESS" | "FAILED" | "UNKNOWN_OUTCOME", value?: IrnGenerateResponse, reconcile = false): Promise<void> {
    await this.db.withBusiness(claim.business_id, async (client) => {
      const updated = await client.query(`UPDATE finos.gst_irn_claims SET status=$1,irn=$2,ack_no=$3,ack_dt=$4,updated_at=now()
        WHERE business_id=$5 AND id=$6 AND status = ANY($7::text[]) RETURNING id`,
        [outcome,value?.irn ?? null,value?.ackNo ?? null,value?.ackDt ?? null,claim.business_id,claim.id,reconcile ? ["PENDING","UNKNOWN_OUTCOME"] : ["PENDING"]]);
      if (updated.rowCount !== 1) throw new Error("IRN finalization was fenced");
      if (outcome === "SUCCESS" && value) await client.query(`INSERT INTO finos.irn_artifacts
        (business_id,invoice_id,environment,provider_name,claim_id,irn,ack_no,ack_dt,verified_live,signed_invoice,signed_qr)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [claim.business_id,claim.invoice_id,claim.environment,claim.provider_name,claim.id,value.irn,value.ackNo,value.ackDt,claim.environment === "LIVE",value.signedInvoice ?? null,value.signedQrCode ?? null]);
      await this.audit(client,claim,outcome);
    });
  }
  private async audit(client: PoolClient, claim: IrnClaimRow, outcome: string): Promise<void> {
    const reference = { invoiceId: claim.invoice_id, claimId: claim.id, requestHash: claim.request_hash, environment: claim.environment };
    await client.query(`INSERT INTO finos.gst_operations (business_id,operation_type,provider_name,request_id,request_payload,response_payload,status,duration_ms)
      VALUES ($1,'IRN_GENERATE',$2,$3,$4,$5,$6,0)`, [claim.business_id,claim.provider_name,claim.idempotency_key,reference,{ claimId: claim.id },outcome]);
    if (outcome === "SUCCESS") await client.query(`INSERT INTO finos.provider_events (business_id,event_type,entity_id,payload) VALUES ($1,'IRN_GENERATED',$2,$3)`, [claim.business_id,claim.id,reference]);
  }
}
