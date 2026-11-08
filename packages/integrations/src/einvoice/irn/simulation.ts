// IRN Simulation Adapter
// Deterministic IRN generation using local pure GSTIN/FY/hash logic
// In-memory lifecycle state for tests; stable ack; injectable clock

import { createHash } from 'node:crypto';
import type {
  IrnGenerateRequest,
  IrnGenerateResponse,
  IrnCancelRequest,
  IrnCancelResponse,
  IrnStatusRequest,
  IrnStatusResponse,
  Result,
  Irn,
  AckNo,
  Gstin,
  InvoiceId,
  Clock,
} from '../types.js';

/** Internal state for tracking IRN lifecycle in simulation */
interface IrnRecord {
  irn: Irn;
  ackNo: AckNo;
  ackDt: string;
  status: 'ACTIVE' | 'CANCELLED' | 'FAILED' | 'PENDING';
  request: IrnGenerateRequest;
  createdAt: string;
  cancelledAt?: string;
  cancelReason?: string;
  cancelledBy?: string;
}

/** Default clock using system time */
export const systemClock: Clock = {
  now: () => new Date(),
  nowIso: () => new Date().toISOString(),
};

/**
 * Generate deterministic IRN per NIC algorithm (simplified for simulation)
 * IRN = SHA256(GSTIN + FinancialYear + DocType + DocNumber + DocDate)
 * Returns 64 hex characters
 */
export function generateIrn(request: IrnGenerateRequest): Irn {
  const fy = financialYearOf(request.docDate);
  const payload = `${request.supplierGstin}|${fy}|${request.docType}|${request.docNumber}|${request.docDate}`;
  const hash = createHash('sha256').update(payload).digest('hex');
  return hash as Irn;
}

/**
 * Generate deterministic AckNo from IRN
 * 10-digit number derived from IRN hash for stable simulation
 */
export function generateAckNo(irn: Irn): AckNo {
  const hash = createHash('sha256').update(irn).digest('hex');
  const num = parseInt(hash.slice(0, 8), 16);
  // Ensure 10 digits: 1_000_000_000 to 9_999_999_999
  return String(1_000_000_000 + (num % 9_000_000_000)) as AckNo;
}

/**
 * Calculate financial year from date (Indian FY: April 1 - March 31)
 * @param date - ISO date string YYYY-MM-DD
 * @returns Financial year string like "2024-25"
 */
export function financialYearOf(date: string): string {
  const [yearStr, monthStr] = date.split('-');
  const year = parseInt(yearStr ?? '', 10);
  const month = parseInt(monthStr ?? '', 10);
  const fyStart = month >= 4 ? year : year - 1;
  const fyEnd = (fyStart + 1).toString().slice(-2);
  return `${fyStart}-${fyEnd}`;
}

/**
 * IRN Simulation Adapter with in-memory lifecycle state
 * Thread-safe for single-threaded Node.js; use separate instances for isolation
 */
export class IrnSimulationAdapter {
  private readonly store = new Map<string, IrnRecord>();
  private readonly clock: Clock;

  constructor(clock: Clock = systemClock) {
    this.clock = clock;
  }

  /**
   * Generate IRN with deterministic algorithm and lifecycle tracking
   */
  async generate(request: IrnGenerateRequest): Promise<Result<IrnGenerateResponse>> {
    // Validate required fields
    const validationError = this.validateGenerateRequest(request);
    if (validationError) {
      return { ok: false, error: { status: 'VALIDATION_ERROR', ...validationError } };
    }

    const irn = generateIrn(request);
    const ackNo = generateAckNo(irn);
    const ackDt = this.clock.nowIso();

    const record: IrnRecord = {
      irn,
      ackNo,
      ackDt,
      status: 'ACTIVE',
      request,
      createdAt: ackDt,
    };

    this.store.set(irn, record);

    return {
      ok: true,
      value: {
        irn,
        ackNo,
        ackDt,
        signedInvoice: `SIMULATED_SIGNED_${irn}`,
        signedQrCode: `SIMULATED_QR_${irn}`,
      },
    };
  }

  /**
   * Cancel IRN - updates lifecycle state
   */
  async cancel(request: IrnCancelRequest): Promise<Result<IrnCancelResponse>> {
    const record = this.store.get(request.irn);
    if (!record) {
      return {
        ok: false,
        error: { status: 'FAILED', error: `IRN ${request.irn} not found`, retryable: false },
      };
    }

    if (record.status === 'CANCELLED') {
      return {
        ok: false,
        error: { status: 'FAILED', error: `IRN ${request.irn} already cancelled`, retryable: false },
      };
    }

    const cancelledAt = this.clock.nowIso();
    const cancelAckNo = generateAckNo(`${request.irn}-cancel`);
    const cancelAckDt = cancelledAt;

    record.status = 'CANCELLED';
    record.cancelledAt = cancelledAt;
    record.cancelReason = request.reason;
    record.cancelledBy = request.cancelledBy;

    return {
      ok: true,
      value: {
        irn: request.irn,
        cancelledAt,
        ackNo: cancelAckNo,
        ackDt: cancelAckDt,
      },
    };
  }

  /**
   * Check IRN status - reads from lifecycle state
   */
  async status(request: IrnStatusRequest): Promise<Result<IrnStatusResponse>> {
    const record = this.store.get(request.irn);
    if (!record) {
      return {
        ok: false,
        error: { status: 'FAILED', error: `IRN ${request.irn} not found`, retryable: false },
      };
    }

    return {
      ok: true,
      value: {
        irn: request.irn,
        status: record.status,
        ackNo: record.ackNo,
        ackDt: record.ackDt,
        lastUpdated: record.cancelledAt ?? record.createdAt,
      },
    };
  }

  /**
   * Get IRN record for inspection (test helper)
   */
  getRecord(irn: Irn): IrnRecord | undefined {
    return this.store.get(irn);
  }

  /**
   * Get all IRNs for a business (test helper)
   */
  getAllForBusiness(gstin: Gstin): IrnRecord[] {
    return Array.from(this.store.values()).filter(r => r.request.supplierGstin === gstin);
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

  private validateGenerateRequest(request: IrnGenerateRequest):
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
    if (!request.supplierGstin || request.supplierGstin !== request.businessGstin) {
      return { field: 'supplierGstin', message: 'Supplier GSTIN must match business GSTIN' };
    }
    if (!request.supplierName) {
      return { field: 'supplierName', message: 'Supplier name is required' };
    }
    if (!request.supplierAddress) {
      return { field: 'supplierAddress', message: 'Supplier address is required' };
    }
    if (!request.supplierPlace) {
      return { field: 'supplierPlace', message: 'Supplier place is required' };
    }
    if (!request.supplierStateCode || !/^\d{2}$/.test(request.supplierStateCode)) {
      return { field: 'supplierStateCode', message: 'Supplier state code must be 2 digits' };
    }
    if (!request.items || request.items.length === 0) {
      return { field: 'items', message: 'At least one item is required' };
    }
    return undefined;
  }
}
