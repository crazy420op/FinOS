// GST Operations Unit Tests — Persistent IRN Orchestration
// Focused unit tests with minimal mocking; integration tests use real database
// Run with: npm run test:server -- src/lib/server/gstOperations.test.ts

import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  executeIrnGeneration,
  reconcileIrnStatus,
  IRN_GENERATE_OPERATION,
  checkBlockingUnknownOutcome,
  checkExistingSuccessfulIrn,
  getActiveIrnProvider,
  persistIrnOperation,
  isProductionFailClosed,
  isSimulationAllowed,
} from "./gstOperations";
import { requestHash } from "./commands";
import { invalidateAllWorkspaces } from "./workspace";

// Mock pg and authDb for unit tests
const mockQuery = vi.hoisted(() => vi.fn());

const mockPgClient = vi.hoisted(() => ({
  query: mockQuery,
  release: vi.fn(),
}));

const mockDb = vi.hoisted(() => ({
  withBusiness: vi.fn(async (_businessId: string, fn: (client: typeof mockPgClient) => Promise<unknown>) => {
    return fn(mockPgClient);
  }),
}));

const mockAuthPool = vi.hoisted(() => ({
  query: mockQuery,
}));

vi.mock("./pg", () => ({
  pg: () => mockDb,
}));

vi.mock("./authDb", () => ({
  authPool: () => mockAuthPool,
}));

const testBusinessId = "biz-test-1";
const testInvoiceId = "inv-test-1";
const testPartyId = "party-test-1";

function createMockInvoice(overrides: any = {}) {
  return {
    id: testInvoiceId,
    businessId: testBusinessId,
    seriesId: "series-1",
    number: "INV-001",
    date: "2024-06-15",
    partyId: testPartyId,
    status: "posted",
    lines: [{
      itemId: "item-1",
      name: "Test Service",
      description: "Test Service",
      hsn: "998314",
      quantity: 1,
      unit: "NOS",
      unitPrice: 10000,
      taxable: 10000,
      taxRate: 0.18,
      cgst: 0,
      sgst: 1800,
      igst: 0,
    }],
    taxable: 10000,
    cgst: 0,
    sgst: 1800,
    igst: 0,
    total: 11800,
    version: 1,
    ...overrides,
  };
}

function createMockParty(overrides: any = {}) {
  return {
    id: testPartyId,
    businessId: testBusinessId,
    name: "Test Buyer",
    gstin: "29AAPFU0939F1ZV",
    stateCode: "29",
    address: "456 Buyer Ave",
    city: "Bangalore",
    state: "Karnataka",
    type: "CUSTOMER",
    version: 1,
    ...overrides,
  };
}

function createMockBusiness(overrides: any = {}) {
  return {
    id: testBusinessId,
    name: "Test Business",
    legalName: "Test Business Pvt Ltd",
    gstin: "27AAPFU0939F1ZV",
    stateCode: "27",
    address: "123 Test St",
    city: "Mumbai",
    state: "Maharashtra",
    placeOfSupply: "27",
    invoicePrefix: "INV",
    financialYearStartMonth: 4,
    ...overrides,
  };
}

function createMockItems() {
  return [{
    id: "item-1",
    businessId: testBusinessId,
    name: "Test Service",
    sku: "TEST-SVC",
    hsn: "998314",
    unit: "NOS",
    taxRate: 0.18,
    taxCategoryId: "taxcat-1",
    type: "SERVICE",
    version: 1,
  }];
}

function createMockWorkspace() {
  // Minimal workspace with just the idempotency service
  const store = {
    getRecord: vi.fn(),
    putRecord: vi.fn(),
  };
  return {
    businessId: testBusinessId,
    version: BigInt(1),
    sellerState: "27",
    store,
    services: {
      idempotency: {
        run: vi.fn((bizId: string, op: string, key: string, hash: string, fn: () => any) => {
          const existing = store.getRecord(bizId, op, key);
          const now = new Date().toISOString();
          if (existing) {
            if (existing.requestHash !== hash) {
              throw new Error(`IDEMPOTENCY_CONFLICT: Idempotency key ${key} reused with a different request`);
            }
            return { result: existing.response, replayed: true };
          }
          const result = fn();
          store.putRecord({
            businessId: bizId,
            operation: op,
            key,
            requestHash: hash,
            response: result,
            createdAt: now,
            expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
          });
          return { result, replayed: false };
        }),
      } as any,
    },
  };
}

describe("GST Operations — IRN Orchestration (unit tests)", () => {
  beforeEach(() => {
    invalidateAllWorkspaces();
    vi.resetAllMocks();
    mockQuery.mockResolvedValue({ rows: [] });
  });

  describe("Validation logic", () => {
    it("should fail validation for unposted invoice", async () => {
      vi.stubEnv("NODE_ENV", "development");

      const ws = createMockWorkspace();
      const inv = createMockInvoice({ status: "draft" });
      const party = createMockParty();
      const business = createMockBusiness();
      const items = createMockItems();

      // Mock all DB calls for validation failure path
      mockAuthPool.query
        .mockResolvedValueOnce({ rows: [] }) // getActiveIrnProvider
        .mockResolvedValueOnce({ rows: [] }) // checkExistingSuccessfulIrn
        .mockResolvedValueOnce({ rows: [] }) // checkBlockingUnknownOutcome
        .mockResolvedValueOnce({ rows: [] }); // persistIrnOperation (FAILED)

      const result = await executeIrnGeneration(
        {
          businessId: testBusinessId,
          invoiceId: inv.id,
          actorId: testBusinessId,
          idempotencyKey: `test-${randomUUID()}`,
          expectedVersion: null,
          body: { invoiceId: inv.id },
        },
        ws,
        inv,
        party,
        business,
        items,
      );

      expect(result.ok).toBe(false);
      expect(result.outcome).toBe("FAILED");
      expect(result.errors).toBeDefined();
      expect(result.errors!.some((e) => e.field === "status")).toBe(true);
    });

    it("should fail validation for B2C invoice (no buyer GSTIN)", async () => {
      vi.stubEnv("NODE_ENV", "development");

      const ws = createMockWorkspace();
      const inv = createMockInvoice();
      const party = createMockParty({ gstin: undefined });
      const business = createMockBusiness();
      const items = createMockItems();

      mockAuthPool.query
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });

      const result = await executeIrnGeneration(
        {
          businessId: testBusinessId,
          invoiceId: inv.id,
          actorId: testBusinessId,
          idempotencyKey: `test-${randomUUID()}`,
          expectedVersion: null,
          body: { invoiceId: inv.id },
        },
        ws,
        inv,
        party,
        business,
        items,
      );

      expect(result.ok).toBe(false);
      expect(result.outcome).toBe("FAILED");
      expect(result.errors).toBeDefined();
      expect(result.errors!.some((e) => e.field === "buyer.gstin")).toBe(true);
    });

    it("should fail validation for invalid seller GSTIN", async () => {
      vi.stubEnv("NODE_ENV", "development");

      const ws = createMockWorkspace();
      const inv = createMockInvoice();
      const party = createMockParty();
      const business = createMockBusiness({ gstin: "INVALID_GSTIN" });
      const items = createMockItems();

      mockAuthPool.query
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });

      const result = await executeIrnGeneration(
        {
          businessId: testBusinessId,
          invoiceId: inv.id,
          actorId: testBusinessId,
          idempotencyKey: `test-${randomUUID()}`,
          expectedVersion: null,
          body: { invoiceId: inv.id },
        },
        ws,
        inv,
        party,
        business,
        items,
      );

      expect(result.ok).toBe(false);
      expect(result.outcome).toBe("FAILED");
      expect(result.errors).toBeDefined();
      expect(result.errors!.some((e) => e.field === "seller.gstin")).toBe(true);
    });

    it("should fail validation when line taxable doesn't sum to header", async () => {
      vi.stubEnv("NODE_ENV", "development");

      const ws = createMockWorkspace();
      const inv = createMockInvoice({
        lines: [{
          itemId: "item-1",
          name: "Test Service",
          description: "Test Service",
          hsn: "998314",
          quantity: 1,
          unit: "NOS",
          unitPrice: 10000,
          taxable: 5000, // Different from header
          taxRate: 0.18,
          cgst: 0,
          sgst: 1800,
          igst: 0,
        }],
        taxable: 10000,
      });
      const party = createMockParty();
      const business = createMockBusiness();
      const items = createMockItems();

      mockAuthPool.query
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });

      const result = await executeIrnGeneration(
        {
          businessId: testBusinessId,
          invoiceId: inv.id,
          actorId: testBusinessId,
          idempotencyKey: `test-${randomUUID()}`,
          expectedVersion: null,
          body: { invoiceId: inv.id },
        },
        ws,
        inv,
        party,
        business,
        items,
      );

      expect(result.ok).toBe(false);
      expect(result.outcome).toBe("FAILED");
      expect(result.errors).toBeDefined();
      expect(result.errors!.some((e) => e.field === "lines")).toBe(true);
    });
  });

  describe("Idempotency conflict detection", () => {
    it("should conflict on same idempotency key with different request hash", async () => {
      vi.stubEnv("NODE_ENV", "development");

      const ws1 = createMockWorkspace();
      const inv1 = createMockInvoice();
      const party1 = createMockParty();
      const business1 = createMockBusiness();
      const items1 = createMockItems();
      const idemKey = `test-${randomUUID()}`;

      // First generation - mock DB calls
      mockAuthPool.query
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });

      await executeIrnGeneration(
        {
          businessId: testBusinessId,
          invoiceId: inv1.id,
          actorId: testBusinessId,
          idempotencyKey: idemKey,
          expectedVersion: null,
          body: { invoiceId: inv1.id },
        },
        ws1,
        inv1,
        party1,
        business1,
        items1,
      );

      // Second workspace with same idempotency key but different hash
      const ws2 = createMockWorkspace();
      ws2.store.getRecord.mockReturnValue({
        businessId: testBusinessId,
        operation: IRN_GENERATE_OPERATION,
        key: idemKey,
        requestHash: "different-hash",
        response: { claimed: true, requestHash: "different-hash" },
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
      });

      const inv2 = createMockInvoice();
      const party2 = createMockParty();
      const business2 = createMockBusiness();
      const items2 = createMockItems();

      await expect(
        executeIrnGeneration(
          {
            businessId: testBusinessId,
            invoiceId: inv2.id,
            actorId: testBusinessId,
            idempotencyKey: idemKey,
            expectedVersion: null,
            body: { invoiceId: inv2.id, different: "body" },
          },
          ws2,
          inv2,
          party2,
          business2,
          items2,
        ),
      ).rejects.toThrow("IDEMPOTENCY_CONFLICT");
    });
  });

  describe("UNKNOWN_OUTCOME blocking", () => {
    it("should block resend when UNKNOWN_OUTCOME exists for same invoice", async () => {
      vi.stubEnv("NODE_ENV", "development");

      const ws = createMockWorkspace();
      const inv = createMockInvoice();
      const party = createMockParty();
      const business = createMockBusiness();
      const items = createMockItems();

      // Mock checkBlockingUnknownOutcome to return a blocking operation
      mockAuthPool.query
        .mockResolvedValueOnce({ rows: [] }) // getActiveIrnProvider
        .mockResolvedValueOnce({ rows: [] }) // checkExistingSuccessfulIrn
        .mockResolvedValueOnce({ // checkBlockingUnknownOutcome
          rows: [{
            id: "op-1",
            business_id: testBusinessId,
            provider_config_id: null,
            operation_type: "IRN_GENERATE",
            provider_name: "SIMULATION",
            request_id: "req-1",
            request_payload: { invoiceId: inv.id },
            response_payload: { error: "timeout" },
            status: "UNKNOWN_OUTCOME",
            error_message: "Timeout",
            http_status: 504,
            duration_ms: 30000,
            created_at: new Date().toISOString(),
          }]
        });

      const result = await executeIrnGeneration(
        {
          businessId: testBusinessId,
          invoiceId: inv.id,
          actorId: testBusinessId,
          idempotencyKey: `test-${randomUUID()}`,
          expectedVersion: null,
          body: { invoiceId: inv.id },
        },
        ws,
        inv,
        party,
        business,
        items,
      );

      expect(result.ok).toBe(false);
      expect(result.outcome).toBe("UNKNOWN_OUTCOME");
      expect(result.errors).toBeDefined();
      expect(result.errors![0].message).toContain("unknown outcome");
      // Should have made exactly 3 queries
      expect(mockAuthPool.query).toHaveBeenCalledTimes(3);
    });
  });

  describe("Production fail-closed", () => {
    it("should fail closed in production when no provider configured", async () => {
      vi.stubEnv("NODE_ENV", "production");

      const ws = createMockWorkspace();
      const inv = createMockInvoice();
      const party = createMockParty();
      const business = createMockBusiness();
      const items = createMockItems();

      // Mock all database calls up to the production fail-closed check
      mockAuthPool.query
        .mockResolvedValueOnce({ rows: [] }) // getActiveIrnProvider returns null
        .mockResolvedValueOnce({ rows: [] }) // checkExistingSuccessfulIrn
        .mockResolvedValueOnce({ rows: [] }) // checkBlockingUnknownOutcome
        .mockResolvedValueOnce({ rows: [] }); // persistIrnOperation (FAILED)

      const result = await executeIrnGeneration(
        {
          businessId: testBusinessId,
          invoiceId: inv.id,
          actorId: testBusinessId,
          idempotencyKey: `test-${randomUUID()}`,
          expectedVersion: null,
          body: { invoiceId: inv.id },
        },
        ws,
        inv,
        party,
        business,
        items,
      );

      expect(result.ok).toBe(false);
      expect(result.outcome).toBe("FAILED");
      expect(result.errors).toBeDefined();
      expect(result.errors![0].message).toContain("not configured");
      // Should have made 4 queries (getProvider, checkExisting, checkBlocking, persist)
      expect(mockAuthPool.query).toHaveBeenCalledTimes(4);
    });

    it("isProductionFailClosed returns true in production", () => {
      vi.stubEnv("NODE_ENV", "production");
      expect(isProductionFailClosed()).toBe(true);
    });

    it("isProductionFailClosed returns false in development", () => {
      vi.stubEnv("NODE_ENV", "development");
      expect(isProductionFailClosed()).toBe(false);
    });

    it("isSimulationAllowed returns true in development", () => {
      vi.stubEnv("NODE_ENV", "development");
      expect(isSimulationAllowed()).toBe(true);
    });

    it("isSimulationAllowed returns false in production", () => {
      vi.stubEnv("NODE_ENV", "production");
      expect(isSimulationAllowed()).toBe(false);
    });
  });

  describe("reconcileIrnStatus", () => {
    it("should return local IRN if exists", async () => {
      mockAuthPool.query.mockResolvedValueOnce({
        rows: [{
          irn: "abc123",
          ack_no: "1234567890",
          ack_dt: new Date().toISOString(),
        }],
      });

      const reconciled = await reconcileIrnStatus(testBusinessId, testInvoiceId);

      expect(reconciled).toBeDefined();
      expect(reconciled!.irn).toBe("abc123");
      expect(reconciled!.status).toBe("ACTIVE");
    });

    it("should return null for invoice without IRN", async () => {
      mockAuthPool.query
        .mockResolvedValueOnce({ rows: [] }) // checkExistingSuccessfulIrn
        .mockResolvedValueOnce({ rows: [] }); // checkBlockingUnknownOutcome

      const reconciled = await reconcileIrnStatus(testBusinessId, testInvoiceId);

      expect(reconciled).toBeNull();
    });
  });

  describe("Database helper functions", () => {
    it("checkExistingSuccessfulIrn returns null when no IRN", async () => {
      mockAuthPool.query.mockResolvedValueOnce({ rows: [] });
      const result = await checkExistingSuccessfulIrn(testBusinessId, testInvoiceId);
      expect(result).toBeNull();
    });

    it("checkExistingSuccessfulIrn returns IRN when found", async () => {
      mockAuthPool.query.mockResolvedValueOnce({
        rows: [{ irn: "abc123", ack_no: "1234567890", ack_dt: new Date().toISOString() }],
      });
      const result = await checkExistingSuccessfulIrn(testBusinessId, testInvoiceId);
      expect(result).toEqual({ irn: "abc123", ackNo: "1234567890", ackDt: expect.any(String) });
    });

    it("checkBlockingUnknownOutcome returns null when no blocking operation", async () => {
      mockAuthPool.query.mockResolvedValueOnce({ rows: [] });
      const result = await checkBlockingUnknownOutcome(testBusinessId, testInvoiceId);
      expect(result).toBeNull();
    });

    it("checkBlockingUnknownOutcome returns operation when found", async () => {
      const now = new Date().toISOString();
      mockAuthPool.query.mockResolvedValueOnce({
        rows: [{
          id: "op-1",
          business_id: testBusinessId,
          provider_config_id: null,
          operation_type: "IRN_GENERATE",
          provider_name: "SIMULATION",
          request_id: "req-1",
          request_payload: { invoiceId: testInvoiceId },
          response_payload: { error: "timeout" },
          status: "UNKNOWN_OUTCOME",
          error_message: "Timeout",
          http_status: 504,
          duration_ms: 30000,
          created_at: now,
        }],
      });
      const result = await checkBlockingUnknownOutcome(testBusinessId, testInvoiceId);
      expect(result).toBeDefined();
      expect(result!.status).toBe("UNKNOWN_OUTCOME");
    });

    it("getActiveIrnProvider returns null when no provider", async () => {
      mockAuthPool.query.mockResolvedValueOnce({ rows: [] });
      const result = await getActiveIrnProvider(testBusinessId);
      expect(result).toBeNull();
    });

    it("getActiveIrnProvider returns provider when found", async () => {
      mockAuthPool.query.mockResolvedValueOnce({
        rows: [{
          id: "prov-1",
          business_id: testBusinessId,
          provider_type: "IRN",
          provider_name: "SIMULATION",
          host: null,
          api_version: "v1",
          client_id: "client-1",
          status: "ACTIVE",
          config_metadata: {},
        }],
      });
      const result = await getActiveIrnProvider(testBusinessId);
      expect(result).toBeDefined();
      expect(result!.provider_name).toBe("SIMULATION");
    });

    it("persistIrnOperation calls database with correct parameters", async () => {
      mockAuthPool.query.mockResolvedValueOnce({ rows: [] });
      await persistIrnOperation(
        testBusinessId,
        null,
        "req-1",
        { test: "payload" },
        { test: "response" },
        "SUCCESS",
        null,
        200,
        100,
      );
      expect(mockAuthPool.query).toHaveBeenCalledWith(
        expect.stringContaining("INSERT INTO finos.gst_operations"),
        expect.arrayContaining([
          testBusinessId,
          null,
          "SIMULATION",
          "req-1",
          { test: "payload" },
          { test: "response" },
          "SUCCESS",
          null,
          200,
          100,
        ]),
      );
    });
  });
});