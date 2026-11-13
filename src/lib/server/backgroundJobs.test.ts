import { beforeEach, describe, expect, it, vi } from "vitest";
import { Decimal, MemoryStore, Money } from "@finos/domain";
import type { Invoice as DomainInvoice, Party as DomainParty } from "@finos/domain";
import {
  executeInvoicePdfJob,
  getJobArtifact,
  getJobStatus,
  JOB_KINDS,
  JobConflictError,
  JobFencedOutError,
  JobNotFoundError,
  jobEventType,
  jobKindForEventType,
  jobProducerPermission,
  jobReadPermission,
  queueInvoicePdfJob,
  persistJobArtifact,
  JobArtifactTooLargeError,
} from "./backgroundJobs";
import type { PoolClient } from "pg";

it("rejects oversized artifacts before any database call", async () => {
  const query = vi.fn();
  await expect(persistJobArtifact({ query } as unknown as PoolClient, {
    businessId: "test", jobId: "test", claimToken: "test", contentType: "application/json",
    byteSize: 10 * 1024 * 1024 + 1, data: Buffer.alloc(1), filename: "test.json",
  })).rejects.toBeInstanceOf(JobArtifactTooLargeError);
  expect(query).not.toHaveBeenCalled();
});
import { InputError } from "./commands";
import * as invoicePdf from "./invoicePdf";
import { invalidateAllWorkspaces } from "./workspace";

const mockPgClient = vi.hoisted(() => ({
  query: vi.fn(),
  release: vi.fn(),
}));

const mockDb = vi.hoisted(() => ({
  withBusiness: vi.fn(async (_businessId: string, fn: (client: typeof mockPgClient) => Promise<unknown>) => {
    return fn(mockPgClient);
  }),
}));

const mockRepo = vi.hoisted(() => ({
  getVersion: vi.fn(),
  hydrate: vi.fn(),
  loadSnapshot: vi.fn(),
  persist: vi.fn(),
}));

vi.mock("./pg", () => ({
  pg: () => mockDb,
  workspaceRepo: () => mockRepo,
}));

vi.mock("./authDb", () => ({
  authPool: () => ({
    query: vi.fn().mockResolvedValue({ rows: [{ upi_id: "merchant@okaxis" }] }),
  }),
}));

const mockBusinessView = vi.hoisted(() => ({
  id: "biz-1",
  name: "Acme Corp",
  legalName: "Acme Private Limited",
  gstin: "27AABCU9603R1ZX",
  state: "Maharashtra",
  stateCode: "27",
  placeOfSupply: "27-Maharashtra",
  upiId: "merchant@okaxis",
}));

vi.mock("./auth", () => ({
  loadBusinessView: async () => mockBusinessView,
}));

function createFixtureInvoice(businessId: string, id: string, partyId: string): DomainInvoice {
  return {
    id,
    businessId,
    seriesId: "series-1",
    number: "INV-2026-001",
    status: "POSTED",
    version: 1,
    buyerPartyId: partyId,
    buyerSnapshot: {
      partyId,
      name: "Customer One",
      gstin: "27AABCT1234Q1Z1",
      stateCode: "27",
      addressLines: ["Marine Drive", "Mumbai"],
    },
    placeOfSupply: "27-Maharashtra",
    supplyType: "INTRASTATE",
    invoiceDate: "2026-11-01",
    dueDate: "2026-11-30",
    notes: "Payment due within 30 days",
    lines: [
      {
        id: "line-1",
        itemId: "item-1",
        description: "Consulting Services",
        hsn: "998311",
        quantity: Decimal.one(),
        unit: "NOS",
        unitPrice: Decimal.fromInt(1000),
        discountRate: Decimal.zero(),
        taxableValue: Money.fromPaise(BigInt(100000)),
        taxLines: [
          { component: "CGST", rate: Decimal.fromString("0.09"), amount: Money.fromPaise(BigInt(9000)) },
          { component: "SGST", rate: Decimal.fromString("0.09"), amount: Money.fromPaise(BigInt(9000)) },
        ],
        taxAmount: Money.fromPaise(BigInt(18000)),
        lineTotal: Money.fromPaise(BigInt(118000)),
        cogs: Money.zero(),
      },
    ],
    totals: {
      taxable: Money.fromPaise(BigInt(100000)),
      tax: Money.fromPaise(BigInt(18000)),
      total: Money.fromPaise(BigInt(118000)),
    },
    journalIds: [],
    createdAt: "2026-11-01T00:00:00Z",
  };
}

function createFixtureParty(id: string): DomainParty {
  return {
    id,
    businessId: "biz-1",
    name: "Customer One",
    kind: "CUSTOMER",
    gstin: "27AABCT1234Q1Z1",
    phone: "9876543210",
    email: "customer@example.com",
    addresses: [
      {
        line1: "Marine Drive",
        city: "Mumbai",
        stateCode: "27",
        pincode: "400001",
      },
    ],
    creditDays: 30,
    active: true,
    version: 1,
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
  };
}

describe("backgroundJobs", () => {
  beforeEach(() => {
    invalidateAllWorkspaces();
    vi.resetAllMocks();
    mockRepo.loadSnapshot.mockImplementation(async () => ({
      version: await mockRepo.getVersion(),
      profile: mockBusinessView,
      state: await mockRepo.hydrate(),
    }));
  });

  describe("job kind mappings", () => {
    it("round-trips every served kind through its outbox event type", () => {
      const eventTypes = JOB_KINDS.map(jobEventType);
      expect(new Set(eventTypes).size).toBe(JOB_KINDS.length);
      expect(jobEventType("GST_SNAPSHOT")).toBe("worker.gst.snapshot");
      for (const kind of JOB_KINDS) {
        expect(jobKindForEventType(jobEventType(kind))).toBe(kind);
      }
      expect(jobKindForEventType("worker.unknown")).toBeNull();
    });

    it("maps read permissions without cross-kind fallthrough", () => {
      expect(jobReadPermission("INVOICE_PDF")).toBe("sales.view");
      expect(jobReadPermission("REMINDER")).toBe("collect.view");
      expect(jobReadPermission("GST_SNAPSHOT")).toBe("gst.view");
      expect(new Set(JOB_KINDS.map(jobReadPermission)).size).toBe(JOB_KINDS.length);
    });

    it("maps producer permissions per kind", () => {
      expect(jobProducerPermission("INVOICE_PDF")).toBe("sales.draft");
      expect(jobProducerPermission("REMINDER")).toBe("collect.record");
      expect(jobProducerPermission("GST_SNAPSHOT")).toBe("gst.prepare");
    });
  });

  describe("queueInvoicePdfJob", () => {
    it("rejects missing invoice before queueing mutation", async () => {
      const store = new MemoryStore();
      mockRepo.getVersion.mockResolvedValue(BigInt(1));
      mockRepo.hydrate.mockResolvedValue(store.snapshot());

      await expect(
        queueInvoicePdfJob({
          businessId: "biz-1",
          invoiceId: "nonexistent-inv",
          idempotencyKey: "key-1",
          expectedVersion: BigInt(1),
          actorId: "user-1",
          body: { kind: "INVOICE_PDF", invoiceId: "nonexistent-inv" },
        }),
      ).rejects.toThrow(InputError);

      expect(mockRepo.persist).not.toHaveBeenCalled();
    });

    it("enqueues outbox message with eventType 'worker.invoice.pdf' and actor/time only", async () => {
      const store = new MemoryStore();
      const party = createFixtureParty("party-1");
      const inv = createFixtureInvoice("biz-1", "inv-1", "party-1");
      store.insertParty(party);
      store.insertInvoice(inv);

      mockRepo.getVersion.mockResolvedValue(BigInt(1));
      mockRepo.hydrate.mockResolvedValue(store.snapshot());
      mockRepo.persist.mockImplementation(async () => {
        return BigInt(2);
      });

      const result = await queueInvoicePdfJob({
        businessId: "biz-1",
        invoiceId: "inv-1",
        idempotencyKey: "key-2",
        expectedVersion: BigInt(1),
        actorId: "user-1",
        body: {
          kind: "INVOICE_PDF",
          invoiceId: "inv-1",
          // Untrusted financial calculations sent by client must not be stored
          clientTotalPaise: 9999999,
        },
      });

      expect(result.data.status).toBe("queued");
      expect(result.data.invoiceId).toBe("inv-1");
      expect(result.data.kind).toBe("INVOICE_PDF");
      expect(result.replayed).toBe(false);
      expect(mockRepo.persist).toHaveBeenCalledOnce();

      // Check persisted outbox event in changes
      const call = mockRepo.persist.mock.calls[0];
      const changes = Array.isArray(call[2]) ? call[2] : call[0];
      const outboxChange = Array.isArray(changes) ? changes.find((c: any) => c.op === "outbox_insert") : undefined;
      expect(outboxChange).toBeDefined();
      const outboxMsg = (outboxChange as any).record;
      expect(outboxMsg.eventType).toBe("worker.invoice.pdf");
      expect(outboxMsg.aggregateType).toBe("invoice");
      expect(outboxMsg.aggregateId).toBe("inv-1");
      expect(outboxMsg.payload).toEqual({
        actorId: "user-1",
        queuedAt: expect.any(String),
      });
      // Untrusted client data was NOT stored in outbox
      expect(outboxMsg.payload).not.toHaveProperty("clientTotalPaise");
    });

    it("replays idempotency key without duplicate outbox writes", async () => {
      const store = new MemoryStore();
      const party = createFixtureParty("party-1");
      const inv = createFixtureInvoice("biz-1", "inv-1", "party-1");
      store.insertParty(party);
      store.insertInvoice(inv);

      mockRepo.getVersion.mockResolvedValue(BigInt(1));
      mockRepo.hydrate.mockResolvedValue(store.snapshot());
      mockRepo.persist.mockResolvedValue(BigInt(2));

      const first = await queueInvoicePdfJob({
        businessId: "biz-1",
        invoiceId: "inv-1",
        idempotencyKey: "key-replay",
        expectedVersion: BigInt(1),
        actorId: "user-1",
        body: { kind: "INVOICE_PDF", invoiceId: "inv-1" },
      });
      expect(first.replayed).toBe(false);
      expect(mockRepo.persist).toHaveBeenCalledTimes(1);

      mockRepo.getVersion.mockResolvedValue(BigInt(2));
      const second = await queueInvoicePdfJob({
        businessId: "biz-1",
        invoiceId: "inv-1",
        idempotencyKey: "key-replay",
        expectedVersion: BigInt(1),
        actorId: "user-1",
        body: { kind: "INVOICE_PDF", invoiceId: "inv-1" },
      });

      expect(second.replayed).toBe(true);
      expect(second.data.jobId).toBe(first.data.jobId);
      expect(mockRepo.persist).toHaveBeenCalledTimes(1);
    });
  });

  describe("getJobStatus", () => {
    it("returns null if outbox message does not exist", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });

      const status = await getJobStatus("biz-1", "job-missing");
      expect(status).toBeNull();
    });

    it("returns honest status and masks internal tokens", async () => {
      // Outbox query
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            id: "job-1",
            aggregate_type: "invoice",
            aggregate_id: "inv-1",
            event_type: "worker.invoice.pdf",
            created_at: new Date("2026-11-01T10:00:00Z"),
          },
        ],
      });
      // Outbox delivery query
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            status: "RUNNING",
            attempts: 1,
            max_attempts: 5,
            lease_until: new Date(Date.now() + 60000), // unexpired
            last_error_code: null,
            updated_at: new Date("2026-11-01T10:01:00Z"),
          },
        ],
      });
      // Worker artifacts query
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });

      const job = await getJobStatus("biz-1", "job-1");
      expect(job).not.toBeNull();
      expect(job?.businessId).toBe("biz-1");
      expect(job?.status).toBe("running");
      expect(job?.artifactAvailable).toBe(false);
      expect(job).not.toHaveProperty("claim_token");
      expect(job).not.toHaveProperty("claimToken");
    });

    it.each([[1, "failed"], [5, "dead"]] as const)("reports expired attempt %i as %s", async (attempts, status) => {
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            id: "job-expired",
            aggregate_type: "invoice",
            aggregate_id: "inv-1",
            event_type: "worker.invoice.pdf",
            created_at: new Date("2026-11-01T10:00:00Z"),
          },
        ],
      });
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            status: "RUNNING",
            attempts,
            max_attempts: 5,
            lease_until: new Date(Date.now() - 5000), // EXPIRED
            last_error_code: null,
            updated_at: new Date("2026-11-01T10:01:00Z"),
          },
        ],
      });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });

      const job = await getJobStatus("biz-1", "job-expired");
      expect(job?.status).toBe(status);
    });

    it("reports artifactAvailable true when artifact is present, separate from delivery status", async () => {
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            id: "job-completed",
            aggregate_type: "invoice",
            aggregate_id: "inv-1",
            event_type: "worker.invoice.pdf",
            created_at: new Date("2026-11-01T10:00:00Z"),
          },
        ],
      });
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            status: "DONE",
            attempts: 1,
            max_attempts: 5,
            lease_until: null,
            last_error_code: null,
            updated_at: new Date("2026-11-01T10:02:00Z"),
          },
        ],
      });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] });

      const job = await getJobStatus("biz-1", "job-completed");
      expect(job?.status).toBe("completed");
      expect(job?.artifactAvailable).toBe(true);
    });

    it("maps worker.reminder.send outbox events to kind REMINDER", async () => {
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            id: "job-rem-1",
            aggregate_type: "invoice",
            aggregate_id: "inv-1",
            event_type: "worker.reminder.send",
            created_at: new Date("2026-11-01T10:00:00Z"),
          },
        ],
      });
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            status: "DONE",
            attempts: 1,
            max_attempts: 5,
            lease_until: null,
            last_error_code: null,
            updated_at: new Date("2026-11-01T10:02:00Z"),
          },
        ],
      });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] });

      const job = await getJobStatus("biz-1", "job-rem-1");
      expect(job?.kind).toBe("REMINDER");
      expect(job?.status).toBe("completed");
      expect(job).not.toHaveProperty("claim_token");
    });

    it("maps worker.gst.snapshot outbox events to kind GST_SNAPSHOT and never exposes tokens", async () => {
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            id: "job-gst-1",
            aggregate_type: "gst_snapshot",
            aggregate_id: "GSTR3B:2026-11-01:2026-11-30",
            event_type: "worker.gst.snapshot",
            created_at: new Date("2026-11-01T10:00:00Z"),
          },
        ],
      });
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            status: "DONE",
            attempts: 1,
            max_attempts: 5,
            lease_until: null,
            last_error_code: null,
            updated_at: new Date("2026-11-01T10:02:00Z"),
          },
        ],
      });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{}] });

      const job = await getJobStatus("biz-1", "job-gst-1");
      expect(job?.kind).toBe("GST_SNAPSHOT");
      expect(job?.status).toBe("completed");
      expect(job?.artifactAvailable).toBe(true);
      expect(job).not.toHaveProperty("claim_token");
      expect(job).not.toHaveProperty("claimToken");

      // The served-event filter must include the GST event, so GST metadata is
      // available only to callers that pass the gst.view read check.
      const outboxParams = mockPgClient.query.mock.calls[0][1] as unknown[];
      expect(outboxParams[2]).toContain("worker.gst.snapshot");
    });

    it("returns null for outbox event types this API does not serve", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });

      const job = await getJobStatus("biz-1", "job-gst");
      expect(job).toBeNull();
    });
  });

  describe("getJobArtifact", () => {
    it("returns null if artifact does not exist", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });

      const artifact = await getJobArtifact("biz-1", "missing-job");
      expect(artifact).toBeNull();
    });

    it("returns binary Buffer and content type for existing artifact", async () => {
      const fakePdf = Buffer.from("%PDF-1.4 test invoice");
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            content_type: "application/pdf",
            byte_size: fakePdf.byteLength,
            artifact_data: fakePdf,
            filename: "INV-001.pdf",
            created_at: new Date(),
          },
        ],
      });

      const artifact = await getJobArtifact("biz-1", "job-pdf");
      expect(artifact).not.toBeNull();
      expect(artifact?.contentType).toBe("application/pdf");
      expect(artifact?.byteSize).toBe(fakePdf.byteLength);
      expect(artifact?.data.toString()).toBe("%PDF-1.4 test invoice");
      expect(artifact?.filename).toBe("INV-001.pdf");
    });
  });

  describe("persistJobArtifact fallback fencing", () => {
    const claimToken = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
    const options = {
      businessId: "biz-1",
      jobId: "job-1",
      claimToken,
      contentType: "application/pdf",
      byteSize: 4,
      data: Buffer.from("%PDF"),
      filename: "INV-2026-001.pdf",
    };

    it("throws FENCED_OUT instead of reusing the winner's artifact when the claim token was superseded", async () => {
      const query = vi.fn()
        .mockResolvedValueOnce({ rowCount: 0, rows: [] })
        // Fencing predicate excludes a superseded token, so no row is visible.
        .mockResolvedValueOnce({ rows: [] });

      await expect(
        persistJobArtifact({ query } as unknown as PoolClient, options),
      ).rejects.toBeInstanceOf(JobFencedOutError);
      expect(String(query.mock.calls[1][0])).toContain("d.claim_token = $3");
      expect(String(query.mock.calls[1][0])).toContain("d.lease_until > clock_timestamp()");
    });

    it("reuses the stored artifact only for the current unexpired RUNNING claimant", async () => {
      const query = vi.fn()
        .mockResolvedValueOnce({ rowCount: 0, rows: [] })
        .mockResolvedValueOnce({ rows: [{ byte_size: "4", filename: "INV-2026-001.pdf" }] });

      await expect(
        persistJobArtifact({ query } as unknown as PoolClient, options),
      ).resolves.toEqual({ reused: true, byteSize: 4, filename: "INV-2026-001.pdf" });
    });

    it("throws FENCED_OUT when the current claim has no readable stored artifact", async () => {
      const query = vi.fn()
        .mockResolvedValueOnce({ rowCount: 0, rows: [] })
        .mockResolvedValueOnce({ rows: [{ byte_size: null, filename: null }] });

      await expect(
        persistJobArtifact({ query } as unknown as PoolClient, options),
      ).rejects.toBeInstanceOf(JobFencedOutError);
    });
  });

  describe("executeInvoicePdfJob", () => {
    const claimToken = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";

    it("rejects invalid UUID claim token before DB access", async () => {
      await expect(
        executeInvoicePdfJob("biz-1", "job-1", "invalid-token"),
      ).rejects.toThrow(InputError);
      expect(mockDb.withBusiness).not.toHaveBeenCalled();
    });

    it("throws JobNotFoundError when job does not exist in outbox", async () => {
      // 1. Existing artifact check: empty
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      // 2. Outbox/delivery check: empty
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        executeInvoicePdfJob("biz-1", "job-unknown", claimToken),
      ).rejects.toThrow(JobNotFoundError);
    });

    it("throws JobConflictError when job is not in RUNNING status", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // no existing artifact
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            id: "job-1",
            status: "PENDING",
            claim_token: claimToken,
            lease_valid: true,
            event_type: "worker.invoice.pdf",
          },
        ],
      });

      await expect(
        executeInvoicePdfJob("biz-1", "job-1", claimToken),
      ).rejects.toThrow(JobConflictError);
    });

    it("throws JobFencedOutError when claim token does not match", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            id: "job-1",
            status: "RUNNING",
            claim_token: "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e", // different token
            lease_valid: true,
            event_type: "worker.invoice.pdf",
          },
        ],
      });

      await expect(
        executeInvoicePdfJob("biz-1", "job-1", claimToken),
      ).rejects.toThrow(JobFencedOutError);
    });

    it("throws JobFencedOutError when lease has expired", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            id: "job-1",
            status: "RUNNING",
            claim_token: claimToken,
            lease_valid: false, // EXPIRED
            event_type: "worker.invoice.pdf",
          },
        ],
      });

      await expect(
        executeInvoicePdfJob("biz-1", "job-1", claimToken),
      ).rejects.toThrow(JobFencedOutError);
    });

    it("does not let an existing artifact bypass the current claim token", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [{ byte_size: 100, filename: "invoice.pdf" }] });
      mockPgClient.query.mockResolvedValueOnce({ rows: [{ id: "job-1", status: "RUNNING", claim_token: "another-token", lease_valid: true, event_type: "worker.invoice.pdf" }] });
      await expect(executeInvoicePdfJob("biz-1", "job-1", claimToken)).rejects.toThrow(JobFencedOutError);
    });

    it("re-uses existing artifact idempotently if already completed", async () => {
      mockPgClient.query.mockResolvedValueOnce({
        rows: [{ byte_size: 12345, filename: "INV-2026-001.pdf" }],
      });
      mockPgClient.query.mockResolvedValueOnce({ rows: [{ id: "job-1", status: "RUNNING", claim_token: claimToken, lease_valid: true, event_type: "worker.invoice.pdf" }] });

      const outcome = await executeInvoicePdfJob("biz-1", "job-1", claimToken);
      expect(outcome.reused).toBe(true);
      expect(outcome.byteSize).toBe(12345);
      expect(outcome.filename).toBe("INV-2026-001.pdf");
      expect(outcome.status).toBe("completed");
    });

    it("classifies an oversized generated PDF as a permanent artifact-size error before persistence", async () => {
      const store = new MemoryStore();
      store.insertParty(createFixtureParty("party-1"));
      store.insertInvoice(createFixtureInvoice("biz-1", "inv-1", "party-1"));
      mockRepo.getVersion.mockResolvedValue(BigInt(1));
      mockRepo.hydrate.mockResolvedValue(store.snapshot());
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce({ rows: [{
        id: "job-1", aggregate_type: "invoice", aggregate_id: "inv-1",
        event_type: "worker.invoice.pdf", status: "RUNNING",
        claim_token: claimToken, lease_valid: true,
      }] });
      const render = vi.spyOn(invoicePdf, "buildInvoicePdf").mockResolvedValueOnce(Buffer.alloc(10 * 1024 * 1024 + 1));
      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // verified LIVE IRN artifacts
      try {
        await expect(executeInvoicePdfJob("biz-1", "job-1", claimToken)).rejects.toBeInstanceOf(JobArtifactTooLargeError);
        expect(mockPgClient.query).toHaveBeenCalledTimes(3);
      } finally {
        render.mockRestore();
      }
    });

    it("renders real PDF using buildInvoicePdf and persists artifact with atomic fence check", async () => {
      const store = new MemoryStore();
      const party = createFixtureParty("party-1");
      const inv = createFixtureInvoice("biz-1", "inv-1", "party-1");
      store.insertParty(party);
      store.insertInvoice(inv);

      mockRepo.getVersion.mockResolvedValue(BigInt(1));
      mockRepo.hydrate.mockResolvedValue(store.snapshot());

      // 1. Initial artifact check: none
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      // 2. Outbox/delivery fencing check: valid and running
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            id: "job-1",
            aggregate_type: "invoice",
            aggregate_id: "inv-1",
            event_type: "worker.invoice.pdf",
            status: "RUNNING",
            claim_token: claimToken,
            lease_valid: true,
          },
        ],
      });
      // 3. Attach verified LIVE IRN evidence through the tenant-scoped pool.
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      // 4. Insert artifact query: successfully inserted 1 row
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ job_id: "job-1" }] });

      const outcome = await executeInvoicePdfJob("biz-1", "job-1", claimToken);

      expect(outcome.status).toBe("completed");
      expect(outcome.reused).toBe(false);
      expect(outcome.filename).toBe("INV-2026-001.pdf");
      expect(outcome.byteSize).toBeGreaterThan(1000);

      // Verify that the insert query passed actual PDF bytes
      expect(String(mockPgClient.query.mock.calls[2][0])).toContain("finos.irn_artifacts");
      const insertCall = mockPgClient.query.mock.calls[3];
      const insertSql = String(insertCall[0]);
      expect(insertSql).toContain("INSERT INTO finos.worker_artifacts");
      expect(insertSql).toContain("d.status = 'RUNNING'");
      expect(insertSql).toContain("d.claim_token = $6");
      expect(insertSql).toContain("d.lease_until > clock_timestamp()");

      const pdfData = insertCall[1][3]; // 4th parameter ($4 is artifact_data)
      expect(Buffer.isBuffer(pdfData)).toBe(true);
      expect(pdfData.slice(0, 4).toString()).toBe("%PDF");
    });

    it("throws JobFencedOutError and does not persist artifact if lease expired during PDF generation", async () => {
      const store = new MemoryStore();
      const party = createFixtureParty("party-1");
      const inv = createFixtureInvoice("biz-1", "inv-1", "party-1");
      store.insertParty(party);
      store.insertInvoice(inv);

      mockRepo.getVersion.mockResolvedValue(BigInt(1));
      mockRepo.hydrate.mockResolvedValue(store.snapshot());

      // 1. Initial artifact check: none
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      // 2. Outbox/delivery fencing check: valid at first check
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          {
            id: "job-1",
            aggregate_type: "invoice",
            aggregate_id: "inv-1",
            event_type: "worker.invoice.pdf",
            status: "RUNNING",
            claim_token: claimToken,
            lease_valid: true,
          },
        ],
      });
      // 3. Attach verified LIVE IRN evidence.
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      // 4. Insert query: rowCount 0 because lease expired during generation
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
      // 4. Secondary check: no existing artifact
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        executeInvoicePdfJob("biz-1", "job-1", claimToken),
      ).rejects.toThrow(JobFencedOutError);
    });
  });
});
