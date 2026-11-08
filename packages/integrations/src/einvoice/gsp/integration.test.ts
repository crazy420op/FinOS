// GSP Adapter Tests with stub fetch
// Vitest imports, no network calls

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GspAdapter } from './gsp-adapter.js';
import type { IrnGenerateRequest, EwayGenerateRequest } from '../types.js';

// Helper to create a mock Response object
function createMockResponse(data: any, options: { status?: number; statusText?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers(options.headers || { 'content-type': 'application/json' });
  const response = new Response(JSON.stringify(data), {
    status: options.status || 200,
    statusText: options.statusText || 'OK',
    headers,
  });
  return response;
}

// Helper to create a mock fetch that returns a specific response
function createMockFetch(data: any, options: { status?: number; statusText?: string; headers?: Record<string, string> } = {}) {
  const response = createMockResponse(data, options);
  return vi.fn(() => Promise.resolve(response));
}

// Helper to create a mock fetch that times out (hangs until aborted)
function createTimeoutFetch() {
  return vi.fn(() => new Promise((_resolve, reject) => {
    // Never resolve - simulates a hanging server
    // The transport's abort controller will abort it
  }));
}

describe('GspAdapter', () => {
  let adapter: GspAdapter;
  
  const mockConfig = {
    host: 'einvoice1.gst.gov.in',
    apiVersion: 'v1',
    clientId: 'test-client',
    timeoutMs: 5000,
  };

  const mockIrnRequest: IrnGenerateRequest = {
    businessGstin: '27AAPFU0939F1ZV' as any,
    invoiceId: 'inv-123' as any,
    docType: 'INV',
    docNumber: 'INV-001',
    docDate: '2024-04-15',
    supplierGstin: '27AAPFU0939F1ZV' as any,
    supplierName: 'Test Supplier',
    supplierAddress: '123 Test Street',
    supplierPlace: 'Mumbai',
    supplierStateCode: '27',
    totalValue: 11800,
    taxableValue: 10000,
    igst: 1800,
    items: [
      {
        serialNumber: 1,
        productName: 'Test Product',
        hsnCode: '998314',
        quantity: 1,
        unit: 'NOS',
        unitPrice: 10000,
        taxableAmount: 10000,
        taxRate: 18,
      },
    ],
  };

  const mockEwayRequest: EwayGenerateRequest = {
    businessGstin: '27AAPFU0939F1ZV' as any,
    invoiceId: 'inv-123' as any,
    docType: 'INV',
    docNumber: 'INV-001',
    docDate: '2024-04-15',
    fromGstin: '27AAPFU0939F1ZV' as any,
    fromName: 'Test Supplier',
    fromAddress: '123 Test Street',
    fromPlace: 'Mumbai',
    fromStateCode: '27',
    fromPincode: '400001',
    vehicleNumber: 'MH01AB1234',
    transporterId: 'TRANS001',
    transporterName: 'Test Transporter',
    distance: 100,
    totalValue: 11800,
    items: [
      {
        serialNumber: 1,
        productName: 'Test Product',
        hsnCode: '998314',
        quantity: 1,
        unit: 'NOS',
        unitPrice: 10000,
        taxableAmount: 10000,
        taxRate: 18,
      },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('IRN generation', () => {
    it('should generate IRN with proper payload structure', async () => {
      const mockFetch = createMockFetch({
        Irn: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2',
        AckNo: '1234567890',
        AckDt: '2024-04-15T10:30:00Z',
        SignedInvoice: 'signed-invoice-base64',
        SignedQrCode: 'signed-qr-base64',
      });

      adapter = new GspAdapter({
        ...mockConfig,
        fetchImpl: mockFetch,
      });

      const result = await adapter.generateIrn(mockIrnRequest);
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.irn).toBeDefined();
        expect(result.value.ackNo).toBeDefined();
        expect(result.value.ackDt).toBeDefined();
      }
    });

    it('should include required GSP headers', async () => {
      let capturedHeaders: Record<string, string> = {};
      
      const mockFetch = vi.fn(async (url: string, options: RequestInit) => {
        capturedHeaders = options.headers as Record<string, string>;
        return createMockResponse({
          Irn: 'test-irn', 
          AckNo: '1234567890', 
          AckDt: '2024-04-15T10:30:00Z'
        });
      });

      adapter = new GspAdapter({
        ...mockConfig,
        fetchImpl: mockFetch,
      });

      await adapter.generateIrn(mockIrnRequest);
      
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(capturedHeaders['X-GSP-API-Version']).toBe('v1');
      expect(capturedHeaders['X-GSP-Client-ID']).toBe('test-client');
    });

    it('should handle GSP errors gracefully', async () => {
      const errorResponse = new Response(JSON.stringify({ error: 'Invalid GSTIN' }), {
        status: 400,
        statusText: 'Bad Request',
        headers: new Headers({ 'content-type': 'application/json' }),
      });
      
      const mockFetch = vi.fn(() => Promise.resolve(errorResponse));

      adapter = new GspAdapter({
        ...mockConfig,
        fetchImpl: mockFetch,
      });

      const result = await adapter.generateIrn(mockIrnRequest);
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('FAILED');
        expect(result.error.httpStatus).toBe(400);
      }
    });

    it('should return UNKNOWN_OUTCOME on timeout for mutating call', async () => {
      const mockFetch = vi.fn(() => new Promise((_resolve, reject) => {
        // Never resolve - simulates a hanging server
        // The transport's abort controller will abort it
      }));
      
      adapter = new GspAdapter({
        ...mockConfig,
        timeoutMs: 50, // 50ms timeout
        fetchImpl: mockFetch,
      });
      
      const result = await adapter.generateIrn(mockIrnRequest);
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('UNKNOWN_OUTCOME');
      }
    }, 10000); // 10 second test timeout
  });

  describe('IRN cancellation', () => {
    it('should cancel IRN with proper payload', async () => {
      const mockFetch = createMockFetch({
        Irn: 'test-irn',
        CancelledAt: '2024-04-15T11:00:00Z',
        AckNo: '0987654321',
        AckDt: '2024-04-15T11:00:00Z',
      });

      adapter = new GspAdapter({
        ...mockConfig,
        fetchImpl: mockFetch,
      });

      const result = await adapter.cancelIrn({
        irn: 'test-irn' as any,
        reason: 'Data entry error',
        cancelledBy: 'User',
      });
      
      expect(result.ok).toBe(true);
    });
  });

  describe('IRN status', () => {
    it('should get IRN status', async () => {
      const mockFetch = createMockFetch({
        Irn: 'test-irn',
        Status: 'ACTIVE',
        AckNo: '1234567890',
        AckDt: '2024-04-15T10:30:00Z',
        LastUpdated: '2024-04-15T10:30:00Z',
      });

      adapter = new GspAdapter({
        ...mockConfig,
        fetchImpl: mockFetch,
      });

      const result = await adapter.getIrnStatus({ irn: 'test-irn' as any });
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.status).toBe('ACTIVE');
      }
    });

    it('should treat timeout as FAILED for read-only status call', async () => {
      const mockFetch = vi.fn(() => new Promise((_resolve, reject) => {
        // Never resolve - simulates a hanging server
      }));
      
      adapter = new GspAdapter({
        ...mockConfig,
        timeoutMs: 50, // 50ms timeout
        fetchImpl: mockFetch,
      });
      
      const result = await adapter.getIrnStatus({ irn: 'test-irn' as any });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('FAILED');
      }
    }, 10000); // 10 second test timeout
  });

  describe('E-way generation', () => {
    it('should generate E-way bill with proper payload', async () => {
      const mockFetch = createMockFetch({
        EwbNo: 'EWB12345678',
        EwbDt: '2024-04-15T10:30:00Z',
        ValidTill: '2024-04-30T10:30:00Z',
      });

      adapter = new GspAdapter({
        ...mockConfig,
        fetchImpl: mockFetch,
      });

      const result = await adapter.generateEway(mockEwayRequest);
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.ewbNo).toBeDefined();
        expect(result.value.ewbDt).toBeDefined();
        expect(result.value.validTill).toBeDefined();
      }
    });

    it('should return UNKNOWN_OUTCOME on timeout for E-way generation', async () => {
      const mockFetch = vi.fn(() => new Promise((_resolve, reject) => {
        // Never resolve - simulates a hanging server
      }));
      
      adapter = new GspAdapter({
        ...mockConfig,
        timeoutMs: 50, // 50ms timeout
        fetchImpl: mockFetch,
      });
      
      const result = await adapter.generateEway(mockEwayRequest);
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('UNKNOWN_OUTCOME');
      }
    }, 10000); // 10 second test timeout
  });

  describe('E-way vehicle update', () => {
    it('should update vehicle on E-way bill', async () => {
      const mockFetch = createMockFetch({
        EwbNo: 'EWB12345678',
        UpdatedAt: '2024-04-15T11:00:00Z',
      });

      adapter = new GspAdapter({
        ...mockConfig,
        fetchImpl: mockFetch,
      });

      const result = await adapter.updateEwayVehicle({
        ewbNo: 'EWB12345678' as any,
        vehicleNumber: 'MH01CD5678',
        transporterId: 'TRANS002',
        transporterName: 'New Transporter',
      });
      
      expect(result.ok).toBe(true);
    });
  });

  describe('E-way extension', () => {
    it('should extend E-way bill validity', async () => {
      const mockFetch = createMockFetch({
        EwbNo: 'EWB12345678',
        ExtendedAt: '2024-04-15T11:00:00Z',
        NewValidTill: '2024-05-15T11:00:00Z',
      });

      adapter = new GspAdapter({
        ...mockConfig,
        fetchImpl: mockFetch,
      });

      const result = await adapter.extendEway({
        ewbNo: 'EWB12345678' as any,
        vehicleNumber: 'MH01AB1234',
        fromPlace: 'Mumbai',
        fromStateCode: '27',
        reasonCode: '1',
        reasonRemarks: 'Vehicle breakdown',
      });
      
      expect(result.ok).toBe(true);
    });
  });

  describe('E-way cancellation', () => {
    it('should cancel E-way bill', async () => {
      const mockFetch = createMockFetch({
        EwbNo: 'EWB12345678',
        CancelledAt: '2024-04-15T11:00:00Z',
      });

      adapter = new GspAdapter({
        ...mockConfig,
        fetchImpl: mockFetch,
      });

      const result = await adapter.cancelEway({
        ewbNo: 'EWB12345678' as any,
        reason: 'Order cancelled',
        cancelledBy: 'User',
      });
      
      expect(result.ok).toBe(true);
    });
  });

  describe('E-way status', () => {
    it('should get E-way bill status', async () => {
      const mockFetch = createMockFetch({
        EwbNo: 'EWB12345678',
        Status: 'ACTIVE',
        ValidTill: '2024-04-30T10:30:00Z',
        LastUpdated: '2024-04-15T10:30:00Z',
        VehicleNo: 'MH01AB1234',
        TransporterId: 'TRANS001',
      });

      adapter = new GspAdapter({
        ...mockConfig,
        fetchImpl: mockFetch,
      });

      const result = await adapter.getEwayStatus({ ewbNo: 'EWB12345678' as any });
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.status).toBe('ACTIVE');
        expect(result.value.vehicleNumber).toBe('MH01AB1234');
      }
    });

    it('should treat timeout as FAILED for read-only E-way status call', async () => {
      const mockFetch = vi.fn(() => new Promise((_resolve, reject) => {
        // Never resolve - simulates a hanging server
      }));
      
      adapter = new GspAdapter({
        ...mockConfig,
        timeoutMs: 50, // 50ms timeout
        fetchImpl: mockFetch,
      });
      
      const result = await adapter.getEwayStatus({ ewbNo: 'EWB12345678' as any });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('FAILED');
      }
    }, 10000); // 10 second test timeout
  });
});