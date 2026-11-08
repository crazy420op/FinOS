// GSP Adapter using HTTP Transport
// Provider-neutral implementation for IRN and E-way operations via GSP

import { HttpTransport, HttpTransportConfig } from './http.js';
import type {
  IrnGenerateRequest,
  IrnGenerateResponse,
  IrnCancelRequest,
  IrnCancelResponse,
  IrnStatusRequest,
  IrnStatusResponse,
  EwayGenerateRequest,
  EwayGenerateResponse,
  EwayUpdateVehicleRequest,
  EwayUpdateVehicleResponse,
  EwayExtendRequest,
  EwayExtendResponse,
  EwayCancelRequest,
  EwayCancelResponse,
  EwayStatusRequest,
  EwayStatusResponse,
  Result,
  HttpRequestOptions,
  HttpResponse,
} from '../types.js';

export interface GspAdapterConfig {
  /** GSP hostname (exact match required, e.g., 'einvoice1.gst.gov.in') */
  host: string;
  /** API version */
  apiVersion: string;
  /** Client ID for GSP */
  clientId: string;
  /** Optional timeout override */
  timeoutMs?: number;
  /** Optional token provider for authentication */
  tokenProvider?: HttpTransportConfig['tokenProvider'];
  /** Optional custom fetch for testing */
  fetchImpl?: (...args: any[]) => any;
}

/** Build full URL with https protocol */
function buildUrl(host: string, path: string): string {
  return `https://${host}${path}`;
}

/** Unwrap HttpResponse body from transport result */
function unwrapResponse<T>(result: Result<HttpResponse<T>>): Result<T> {
  if (result.ok) {
    return { ok: true, value: result.value.body };
  }
  return result;
}

const RESPONSE_KEYS: Record<string, string> = {
  Irn: 'irn', AckNo: 'ackNo', AckDt: 'ackDt', SignedInvoice: 'signedInvoice',
  SignedQrCode: 'signedQrCode', EwbNo: 'ewbNo', EwbDt: 'ewbDt',
  EwbValidTill: 'ewbValidTill', CancelledAt: 'cancelledAt', Status: 'status',
  LastUpdated: 'lastUpdated', ValidTill: 'validTill', VehicleNo: 'vehicleNumber',
  TransporterId: 'transporterId', UpdatedAt: 'updatedAt', ExtendedAt: 'extendedAt',
  NewValidTill: 'newValidTill',
};

function normalizeResponse<T>(result: Result<HttpResponse<unknown>>): Result<T> {
  if (!result.ok) return result;
  const body = result.value.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: { status: 'FAILED', error: 'Provider returned an invalid response body', retryable: false } };
  }
  const normalized = Object.fromEntries(
    Object.entries(body).map(([key, value]) => [RESPONSE_KEYS[key] ?? key, value]),
  );
  return { ok: true, value: normalized as T };
}

/**
 * GSP Adapter for IRN and E-way operations
 * Uses injectable HTTP transport with exact-host allowlist
 */
export class GspAdapter {
  private readonly transport: HttpTransport;
  private readonly config: GspAdapterConfig;

  constructor(config: GspAdapterConfig) {
    this.config = config;
    this.transport = new HttpTransport({
      allowedHosts: [config.host],
      defaultTimeoutMs: config.timeoutMs ?? 30000,
      tokenProvider: config.tokenProvider,
      fetchImpl: config.fetchImpl,
    });
  }

  // ----- IRN Operations -----

  /**
   * Generate IRN via GSP
   * Mutating call - timeout results in UNKNOWN_OUTCOME
   */
  async generateIrn(request: IrnGenerateRequest): Promise<Result<IrnGenerateResponse>> {
    const payload = this.buildIrnGeneratePayload(request);
    
    const result = await this.transport.post<unknown>(
      buildUrl(this.config.host, '/irp/v1/generate'),
      payload,
      {
        'X-GSP-API-Version': this.config.apiVersion,
        'X-GSP-Client-ID': this.config.clientId,
      }
    );

    return normalizeResponse<IrnGenerateResponse>(result);
  }

  /**
   * Cancel IRN via GSP
   * Mutating call - timeout results in UNKNOWN_OUTCOME
   */
  async cancelIrn(request: IrnCancelRequest): Promise<Result<IrnCancelResponse>> {
    const payload = {
      Irn: request.irn,
      Reason: request.reason,
      CancelBy: request.cancelledBy,
    };

    const result = await this.transport.post<unknown>(
      buildUrl(this.config.host, '/irp/v1/cancel'),
      payload,
      {
        'X-GSP-API-Version': this.config.apiVersion,
        'X-GSP-Client-ID': this.config.clientId,
      }
    );

    return normalizeResponse<IrnCancelResponse>(result);
  }

  /**
   * Check IRN status via GSP
   * Read-only call - timeout results in FAILED
   */
  async getIrnStatus(request: IrnStatusRequest): Promise<Result<IrnStatusResponse>> {
    const payload = { Irn: request.irn };

    const result = await this.transport.post<unknown>(
      buildUrl(this.config.host, '/irp/v1/status'),
      payload,
      {
        'X-GSP-API-Version': this.config.apiVersion,
        'X-GSP-Client-ID': this.config.clientId,
      },
      undefined,
      false,
    );

    // Override timeout behavior for read-only
    return normalizeResponse<IrnStatusResponse>(result);
  }

  // ----- E-way Operations -----

  /**
   * Generate E-way bill via GSP
   * Mutating call - timeout results in UNKNOWN_OUTCOME
   */
  async generateEway(request: EwayGenerateRequest): Promise<Result<EwayGenerateResponse>> {
    const payload = this.buildEwayGeneratePayload(request);

    const result = await this.transport.post<unknown>(
      buildUrl(this.config.host, '/ewb/v1/generate'),
      payload,
      {
        'X-GSP-API-Version': this.config.apiVersion,
        'X-GSP-Client-ID': this.config.clientId,
      }
    );

    return normalizeResponse<EwayGenerateResponse>(result);
  }

  /**
   * Update vehicle on E-way bill via GSP
   * Mutating call - timeout results in UNKNOWN_OUTCOME
   */
  async updateEwayVehicle(request: EwayUpdateVehicleRequest): Promise<Result<EwayUpdateVehicleResponse>> {
    const payload = {
      EwbNo: request.ewbNo,
      VehicleNo: request.vehicleNumber,
      TransporterId: request.transporterId,
      TransporterName: request.transporterName,
      DocNo: request.docNumber,
      DocDate: request.docDate,
    };

    const result = await this.transport.post<unknown>(
      buildUrl(this.config.host, '/ewb/v1/update/vehicle'),
      payload,
      {
        'X-GSP-API-Version': this.config.apiVersion,
        'X-GSP-Client-ID': this.config.clientId,
      }
    );

    return normalizeResponse<EwayUpdateVehicleResponse>(result);
  }

  /**
   * Extend E-way bill validity via GSP
   * Mutating call - timeout results in UNKNOWN_OUTCOME
   */
  async extendEway(request: EwayExtendRequest): Promise<Result<EwayExtendResponse>> {
    const payload = {
      EwbNo: request.ewbNo,
      VehicleNo: request.vehicleNumber,
      TransporterId: request.transporterId,
      TransporterName: request.transporterName,
      FromPlace: request.fromPlace,
      FromStateCode: request.fromStateCode,
      ReasonCode: request.reasonCode,
      ReasonRemarks: request.reasonRemarks,
    };

    const result = await this.transport.post<unknown>(
      buildUrl(this.config.host, '/ewb/v1/extend'),
      payload,
      {
        'X-GSP-API-Version': this.config.apiVersion,
        'X-GSP-Client-ID': this.config.clientId,
      }
    );

    return normalizeResponse<EwayExtendResponse>(result);
  }

  /**
   * Cancel E-way bill via GSP
   * Mutating call - timeout results in UNKNOWN_OUTCOME
   */
  async cancelEway(request: EwayCancelRequest): Promise<Result<EwayCancelResponse>> {
    const payload = {
      EwbNo: request.ewbNo,
      Reason: request.reason,
      CancelBy: request.cancelledBy,
    };

    const result = await this.transport.post<unknown>(
      buildUrl(this.config.host, '/ewb/v1/cancel'),
      payload,
      {
        'X-GSP-API-Version': this.config.apiVersion,
        'X-GSP-Client-ID': this.config.clientId,
      }
    );

    return normalizeResponse<EwayCancelResponse>(result);
  }

  /**
   * Check E-way bill status via GSP
   * Read-only call - timeout results in FAILED
   */
  async getEwayStatus(request: EwayStatusRequest): Promise<Result<EwayStatusResponse>> {
    const payload = { EwbNo: request.ewbNo };

    const result = await this.transport.post<unknown>(
      buildUrl(this.config.host, '/ewb/v1/status'),
      payload,
      {
        'X-GSP-API-Version': this.config.apiVersion,
        'X-GSP-Client-ID': this.config.clientId,
      },
      undefined,
      false,
    );

    // Override timeout behavior for read-only
    return normalizeResponse<EwayStatusResponse>(result);
  }

  // ----- Raw HTTP Access (for debugging/inspection) -----

  /**
   * Execute raw HTTP request for unknown outcome inspection
   * Returns raw response without interpretation
   */
  async rawRequest<T = unknown>(options: HttpRequestOptions): Promise<Result<HttpResponse<T>>> {
    // This is a placeholder - actual implementation would expose the transport's request method
    // For now, we don't expose raw transport to maintain abstraction
    return this.transport.request<T>(options);
  }

  // ----- Payload Builders -----

  private buildIrnGeneratePayload(request: IrnGenerateRequest): Record<string, unknown> {
    return {
      IrnGen: {
        SupplierGstin: request.supplierGstin,
        SupplierName: request.supplierName,
        SupplierAddress: request.supplierAddress,
        SupplierPlace: request.supplierPlace,
        SupplierStateCode: request.supplierStateCode,
        RecipientGstin: request.recipientGstin,
        RecipientName: request.recipientName,
        RecipientAddress: request.recipientAddress,
        RecipientPlace: request.recipientPlace,
        RecipientStateCode: request.recipientStateCode,
        DocType: request.docType,
        DocNumber: request.docNumber,
        DocDate: request.docDate,
        TotalValue: request.totalValue,
        TaxableValue: request.taxableValue,
        Igst: request.igst ?? 0,
        Cgst: request.cgst ?? 0,
        Sgst: request.sgst ?? 0,
        Cess: request.cess ?? 0,
        Items: request.items.map((item) => ({
          SlNo: item.serialNumber,
          PrdDesc: item.productName,
          HsnCode: item.hsnCode,
          Qty: item.quantity,
          Unit: item.unit,
          UnitPrice: item.unitPrice,
          TaxableAmt: item.taxableAmount,
          TaxRate: item.taxRate,
          IgstAmt: item.igstAmount ?? 0,
          CgstAmt: item.cgstAmount ?? 0,
          SgstAmt: item.sgstAmount ?? 0,
          CessAmt: item.cessAmount ?? 0,
        })),
      },
    };
  }

  private buildEwayGeneratePayload(request: EwayGenerateRequest): Record<string, unknown> {
    return {
      EwbGen: {
        FromGstin: request.fromGstin,
        FromName: request.fromName,
        FromAddress: request.fromAddress,
        FromPlace: request.fromPlace,
        FromStateCode: request.fromStateCode,
        FromPincode: request.fromPincode,
        ToGstin: request.toGstin,
        ToName: request.toName,
        ToAddress: request.toAddress,
        ToPlace: request.toPlace,
        ToStateCode: request.toStateCode,
        ToPincode: request.toPincode,
        VehicleNo: request.vehicleNumber,
        TransporterId: request.transporterId,
        TransporterName: request.transporterName,
        TransporterDocNo: request.transporterDocNumber,
        TransporterDocDate: request.transporterDocDate,
        Distance: request.distance,
        TotalValue: request.totalValue,
        Items: request.items.map((item) => ({
          SlNo: item.serialNumber,
          PrdDesc: item.productName,
          HsnCode: item.hsnCode,
          Qty: item.quantity,
          Unit: item.unit,
          UnitPrice: item.unitPrice,
          TaxableAmt: item.taxableAmount,
          TaxRate: item.taxRate,
        })),
      },
    };
  }
}
