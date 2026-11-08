// E-way Simulation Adapter Tests
// Vitest imports, deterministic tests with full lifecycle

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EwaySimulationAdapter, generateEwbNo, calculateValidTill, systemClock } from './simulation.js';
import type { EwayGenerateRequest, Clock } from '../types.js';

describe('EwaySimulationAdapter', () => {
  let adapter: EwaySimulationAdapter;
  const fixedClock: Clock = {
    now: () => new Date('2024-04-15T10:30:00.000Z'),
    nowIso: () => '2024-04-15T10:30:00.000Z',
  };

  const validRequest: EwayGenerateRequest = {
    businessGstin: '27AAPFU0939F1ZV' as any,
    invoiceId: 'inv-123' as any,
    docType: 'INV',
    docNumber: 'INV-001',
    docDate: '2024-04-15',
    fromGstin: '27AAPFU0939F1ZV' as any,
    fromName: 'Test Supplier Pvt Ltd',
    fromAddress: '123 Test Street, Test Area',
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
    adapter = new EwaySimulationAdapter(fixedClock);
  });

  describe('E-way generation', () => {
    it('should generate deterministic EWB number', async () => {
      const result1 = await adapter.generate(validRequest);
      const result2 = await adapter.generate(validRequest);
      
      expect(result1.ok).toBe(true);
      expect(result2.ok).toBe(true);
      if (result1.ok && result2.ok) {
        expect(result1.value.ewbNo).toBe(result2.value.ewbNo);
        expect(result1.value.ewbNo).toMatch(/^EWB[A-F0-9]{8}$/);
      }
    });

    it('should generate different EWB for different invoice', async () => {
      const result1 = await adapter.generate(validRequest);
      const result2 = await adapter.generate({ ...validRequest, invoiceId: 'inv-456' as any });
      
      expect(result1.ok).toBe(true);
      expect(result2.ok).toBe(true);
      if (result1.ok && result2.ok) {
        expect(result1.value.ewbNo).not.toBe(result2.value.ewbNo);
      }
    });

    it('should return validTill with 15-day validity (simulation standard)', async () => {
      const result = await adapter.generate(validRequest);
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.validTill).toBeDefined();
        const validTill = new Date(result.value.validTill);
        const generated = new Date(result.value.ewbDt);
        // Simulation uses 15 days for all distances
        const diffDays = (validTill.getTime() - generated.getTime()) / (1000 * 60 * 60 * 24);
        expect(diffDays).toBe(15);
      }
    });

    it('should include IRN in response when provided', async () => {
      const result = await adapter.generate({ ...validRequest, irn: 'test-irn' as any });
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.irn).toBe('test-irn');
      }
    });
  });

  describe('Vehicle update', () => {
    it('should update vehicle on active EWB', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const ewbNo = genResult.ok ? genResult.value.ewbNo : '';
      
      const updateResult = await adapter.updateVehicle({
        ewbNo,
        vehicleNumber: 'MH01CD5678',
        transporterId: 'TRANS002',
        transporterName: 'New Transporter',
      });
      
      expect(updateResult.ok).toBe(true);
      if (updateResult.ok) {
        expect(updateResult.value.ewbNo).toBe(ewbNo);
        expect(updateResult.value.updatedAt).toBeDefined();
      }
      
      // Verify status updated
      const statusResult = await adapter.status({ ewbNo });
      expect(statusResult.ok).toBe(true);
      if (statusResult.ok) {
        expect(statusResult.value.vehicleNumber).toBe('MH01CD5678');
        expect(statusResult.value.transporterId).toBe('TRANS002');
      }
    });

    it('should fail to update non-existent EWB', async () => {
      const result = await adapter.updateVehicle({
        ewbNo: 'EWBNONEXISTENT' as any,
        vehicleNumber: 'MH01AB1234',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('FAILED');
        expect(result.error.error).toContain('not found');
      }
    });

    it('should fail to update cancelled EWB', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const ewbNo = genResult.ok ? genResult.value.ewbNo : '';
      
      await adapter.cancel({ ewbNo, reason: 'Test', cancelledBy: 'User' });
      const result = await adapter.updateVehicle({
        ewbNo,
        vehicleNumber: 'MH01CD5678',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.error).toContain('not active');
      }
    });

    it('should fail to update expired EWB', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const ewbNo = genResult.ok ? genResult.value.ewbNo : '';
      
      // Manually expire the EWB by setting validTill to the past
      const record = adapter.getRecord(ewbNo);
      if (record) {
        record.validTill = '2024-04-10T10:30:00.000Z'; // 5 days ago
      }
      
      const result = await adapter.updateVehicle({
        ewbNo,
        vehicleNumber: 'MH01CD5678',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.error).toContain('expired');
      }
    });
  });

  describe('E-way extension', () => {
    it('should extend E-way bill within 8 hours of expiry', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const ewbNo = genResult.ok ? genResult.value.ewbNo : '';
      
      // Manually set validTill to be within 8 hours (e.g., 4 hours from now)
      const record = adapter.getRecord(ewbNo);
      if (record) {
        const nearExpiry = new Date(fixedClock.now());
        nearExpiry.setHours(nearExpiry.getHours() + 4); // 4 hours from now
        record.validTill = nearExpiry.toISOString();
      }
      
      const extendResult = await adapter.extend({
        ewbNo,
        vehicleNumber: 'MH01AB1234',
        fromPlace: 'Mumbai',
        fromStateCode: '27',
        reasonCode: '1',
        reasonRemarks: 'Vehicle breakdown',
      });
      
      expect(extendResult.ok).toBe(true);
      if (extendResult.ok) {
        expect(extendResult.value.ewbNo).toBe(ewbNo);
        expect(extendResult.value.extendedAt).toBeDefined();
        expect(extendResult.value.newValidTill).toBeDefined();
      }
      
      // Verify status is EXTENDED
      const statusResult = await adapter.status({ ewbNo });
      expect(statusResult.ok).toBe(true);
      if (statusResult.ok) {
        expect(statusResult.value.status).toBe('EXTENDED');
      }
    });

    it('should fail to extend if more than 8 hours until expiry', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const ewbNo = genResult.ok ? genResult.value.ewbNo : '';
      
      // validTill is 15 days in future (default), well beyond 8 hours
      const result = await adapter.extend({
        ewbNo,
        vehicleNumber: 'MH01AB1234',
        fromPlace: 'Mumbai',
        fromStateCode: '27',
        reasonCode: '1',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.error).toContain('8 hours');
      }
    });

    it('should fail to extend cancelled EWB', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const ewbNo = genResult.ok ? genResult.value.ewbNo : '';
      
      await adapter.cancel({ ewbNo, reason: 'Test', cancelledBy: 'User' });
      const result = await adapter.extend({
        ewbNo,
        vehicleNumber: 'MH01AB1234',
        fromPlace: 'Mumbai',
        fromStateCode: '27',
        reasonCode: '1',
      });
      
      expect(result.ok).toBe(false);
    });
  });

  describe('E-way cancellation', () => {
    it('should cancel E-way bill', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const ewbNo = genResult.ok ? genResult.value.ewbNo : '';
      
      const cancelResult = await adapter.cancel({
        ewbNo,
        reason: 'Order cancelled',
        cancelledBy: 'Test User',
      });
      
      expect(cancelResult.ok).toBe(true);
      if (cancelResult.ok) {
        expect(cancelResult.value.cancelledAt).toBeDefined();
      }
      
      // Verify status is CANCELLED
      const statusResult = await adapter.status({ ewbNo });
      expect(statusResult.ok).toBe(true);
      if (statusResult.ok) {
        expect(statusResult.value.status).toBe('CANCELLED');
      }
    });

    it('should fail to cancel non-existent EWB', async () => {
      const result = await adapter.cancel({
        ewbNo: 'EWBNONEXISTENT' as any,
        reason: 'Test',
        cancelledBy: 'User',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('FAILED');
      }
    });
  });

  describe('E-way status', () => {
    it('should return ACTIVE for valid EWB', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const ewbNo = genResult.ok ? genResult.value.ewbNo : '';
      const statusResult = await adapter.status({ ewbNo });
      
      expect(statusResult.ok).toBe(true);
      if (statusResult.ok) {
        expect(statusResult.value.status).toBe('ACTIVE');
        expect(statusResult.value.validTill).toBeDefined();
        expect(statusResult.value.vehicleNumber).toBe('MH01AB1234');
        expect(statusResult.value.transporterId).toBe('TRANS001');
      }
    });

    it('should return EXPIRED for past validity', async () => {
      const genResult = await adapter.generate(validRequest);
      expect(genResult.ok).toBe(true);
      
      const ewbNo = genResult.ok ? genResult.value.ewbNo : '';
      
      // Manually expire the EWB
      const record = adapter.getRecord(ewbNo);
      if (record) {
        record.validTill = '2024-04-10T10:30:00.000Z'; // 5 days ago
      }
      
      const statusResult = await adapter.status({ ewbNo });
      
      expect(statusResult.ok).toBe(true);
      if (statusResult.ok) {
        expect(statusResult.value.status).toBe('EXPIRED');
      }
    });

    it('should fail for non-existent EWB', async () => {
      const result = await adapter.status({ ewbNo: 'EWBNONEXISTENT' as any });
      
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
        businessGstin: 'INVALID' as any,
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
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

    it('should reject missing fromGstin', async () => {
      const result = await adapter.generate({
        ...validRequest,
        fromGstin: '' as any,
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.field).toBe('fromGstin');
      }
    });

    it('should reject invalid fromStateCode', async () => {
      const result = await adapter.generate({
        ...validRequest,
        fromStateCode: 'XX',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.field).toBe('fromStateCode');
      }
    });

    it('should reject invalid fromPincode', async () => {
      const result = await adapter.generate({
        ...validRequest,
        fromPincode: '12345',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.field).toBe('fromPincode');
      }
    });

    it('should reject missing vehicleNumber', async () => {
      const result = await adapter.generate({
        ...validRequest,
        vehicleNumber: '',
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.field).toBe('vehicleNumber');
      }
    });

    it('should reject non-positive distance', async () => {
      const result = await adapter.generate({
        ...validRequest,
        distance: 0,
      });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.field).toBe('distance');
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

  describe('pure functions', () => {
    it('should generate same EWB for same input', () => {
      const ewb1 = generateEwbNo(validRequest);
      const ewb2 = generateEwbNo(validRequest);
      expect(ewb1).toBe(ewb2);
    });

    it('should calculate validTill correctly (15 days for simulation)', () => {
      const generatedAt = '2024-04-15T10:30:00.000Z';
      const validTill = calculateValidTill(generatedAt, 100);
      const expected = new Date(generatedAt);
      expected.setDate(expected.getDate() + 15);
      expect(validTill).toBe(expected.toISOString());
    });

    it('should calculate validTill correctly for 1500km (15 days for simulation)', () => {
      const generatedAt = '2024-04-15T10:30:00.000Z';
      const validTill = calculateValidTill(generatedAt, 1500);
      const expected = new Date(generatedAt);
      expected.setDate(expected.getDate() + 15);
      expect(validTill).toBe(expected.toISOString());
    });
  });

  describe('lifecycle state inspection', () => {
    it('should allow getting record for inspection', async () => {
      const result = await adapter.generate(validRequest);
      expect(result.ok).toBe(true);
      
      const ewbNo = result.ok ? result.value.ewbNo : '';
      const record = adapter.getRecord(ewbNo);
      
      expect(record).toBeDefined();
      if (record) {
        expect(record.ewbNo).toBe(ewbNo);
        expect(record.status).toBe('ACTIVE');
        expect(record.vehicleNumber).toBe('MH01AB1234');
      }
    });

    it('should allow getting all EWBs for business', async () => {
      await adapter.generate(validRequest);
      await adapter.generate({ ...validRequest, invoiceId: 'inv-456' as any });
      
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

  describe('simulation flag', () => {
    it('should return true for simulation flag', () => {
      expect(adapter.getSimulationFlag()).toBe(true);
    });
  });
});