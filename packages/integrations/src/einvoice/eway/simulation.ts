// E-way Simulation Adapter
// Deterministic E-way bill generation with full lifecycle
// Update/Extend/Cancel/Status with injectable clock

import { createHash } from 'node:crypto';
import type {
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
  EwbNo,
  Gstin,
  InvoiceId,
  Clock,
} from '../types.js';

/** Internal state for tracking E-way bill lifecycle */
interface EwayRecord {
  ewbNo: EwbNo;
  ewbDt: string;
  validTill: string;
  irn?: string;
  request: EwayGenerateRequest;
  status: 'ACTIVE' | 'CANCELLED' | 'EXPIRED' | 'FAILED' | 'EXTENDED';
  vehicleNumber: string;
  transporterId?: string;
  transporterName?: string;
  createdAt: string;
  updatedAt: string;
  cancelledAt?: string;
  cancelReason?: string;
  cancelledBy?: string;
  extendedAt?: string;
  extendReason?: string;
}

/** Default system clock */
export const systemClock: Clock = {
  now: () => new Date(),
  nowIso: () => new Date().toISOString(),
};

/**
 * Generate deterministic EWB number from invoice and document details
 * EWB = EWB + first 8 chars of SHA256(invoiceNumber + docNumber + docDate + GSTIN)
 */
export function generateEwbNo(request: EwayGenerateRequest): EwbNo {
  const payload = `${request.invoiceId}|${request.docNumber}|${request.docDate}|${request.fromGstin}`;
  const hash = createHash('sha256').update(payload).digest('hex');
  return `EWB${hash.slice(0, 8).toUpperCase()}` as EwbNo;
}

/**
 * Calculate E-way bill validity (1 day per 100km or part thereof, minimum 1 day)
 * For simulation, use longer validity (15 days) to allow testing
 */
export function calculateValidTill(generatedAt: string, distance: number): string {
  const date = new Date(generatedAt);
  // Per GST rules: 1 day per 100km or part thereof, minimum 1 day
  // For simulation, use 15 days as standard for testing convenience
  const days = 15;
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

/**
 * E-way Simulation Adapter with full lifecycle state
 */
export class EwaySimulationAdapter {
  private readonly store = new Map<string, EwayRecord>();
  private readonly clock: Clock;

  constructor(clock: Clock = systemClock) {
    this.clock = clock;
  }

  /**
   * Generate E-way bill with deterministic EWB number
   */
  async generate(request: EwayGenerateRequest): Promise<Result<EwayGenerateResponse>> {
    const validationError = this.validateGenerateRequest(request);
    if (validationError) {
      return { ok: false, error: { status: 'VALIDATION_ERROR', ...validationError } };
    }

    const ewbNo = generateEwbNo(request);
    const ewbDt = this.clock.nowIso();
    const validTill = calculateValidTill(ewbDt, request.distance);

    const record: EwayRecord = {
      ewbNo,
      ewbDt,
      validTill,
      irn: request.irn,
      request,
      status: 'ACTIVE',
      vehicleNumber: request.vehicleNumber,
      transporterId: request.transporterId,
      transporterName: request.transporterName,
      createdAt: ewbDt,
      updatedAt: ewbDt,
    };

    this.store.set(ewbNo, record);

    return {
      ok: true,
      value: {
        ewbNo,
        ewbDt,
        validTill,
        irn: request.irn,
      },
    };
  }

  /**
   * Update vehicle details on existing E-way bill
   */
  async updateVehicle(request: EwayUpdateVehicleRequest): Promise<Result<EwayUpdateVehicleResponse>> {
    const record = this.store.get(request.ewbNo);
    if (!record) {
      return {
        ok: false,
        error: { status: 'FAILED', error: `EWB ${request.ewbNo} not found`, retryable: false },
      };
    }

    if (record.status !== 'ACTIVE') {
      return {
        ok: false,
        error: { status: 'FAILED', error: `EWB ${request.ewbNo} is not active (status: ${record.status})`, retryable: false },
      };
    }

    // Check if expired using injected clock
    const now = this.clock.now();
    if (now > new Date(record.validTill)) {
      record.status = 'EXPIRED';
      return {
        ok: false,
        error: { status: 'FAILED', error: `EWB ${request.ewbNo} has expired`, retryable: false },
      };
    }

    const updatedAt = this.clock.nowIso();
    record.vehicleNumber = request.vehicleNumber;
    if (request.transporterId) record.transporterId = request.transporterId;
    if (request.transporterName) record.transporterName = request.transporterName;
    record.updatedAt = updatedAt;

    return {
      ok: true,
      value: {
        ewbNo: request.ewbNo,
        updatedAt,
      },
    };
  }

  /**
   * Extend E-way bill validity
   */
  async extend(request: EwayExtendRequest): Promise<Result<EwayExtendResponse>> {
    const record = this.store.get(request.ewbNo);
    if (!record) {
      return {
        ok: false,
        error: { status: 'FAILED', error: `EWB ${request.ewbNo} not found`, retryable: false },
      };
    }

    if (record.status !== 'ACTIVE' && record.status !== 'EXTENDED') {
      return {
        ok: false,
        error: { status: 'FAILED', error: `EWB ${request.ewbNo} cannot be extended (status: ${record.status})`, retryable: false },
      };
    }

    // Can only extend within 8 hours of expiry using injected clock
    const now = this.clock.now();
    const validTill = new Date(record.validTill);
    const hoursUntilExpiry = (validTill.getTime() - now.getTime()) / (1000 * 60 * 60);
    
    if (hoursUntilExpiry > 8) {
      return {
        ok: false,
        error: { status: 'FAILED', error: 'E-way bill can only be extended within 8 hours of expiry', retryable: false },
      };
    }

    const extendedAt = this.clock.nowIso();
    // Extension adds validity based on remaining distance (simplified: add 15 days)
    const newValidTill = calculateValidTill(extendedAt, record.request.distance);

    record.status = 'EXTENDED';
    record.vehicleNumber = request.vehicleNumber;
    if (request.transporterId) record.transporterId = request.transporterId;
    if (request.transporterName) record.transporterName = request.transporterName;
    record.extendedAt = extendedAt;
    record.extendReason = request.reasonCode;
    record.validTill = newValidTill;
    record.updatedAt = extendedAt;

    return {
      ok: true,
      value: {
        ewbNo: request.ewbNo,
        extendedAt,
        newValidTill,
      },
    };
  }

  /**
   * Cancel E-way bill
   */
  async cancel(request: EwayCancelRequest): Promise<Result<EwayCancelResponse>> {
    const record = this.store.get(request.ewbNo);
    if (!record) {
      return {
        ok: false,
        error: { status: 'FAILED', error: `EWB ${request.ewbNo} not found`, retryable: false },
      };
    }

    if (record.status === 'CANCELLED') {
      return {
        ok: false,
        error: { status: 'FAILED', error: `EWB ${request.ewbNo} already cancelled`, retryable: false },
      };
    }

    const cancelledAt = this.clock.nowIso();
    record.status = 'CANCELLED';
    record.cancelledAt = cancelledAt;
    record.cancelReason = request.reason;
    record.cancelledBy = request.cancelledBy;
    record.updatedAt = cancelledAt;

    return {
      ok: true,
      value: {
        ewbNo: request.ewbNo,
        cancelledAt,
      },
    };
  }

  /**
   * Check E-way bill status
   */
  async status(request: EwayStatusRequest): Promise<Result<EwayStatusResponse>> {
    const record = this.store.get(request.ewbNo);
    if (!record) {
      return {
        ok: false,
        error: { status: 'FAILED', error: `EWB ${request.ewbNo} not found`, retryable: false },
      };
    }

    // Auto-expire if past validity using injected clock
    let status = record.status;
    if ((status === 'ACTIVE' || status === 'EXTENDED') && this.clock.now() > new Date(record.validTill)) {
      status = 'EXPIRED';
      record.status = 'EXPIRED';
    }

    return {
      ok: true,
      value: {
        ewbNo: request.ewbNo,
        status,
        validTill: record.validTill,
        lastUpdated: record.updatedAt,
        vehicleNumber: record.vehicleNumber,
        transporterId: record.transporterId,
      },
    };
  }

  /**
   * Get E-way record for inspection (test helper)
   */
  getRecord(ewbNo: EwbNo): EwayRecord | undefined {
    return this.store.get(ewbNo);
  }

  /**
   * Get all EWBs for a business (test helper)
   */
  getAllForBusiness(gstin: Gstin): EwayRecord[] {
    return Array.from(this.store.values()).filter(r => r.request.fromGstin === gstin);
  }

  /**
   * Clear all state (test helper)
   */
  clear(): void {
    this.store.clear();
  }

  /**
   * Check if running in simulation mode
   */
  getSimulationFlag(): boolean {
    return true;
  }

  private validateGenerateRequest(request: EwayGenerateRequest):
    | { field: string; message: string }
    | undefined {
    if (!request.businessGstin || !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[A-Z0-9]{1}Z[A-Z0-9]{1}$/.test(request.businessGstin)) {
      return { field: 'businessGstin', message: 'Invalid GSTIN format' };
    }
    if (!request.invoiceId) {
      return { field: 'invoiceId', message: 'Invoice ID is required' };
    }
    if (!request.docType || !['INV', 'CRN', 'DBN'].includes(request.docType)) {
      return { field: 'docType', message: 'DocType must be INV, CRN, or DBN' };
    }
    if (!request.docNumber) {
      return { field: 'docNumber', message: 'Document number is required' };
    }
    if (!request.docDate || !/^\d{4}-\d{2}-\d{2}$/.test(request.docDate)) {
      return { field: 'docDate', message: 'Document date must be YYYY-MM-DD' };
    }
    if (!request.fromGstin || request.fromGstin !== request.businessGstin) {
      return { field: 'fromGstin', message: 'From GSTIN must match business GSTIN' };
    }
    if (!request.fromName) {
      return { field: 'fromName', message: 'From name is required' };
    }
    if (!request.fromAddress) {
      return { field: 'fromAddress', message: 'From address is required' };
    }
    if (!request.fromPlace) {
      return { field: 'fromPlace', message: 'From place is required' };
    }
    if (!request.fromStateCode || !/^\d{2}$/.test(request.fromStateCode)) {
      return { field: 'fromStateCode', message: 'From state code must be 2 digits' };
    }
    if (!request.fromPincode || !/^\d{6}$/.test(request.fromPincode)) {
      return { field: 'fromPincode', message: 'From pincode must be 6 digits' };
    }
    if (!request.vehicleNumber) {
      return { field: 'vehicleNumber', message: 'Vehicle number is required' };
    }
    if (request.distance <= 0) {
      return { field: 'distance', message: 'Distance must be positive' };
    }
    if (!request.items || request.items.length === 0) {
      return { field: 'items', message: 'At least one item is required' };
    }
    return undefined;
  }
}