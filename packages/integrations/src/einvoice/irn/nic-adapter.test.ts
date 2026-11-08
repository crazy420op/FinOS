// NIC Direct Adapter Tests
// Vitest imports

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { IrnNicDirectAdapter } from './nic-adapter.js';
import type { IrnGenerateRequest, IrnCancelRequest, IrnStatusRequest, EwayGenerateRequest } from '../types.js';

describe('IrnNicDirectAdapter', () => {
  let adapter: IrnNicDirectAdapter;
  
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
    adapter = new IrnNicDirectAdapter();
  });

  describe('IRN operations', () => {
    it('should return NOT_CONFIGURED for generateIrn', async () => {
      const result = await adapter.generateIrn(mockIrnRequest);
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('NOT_CONFIGURED');
        expect(result.error.reason).toContain('protocol material not verified');
      }
    });

    it('should return NOT_CONFIGURED for cancelIrn', async () => {
      const result = await adapter.cancelIrn({
        irn: 'test-irn' as any,
        reason: 'Test',
        cancelledBy: 'User',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('NOT_CONFIGURED');
      }
    });

    it('should return NOT_CONFIGURED for getIrnStatus', async () => {
      const result = await adapter.getIrnStatus({ irn: 'test-irn' as any });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('NOT_CONFIGURED');
      }
    });
  });

  describe('E-way operations', () => {
    it('should return NOT_CONFIGURED for generateEway', async () => {
      const result = await adapter.generateEway(mockEwayRequest);
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('NOT_CONFIGURED');
      }
    });

    it('should return NOT_CONFIGURED for updateEwayVehicle', async () => {
      const result = await adapter.updateEwayVehicle({
        ewbNo: 'test-ewb' as any,
        vehicleNumber: 'MH01AB1234',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('NOT_CONFIGURED');
      }
    });

    it('should return NOT_CONFIGURED for extendEway', async () => {
      const result = await adapter.extendEway({
        ewbNo: 'test-ewb' as any,
        vehicleNumber: 'MH01AB1234',
        fromPlace: 'Mumbai',
        fromStateCode: '27',
        reasonCode: '1',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('NOT_CONFIGURED');
      }
    });

    it('should return NOT_CONFIGURED for cancelEway', async () => {
      const result = await adapter.cancelEway({
        ewbNo: 'test-ewb' as any,
        reason: 'Test',
        cancelledBy: 'User',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('NOT_CONFIGURED');
      }
    });

    it('should return NOT_CONFIGURED for getEwayStatus', async () => {
      const result = await adapter.getEwayStatus({ ewbNo: 'test-ewb' as any });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('NOT_CONFIGURED');
      }
    });
  });

  describe('properties', () => {
    it('should have providerName as NIC', () => {
      expect(adapter.providerName).toBe('NIC');
    });

    it('should have isConfigured as false', () => {
      expect(adapter.isConfigured).toBe(false);
    });
  });
});