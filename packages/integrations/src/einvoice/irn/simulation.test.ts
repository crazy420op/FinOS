// IRN Simulation Adapter Tests
// Vitest imports, deterministic tests

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { IrnSimulationAdapter, generateIrn, generateAckNo, financialYearOf, systemClock } from './simulation.js';
import type { IrnGenerateRequest, Clock } from '../types.js';

describe('IRN Simulation Adapter', () => {
  let adapter: IrnSimulationAdapter;
  const fixedClock: Clock = {
    now: () => new Date('2024-04-15T10:30:00.000Z'),
    nowIso: () => '2024-04-15T10:30:00.000Z',
  };

  const validRequest: IrnGenerateRequest = {
    businessGstin: '27AAPFU0939F1ZV' as any,
    invoiceId: 'inv-123' as any,
    docType: 'INV',
    docNumber: 'INV-001',
    docDate: '2024-04-15',
    supplierGstin: '27AAPFU0939F1ZV' as any,
    supplierName: 'Test Supplier Pvt Ltd',
    supplierAddress: '123 Test Street, Test Area',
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

  beforeEach(() => {
    adapter = new IrnSimulationAdapter(fixedClock);
  });

  describe('deterministic IRN generation', () => {
    it('should generate deterministic IRN for same input', async () => {
      const result1 = await adapter.generate(validRequest);
      const result2 = await adapter.generate(validRequest);
      
      expect(result1.ok).toBe(true);
      expect(result2.ok).toBe(true);
      if (result1.ok && result2.ok) {
        expect(result1.value.irn).toBe(result2.value.irn);
        expect(result1.value.ackNo).toBe(result2.value.ackNo);
      }
    });

    it('should generate different IRN for different doc number', async () => {
      const result1 = await adapter.generate(validRequest);
      const result2 = await adapter.generate({ ...validRequest, docNumber: 'INV-002' });
      
      expect(result1.ok).toBe(true);
      expect(result2.ok).toBe(true);
      if (result1.ok && result2.ok) {
        expect(result1.value.irn).not.toBe(result2.value.irn);
      }
    });

    it('should generate different IRN for different GSTIN', async () => {
      const result1 = await adapter.generate(validRequest);
      const result2 = await adapter.generate({ 
        ...validRequest, 
        businessGstin: '29AAPFU0939F1ZV' as any,
        supplierGstin: '29AAPFU0939F1ZV' as any,
      });
      
      expect(result1.ok).toBe(true);
      expect(result2.ok).toBe(true);
      if (result1.ok && result2.ok) {
        expect(result1.value.irn).not.toBe(result2.value.irn);
      }
    });

    it('should generate IRN with correct format (64 hex chars)', async () => {
      const result = await adapter.generate(validRequest);
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.irn).toMatch(/^[0-9a-f]{64}$/);
      }
    });

    it('should generate stable 10-digit AckNo', async () => {
      const result = await adapter.generate(validRequest);
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.ackNo).toMatch(/^\d{10}$/);
        expect(parseInt(result.value.ackNo, 10)).toBeGreaterThanOrEqual(1_000_000_000);
        expect(parseInt(result.value.ackNo, 10)).toBeLessThanOrEqual(9_999_999_999);
      }
    });

    it('should include signed invoice and QR code in response', async () => {
      const result = await adapter.generate(validRequest);
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.signedInvoice).toContain('SIMULATED_SIGNED_');
        expect(result.value.signedQrCode).toContain('SIMULATED_QR_');
      }
    });
  });

  describe('IRN cancellation', () => {
    it('should cancel IRN and update status', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const irn = genResult.ok ? genResult.value.irn : '';
      
      const cancelResult = await adapter.cancel({
        irn,
        reason: 'Data entry error',
        cancelledBy: 'Test User',
      });
      
      expect(cancelResult.ok).toBe(true);
      if (cancelResult.ok) {
        expect(cancelResult.value.cancelledAt).toBeDefined();
        expect(cancelResult.value.ackNo).toBeDefined();
      }
      
      // Verify status is cancelled
      const statusResult = await adapter.status({ irn });
      expect(statusResult.ok).toBe(true);
      if (statusResult.ok) {
        expect(statusResult.value.status).toBe('CANCELLED');
      }
    });

    it('should fail to cancel non-existent IRN', async () => {
      const result = await adapter.cancel({
        irn: 'non-existent-irn' as any,
        reason: 'Test',
        cancelledBy: 'Test User',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('FAILED');
        expect(result.error.error).toContain('not found');
      }
    });

    it('should fail to cancel already cancelled IRN', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const irn = genResult.ok ? genResult.value.irn : '';
      
      await adapter.cancel({ irn, reason: 'Test', cancelledBy: 'Test User' });
      const result = await adapter.cancel({ irn, reason: 'Test', cancelledBy: 'Test User' });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.error).toContain('already cancelled');
      }
    });
  });

  describe('IRN status', () => {
    it('should return ACTIVE for newly generated IRN', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const irn = genResult.ok ? genResult.value.irn : '';
      const statusResult = await adapter.status({ irn });
      
      expect(statusResult.ok).toBe(true);
      if (statusResult.ok) {
        expect(statusResult.value.status).toBe('ACTIVE');
        expect(statusResult.value.ackNo).toBeDefined();
        expect(statusResult.value.ackDt).toBeDefined();
      }
    });

    it('should fail for non-existent IRN', async () => {
      const result = await adapter.status({ irn: 'non-existent-irn' as any });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('FAILED');
      }
    });
  });

  describe('validation', () => {
    it('should reject invalid GSTIN format', async () => {
      const result = await adapter.generate({
        ...validRequest,
        businessGstin: 'INVALID_GSTIN' as any,
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('VALIDATION_ERROR');
        expect(result.error.field).toBe('businessGstin');
      }
    });

    it('should reject missing invoiceId', async () => {
      const result = await adapter.generate({
        ...validRequest,
        invoiceId: '' as any,
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.field).toBe('invoiceId');
      }
    });

    it('should reject invalid docType', async () => {
      const result = await adapter.generate({
        ...validRequest,
        docType: 'INVALID' as any,
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.field).toBe('docType');
      }
    });

    it('should reject missing docNumber', async () => {
      const result = await adapter.generate({
        ...validRequest,
        docNumber: '',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.field).toBe('docNumber');
      }
    });

    it('should reject invalid docDate format', async () => {
      const result = await adapter.generate({
        ...validRequest,
        docDate: '15-04-2024',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.field).toBe('docDate');
      }
    });

    it('should reject mismatched supplier GSTIN', async () => {
      const result = await adapter.generate({
        ...validRequest,
        supplierGstin: '29AAPFU0939F1ZV' as any,
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.field).toBe('supplierGstin');
      }
    });

    it('should reject empty items', async () => {
      const result = await adapter.generate({
        ...validRequest,
        items: [],
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.field).toBe('items');
      }
    });
  });

  describe('lifecycle state inspection', () => {
    it('should allow getting record for inspection', async () => {
      const result = await adapter.generate(validRequest);
      expect(result.ok).toBe(true);
      
      const irn = result.ok ? result.value.irn : '';
      const record = adapter.getRecord(irn);
      
      expect(record).toBeDefined();
      if (record) {
        expect(record.irn).toBe(irn);
        expect(record.status).toBe('ACTIVE');
        expect(record.request.docNumber).toBe('INV-001');
      }
    });

    it('should allow getting all IRNs for business', async () => {
      await adapter.generate(validRequest);
      await adapter.generate({ ...validRequest, docNumber: 'INV-002' });
      
      const records = adapter.getAllForBusiness('27AAPFU0939F1ZV' as any);
      expect(records).toHaveLength(2);
    });

    it('should clear all state', async () => {
      await adapter.generate(validRequest);
      adapter.clear();
      
      const records = adapter.getAllForBusiness('27AAPFU0939F1ZV' as any);
      expect(records).toHaveLength(0);
    });
  });

  describe('pure functions', () => {
    it('should generate same IRN for same input', () => {
      const irn1 = generateIrn(validRequest);
      const irn2 = generateIrn(validRequest);
      expect(irn1).toBe(irn2);
    });

    it('should generate same AckNo for same IRN', () => {
      const irn = generateIrn(validRequest);
      const ackNo1 = generateAckNo(irn);
      const ackNo2 = generateAckNo(irn);
      expect(ackNo1).toBe(ackNo2);
    });

    it('should calculate correct financial year', () => {
      expect(financialYearOf('2024-04-01')).toBe('2024-25');
      expect(financialYearOf('2024-03-31')).toBe('2023-24');
      expect(financialYearOf('2025-01-15')).toBe('2024-25');
      expect(financialYearOf('2025-04-01')).toBe('2025-26');
    });
  });

  describe('simulation flag', () => {
    it('should return true for simulation flag', () => {
      expect(adapter.getSimulationFlag()).toBe(true);
    });
  });
});