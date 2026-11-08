// EINVOICE/IRN/e-way type definitions and response contracts
// Provider-neutral DTOs only; no app/domain imports

// ----- Common Provider Types -----

/** Clock interface for testability */
export interface Clock {
  now(): Date;
  nowIso(): string;
}

/** HTTP request options */
export interface HttpRequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  treatTimeoutAsUnknownOutcome?: boolean;
}

/** HTTP response */
export interface HttpResponse<T = unknown> {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: T;
  requestId: string;
}

/** Unique identifier for a business/tenant */
export type BusinessId = string;

/** Unique identifier for an invoice */
export type InvoiceId = string;

/** GSTIN (Goods and Services Tax Identification Number) */
export type Gstin = string;

/** IRN (Invoice Reference Number) - 64 hex chars */
export type Irn = string;

/** AckNo - 10 digit acknowledgment number */
export type AckNo = string;

/** E-way Bill Number */
export type EwbNo = string;

/** Provider operation types */
export type IrnOperationType = 'GENERATE' | 'CANCEL' | 'STATUS';
export type EwayOperationType = 'GENERATE' | 'UPDATE_VEHICLE' | 'EXTEND' | 'CANCEL' | 'STATUS';

/** Provider operation status/outcome - discriminated union */
export interface ProviderErrorDetails {
  error?: string;
  message?: string;
  reason?: string;
  field?: string;
  retryable?: boolean;
  httpStatus?: number;
  requestId?: string;
  redactedBody?: string;
}

export type ProviderOperationError = ProviderErrorDetails & (
  | { status: 'FAILED'; error: string; retryable: boolean }
  | { status: 'UNKNOWN_OUTCOME'; reason: string }
  | { status: 'NOT_CONFIGURED'; reason: string }
  | { status: 'VALIDATION_ERROR'; field: string; message: string }
);

export type ProviderOperationStatus =
  | { status: 'SUCCESS'; data: unknown }
  | ProviderOperationError;

/** Result type for provider operations */
export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: ProviderOperationError };

/** Create a successful result */
export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

/** Create a failed result */
export function err<T>(error: ProviderOperationError): Result<T> {
  return { ok: false, error };
}

/** Check if result is successful */
export function isOk<T>(result: Result<T>): result is { ok: true; value: T } {
  return result.ok === true;
}

/** Check if result is an error */
export function isErr<T>(result: Result<T>): result is { ok: false; error: ProviderOperationError } {
  return result.ok === false;
}

// ----- IRN Request/Response DTOs -----

export interface IrnGenerateRequest {
  businessGstin: Gstin;
  invoiceId: InvoiceId;
  docType: 'INV' | 'CRN' | 'DBN';
  docNumber: string;
  docDate: string; // ISO date YYYY-MM-DD
  supplierGstin: Gstin;
  supplierName: string;
  supplierAddress: string;
  supplierPlace: string;
  supplierStateCode: string;
  recipientGstin?: Gstin;
  recipientName?: string;
  recipientAddress?: string;
  recipientPlace?: string;
  recipientStateCode?: string;
  totalValue: number;
  taxableValue: number;
  igst?: number;
  cgst?: number;
  sgst?: number;
  cess?: number;
  items: IrnItem[];
}

export interface IrnItem {
  serialNumber: number;
  productName: string;
  description?: string;
  hsnCode: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  taxableAmount: number;
  taxRate: number;
  igstAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  cessAmount?: number;
}

export interface IrnGenerateResponse {
  irn: Irn;
  ackNo: AckNo;
  ackDt: string; // ISO timestamp
  signedInvoice?: string;
  signedQrCode?: string;
  ewbNo?: EwbNo;
  ewbDt?: string;
  ewbValidTill?: string;
}

export interface IrnCancelRequest {
  irn: Irn;
  reason: string;
  cancelledBy: string;
}

export interface IrnCancelResponse {
  irn: Irn;
  cancelledAt: string;
  ackNo?: AckNo;
  ackDt?: string;
}

export interface IrnStatusRequest {
  irn: Irn;
}

export interface IrnStatusResponse {
  irn: Irn;
  status: 'ACTIVE' | 'CANCELLED' | 'FAILED' | 'PENDING';
  ackNo?: AckNo;
  ackDt?: string;
  lastUpdated: string;
}

// ----- E-way Request/Response DTOs -----

export interface EwayGenerateRequest {
  businessGstin: Gstin;
  invoiceId: InvoiceId;
  irn?: Irn;
  docType: 'INV' | 'CRN' | 'DBN';
  docNumber: string;
  docDate: string;
  fromGstin: Gstin;
  fromName: string;
  fromAddress: string;
  fromPlace: string;
  fromStateCode: string;
  fromPincode: string;
  toGstin?: Gstin;
  toName?: string;
  toAddress?: string;
  toPlace?: string;
  toStateCode?: string;
  toPincode?: string;
  vehicleNumber: string;
  transporterId?: string;
  transporterName?: string;
  transporterDocNumber?: string;
  transporterDocDate?: string;
  distance: number;
  totalValue: number;
  items: EwayItem[];
}

export interface EwayItem {
  serialNumber: number;
  productName: string;
  description?: string;
  hsnCode: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  taxableAmount: number;
  taxRate: number;
}

export interface EwayGenerateResponse {
  ewbNo: EwbNo;
  ewbDt: string;
  validTill: string;
  irn?: Irn;
}

export interface EwayUpdateVehicleRequest {
  ewbNo: EwbNo;
  vehicleNumber: string;
  transporterId?: string;
  transporterName?: string;
  docNumber?: string;
  docDate?: string;
}

export interface EwayUpdateVehicleResponse {
  ewbNo: EwbNo;
  updatedAt: string;
}

export interface EwayExtendRequest {
  ewbNo: EwbNo;
  vehicleNumber: string;
  transporterId?: string;
  transporterName?: string;
  fromPlace: string;
  fromStateCode: string;
  reasonCode: '1' | '2' | '3' | '4'; // 1: Breakdown, 2: Transshipment, 3: Vehicle Change, 4: Others
  reasonRemarks?: string;
}

export interface EwayExtendResponse {
  ewbNo: EwbNo;
  extendedAt: string;
  newValidTill: string;
}

export interface EwayCancelRequest {
  ewbNo: EwbNo;
  reason: string;
  cancelledBy: string;
}

export interface EwayCancelResponse {
  ewbNo: EwbNo;
  cancelledAt: string;
}

export interface EwayStatusRequest {
  ewbNo: EwbNo;
}

export interface EwayStatusResponse {
  ewbNo: EwbNo;
  status: 'ACTIVE' | 'CANCELLED' | 'EXPIRED' | 'FAILED' | 'EXTENDED';
  validTill?: string;
  lastUpdated: string;
  vehicleNumber?: string;
  transporterId?: string;
}

// ----- Provider Configuration -----

export type ProviderType = 'IRN' | 'E_WAY' | 'BOTH';
export type ProviderName = 'NIC' | 'GSP' | 'SIMULATION';

export interface ProviderConfig {
  businessId: BusinessId;
  providerType: ProviderType;
  providerName: ProviderName;
  host?: string; // Required for GSP
  apiVersion?: string; // Required for GSP
  clientId?: string; // Required for GSP
  status: 'ACTIVE' | 'INACTIVE' | 'NOT_CONFIGURED';
  createdAt: string;
  updatedAt: string;
}

// ----- Credential Storage (encrypted) -----

export interface ProviderCredential {
  id: string;
  businessId: BusinessId;
  providerName: ProviderName;
  encryptedSecret: string; // Base64 sealed data
  keyVersion: string;
  aad: string;
  createdAt: string;
  updatedAt: string;
}

// ----- Provider Operations Log -----

export interface ProviderOperation {
  id: string;
  businessId: BusinessId;
  operationType: IrnOperationType | EwayOperationType;
  providerName: ProviderName;
  requestId: string;
  requestPayload: string; // JSON
  responsePayload?: string; // JSON
  status: 'SUCCESS' | 'FAILED' | 'UNKNOWN_OUTCOME';
  errorMessage?: string;
  httpStatus?: number;
  durationMs: number;
  createdAt: string;
}

// ----- Provider Events -----

export interface ProviderEvent {
  id: string;
  businessId: BusinessId;
  eventType: 'IRN_GENERATED' | 'IRN_CANCELLED' | 'EWB_GENERATED' | 'EWB_UPDATED' | 'EWB_EXTENDED' | 'EWB_CANCELLED' | 'CREDENTIAL_ROTATED' | 'CONFIG_CHANGED';
  entityId: string; // IRN, EWB number, or config ID
  payload: string; // JSON
  createdAt: string;
}
