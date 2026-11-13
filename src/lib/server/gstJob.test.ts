import { beforeEach, describe, expect, it, vi } from "vitest";
import { Decimal, MemoryStore, Money } from "@finos/domain";
import type { DocumentTaxFact, GstSnapshot, StoreChange } from "@finos/domain";
import {
  executeGstSnapshotJob,
  GST_SNAPSHOT_EXECUTION_OPERATION,
  queueGstSnapshotJob,
  validateGstSnapshotPeriod,
} from "./gstJob";
import {
  JobConflictError,
  JobFencedOutError,
  JobNotFoundError,
} from "./backgroundJobs";
import { InputError } from "./commands";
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

const mockState = vi.hoisted(() => ({
  version: BigInt(1),
  store: null as unknown as MemoryStore,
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
  authPool: () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) }),
}));

const mockBusinessView = vi.hoisted(() => ({
  id: "biz-1",
  name: "Acme Corp",
  legalName: "Acme Private Limited",
  gstin: "27AABCU9603R1ZX",
  state: "Maharashtra",
  stateCode: "27",
  placeOfSupply: "27-Maharashtra",
  upiId: "",
}));

vi.mock("./auth", () => ({
  loadBusinessView: async () => mockBusinessView,
}));

const claimToken = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const nextClaimToken = "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e";
const jobId = "c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f";

function createFixtureTaxFact(): DocumentTaxFact {
  return {
    businessId: "biz-1",
    documentType: "INVOICE",
    documentId: "inv-1",
    documentDate: "2026-11-05",
    ruleId: "rule-1",
    supplyType: "INTRASTATE",
    placeOfSupplyState: "27",
    partyGstin: "27AABCT1234Q1Z1",
    hsn: "998311",
    taxableValue: Money.fromPaise(BigInt(100000)),
    taxLines: [
      { component: "CGST", rate: Decimal.fromString("0.09"), amount: Money.fromPaise(BigInt(9000)) },
      { component: "SGST", rate: Decimal.fromString("0.09"), amount: Money.fromPaise(BigInt(9000)) },
    ],
  };
}

function queuedPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    snapshotKind: "GSTR3B",
    from: "2026-11-01",
    to: "2026-11-30",
    actorId: "user-1",
    queuedAt: "2026-11-01T10:00:00.000Z",
    ...overrides,
  };
}

function runningJobRow(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: jobId,
    aggregate_type: "gst_snapshot",
    aggregate_id: "GSTR3B:2026-11-01:2026-11-30",
    event_type: "worker.gst.snapshot",
    payload: queuedPayload(),
    status: "RUNNING",
    claim_token: claimToken,
    lease_valid: true,
    ...overrides,
  };
}

function applyChanges(changes: StoreChange[]): void {
  for (const change of changes) {
    switch (change.op) {
      case "outbox_insert":
        mockState.store.appendOutbox(change.record as never);
        break;
      case "gst_snapshot_insert":
        mockState.store.insertGstSnapshot(change.record as GstSnapshot);
        break;
      case "idempotency_put":
        mockState.store.putRecord(change.record as never);
        break;
      default:
        throw new Error(`Unexpected change in GST job test: ${change.op}`);
    }
  }
  // Applying changes through the public store records new changes; discard
  // them so the next runCommand starts from a clean change log.
  mockState.store.drainChanges();
}

describe("gstJob", () => {
  beforeEach(() => {
    invalidateAllWorkspaces();
    vi.resetAllMocks();
    mockState.store = new MemoryStore();
    mockState.version = BigInt(1);

    mockRepo.getVersion.mockImplementation(async () => mockState.version);
    mockRepo.hydrate.mockImplementation(async () => mockState.store.snapshot());
    mockRepo.loadSnapshot.mockImplementation(async () => ({
      version: mockState.version,
      profile: mockBusinessView,
      state: mockState.store.snapshot(),
    }));
    mockRepo.persist.mockImplementation(
      async (_businessId: string, expectedVersion: bigint, changes: StoreChange[]) => {
        if (expectedVersion !== mockState.version) {
          throw new Error(`unexpected version ${expectedVersion} (current ${mockState.version})`);
        }
        applyChanges(changes);
        mockState.version += BigInt(1);
        return mockState.version;
      },
    );
  });

  describe("validateGstSnapshotPeriod", () => {
    it("accepts an inclusive ordered range inside one calendar month", () => {
      expect(() => validateGstSnapshotPeriod("2026-11-01", "2026-11-30")).not.toThrow();
      expect(() => validateGstSnapshotPeriod("2026-11-15", "2026-11-15")).not.toThrow();
    });

    it("rejects malformed dates, reversed ranges and cross-month ranges", () => {
      expect(() => validateGstSnapshotPeriod("2026-11-31", "2026-12-01")).toThrow(InputError);
      expect(() => validateGstSnapshotPeriod("2026-11-30", "2026-11-01")).toThrow(/after/);
      expect(() => validateGstSnapshotPeriod("2026-11-01", "2026-12-01")).toThrow(/same calendar month/);
    });
  });

  describe("queueGstSnapshotJob", () => {
    it("rejects a cross-month period before writing an outbox row", async () => {
      await expect(
        queueGstSnapshotJob({
          businessId: "biz-1",
          snapshotKind: "GSTR3B",
          from: "2026-11-01",
          to: "2026-12-01",
          idempotencyKey: "gst-key-1",
          expectedVersion: BigInt(1),
          actorId: "user-1",
          body: { kind: "GST_SNAPSHOT", snapshotKind: "GSTR3B", from: "2026-11-01", to: "2026-12-01" },
        }),
      ).rejects.toThrow(InputError);

      expect(mockState.store.listOutbox("biz-1")).toHaveLength(0);
      expect(mockRepo.persist).not.toHaveBeenCalled();
    });

    it("queues worker.gst.snapshot with only kind, period and the authenticated actor", async () => {
      const result = await queueGstSnapshotJob({
        businessId: "biz-1",
        snapshotKind: "GSTR3B",
        from: "2026-11-01",
        to: "2026-11-30",
        idempotencyKey: "gst-key-2",
        expectedVersion: BigInt(1),
        actorId: "user-1",
        body: {
          kind: "GST_SNAPSHOT",
          snapshotKind: "GSTR3B",
          from: "2026-11-01",
          to: "2026-11-30",
          // Client-supplied values must never be trusted or stored.
          taxablePaise: 999999,
          documentIds: ["fake-doc"],
          review: true,
        },
      });

      expect(result.replayed).toBe(false);
      expect(result.data.kind).toBe("GST_SNAPSHOT");
      expect(result.data.snapshotKind).toBe("GSTR3B");
      expect(result.data.from).toBe("2026-11-01");
      expect(result.data.to).toBe("2026-11-30");
      expect(result.data).not.toHaveProperty("invoiceId");

      const outbox = mockState.store.listOutbox("biz-1");
      expect(outbox).toHaveLength(1);
      expect(outbox[0]!.eventType).toBe("worker.gst.snapshot");
      expect(outbox[0]!.aggregateType).toBe("gst_snapshot");
      expect(outbox[0]!.payload).toEqual({
        snapshotKind: "GSTR3B",
        from: "2026-11-01",
        to: "2026-11-30",
        actorId: "user-1",
        queuedAt: expect.any(String),
      });
      expect(outbox[0]!.payload).not.toHaveProperty("taxablePaise");
      expect(outbox[0]!.payload).not.toHaveProperty("documentIds");
      expect(outbox[0]!.payload).not.toHaveProperty("review");
    });

    it("replays the idempotency key without a second outbox row", async () => {
      const options = {
        businessId: "biz-1",
        snapshotKind: "GSTR1" as const,
        from: "2026-11-01",
        to: "2026-11-30",
        idempotencyKey: "gst-key-replay",
        expectedVersion: BigInt(1),
        actorId: "user-1",
        body: { kind: "GST_SNAPSHOT", snapshotKind: "GSTR1", from: "2026-11-01", to: "2026-11-30" },
      };

      const first = await queueGstSnapshotJob(options);
      const second = await queueGstSnapshotJob(options);

      expect(first.replayed).toBe(false);
      expect(second.replayed).toBe(true);
      expect(second.data.jobId).toBe(first.data.jobId);
      expect(mockState.store.listOutbox("biz-1")).toHaveLength(1);
      expect(mockRepo.persist).toHaveBeenCalledTimes(1);
    });
  });

  describe("executeGstSnapshotJob", () => {
    it("rejects an invalid claim token before any DB access", async () => {
      await expect(executeGstSnapshotJob("biz-1", jobId, "not-a-uuid")).rejects.toThrow(InputError);
      expect(mockDb.withBusiness).not.toHaveBeenCalled();
      expect(mockState.store.listGstSnapshots("biz-1")).toHaveLength(0);
    });

    it("does not compute a snapshot when the job is missing", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // no artifact
      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // no outbox/delivery

      await expect(executeGstSnapshotJob("biz-1", jobId, claimToken)).rejects.toThrow(JobNotFoundError);
      expect(mockState.store.listGstSnapshots("biz-1")).toHaveLength(0);
    });

    it("does not compute a snapshot for a non-RUNNING job", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce({
        rows: [runningJobRow({ status: "PENDING" })],
      });

      await expect(executeGstSnapshotJob("biz-1", jobId, claimToken)).rejects.toThrow(JobConflictError);
      expect(mockState.store.listGstSnapshots("biz-1")).toHaveLength(0);
    });

    it("does not compute a snapshot when the claim token is superseded", async () => {
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce({
        rows: [runningJobRow({ claim_token: nextClaimToken })],
      });

      await expect(executeGstSnapshotJob("biz-1", jobId, claimToken)).rejects.toThrow(JobFencedOutError);
      expect(mockState.store.listGstSnapshots("biz-1")).toHaveLength(0);
    });

    it("reuses an existing artifact only after the current claim validates", async () => {
      mockPgClient.query.mockResolvedValueOnce({
        rows: [{ byte_size: 512, filename: "gst-GSTR3B-2026-11.json" }],
      });
      mockPgClient.query.mockResolvedValueOnce({ rows: [runningJobRow()] });

      const result = await executeGstSnapshotJob("biz-1", jobId, claimToken);
      expect(result.reused).toBe(true);
      expect(result.byteSize).toBe(512);
      expect(result.filename).toBe("gst-GSTR3B-2026-11.json");
      expect(mockState.store.listGstSnapshots("biz-1")).toHaveLength(0);
    });

    it("creates a PREPARED snapshot from current workspace facts and writes honest artifact metadata", async () => {
      mockState.store.insertTaxFact(createFixtureTaxFact());
      mockState.store.drainChanges();

      mockPgClient.query.mockResolvedValueOnce({ rows: [] }); // no artifact
      mockPgClient.query.mockResolvedValueOnce({
        rows: [
          runningJobRow({
            // Even a tampered payload cannot review or file the snapshot.
            payload: queuedPayload({
              snapshotKind: "GSTR1",
              review: true,
              clientTaxablePaise: 999999,
            }),
          }),
        ],
      });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ job_id: jobId }] });

      const result = await executeGstSnapshotJob("biz-1", jobId, claimToken);

      expect(result.status).toBe("completed");
      expect(result.reused).toBe(false);
      expect(result.snapshotId).toBeTruthy();
      expect(result.filename).toBe(`gst-GSTR1-2026-11-${result.snapshotId}.json`);

      const snapshots = mockState.store.listGstSnapshots("biz-1");
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]!.id).toBe(result.snapshotId);
      expect(snapshots[0]!.status).toBe("PREPARED");
      expect(snapshots[0]!.generatedBy).toBe("user-1");
      expect(snapshots[0]!.reviewedAt).toBeUndefined();

      const idempotency = mockState.store.getRecord(
        "biz-1",
        GST_SNAPSHOT_EXECUTION_OPERATION,
        jobId,
      );
      expect(idempotency).toBeDefined();
      expect((idempotency!.response as { snapshot: GstSnapshot }).snapshot.id).toBe(result.snapshotId);

      const insertCall = mockPgClient.query.mock.calls[2]!;
      const artifactBuffer = insertCall[1][3] as Buffer;
      expect(Buffer.isBuffer(artifactBuffer)).toBe(true);
      const artifact = JSON.parse(artifactBuffer.toString("utf8")) as Record<string, unknown>;

      expect(artifact.snapshotId).toBe(result.snapshotId);
      expect(artifact.id).toBe(result.snapshotId);
      expect(artifact.kind).toBe("GSTR1");
      expect(artifact.status).toBe("PREPARED");
      expect(artifact.reviewedAt).toBeUndefined();
      expect(artifact.generatedBy).toBe("user-1");
      expect(artifact.documentIds).toEqual(["inv-1"]);

      // Exact decimal strings, never JSON numbers, for paise precision.
      expect(artifact.taxableValue).toBe("1000.00");
      expect(artifact.taxAmount).toBe("180.00");
      expect(artifact.netTaxPayable).toBe("180.00");
      expect(typeof artifact.taxableValue).toBe("string");

      expect(artifact.preparation).toEqual({
        status: "PREPARED",
        prepared: true,
        reviewed: false,
        filed: false,
        note: expect.stringContaining("Not reviewed or filed"),
      });
      expect(artifact).not.toHaveProperty("clientTaxablePaise");
    });

    it("reuses the same snapshot after losing the lease and never duplicates it", async () => {
      mockState.store.insertTaxFact(createFixtureTaxFact());
      mockState.store.drainChanges();

      // First claim: snapshot commits, then artifact persistence is fenced out.
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce({ rows: [runningJobRow()] });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });

      await expect(executeGstSnapshotJob("biz-1", jobId, claimToken)).rejects.toThrow(JobFencedOutError);

      const afterFirst = mockState.store.listGstSnapshots("biz-1");
      expect(afterFirst).toHaveLength(1);
      const committedId = afterFirst[0]!.id;

      // New claim for the same job: idempotency replay must reuse that snapshot.
      mockPgClient.query.mockResolvedValueOnce({ rows: [] });
      mockPgClient.query.mockResolvedValueOnce({
        rows: [runningJobRow({ claim_token: nextClaimToken })],
      });
      mockPgClient.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ job_id: jobId }] });

      const recovered = await executeGstSnapshotJob("biz-1", jobId, nextClaimToken);

      expect(recovered.snapshotId).toBe(committedId);
      expect(recovered.reused).toBe(false);
      expect(mockState.store.listGstSnapshots("biz-1")).toHaveLength(1);
      expect(
        mockState.store.getRecord("biz-1", GST_SNAPSHOT_EXECUTION_OPERATION, jobId),
      ).toBeDefined();

      const insertCall = mockPgClient.query.mock.calls[6]!;
      const artifact = JSON.parse((insertCall[1][3] as Buffer).toString("utf8")) as Record<string, unknown>;
      expect(artifact.snapshotId).toBe(committedId);
      expect(artifact.status).toBe("PREPARED");
    });
  });
});
