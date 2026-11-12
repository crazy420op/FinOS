import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as queueJobRoute } from "./route";
import { GET as getJobRoute } from "./[id]/route";
import { GET as getArtifactRoute } from "./[id]/artifact/route";
import { POST as executeJobRoute } from "./[id]/execute/route";
import { AuthError } from "@/lib/server/auth";

let authShouldThrow = false;
let authErrorMessage = "Unauthorized";

const mockAuthContext = vi.hoisted(() => ({
  businessId: "biz-test",
  business: { id: "biz-test", name: "Test Business" },
  auth: {
    userId: "user-1",
    role: "OWNER",
    view: {
      permissions: [
        "dashboard.view",
        "sales.view",
        "sales.draft",
        "collect.view",
        "collect.record",
        "gst.view",
        "gst.prepare",
      ] as string[],
    },
  },
}));

function setAuthPermissions(permissions: string[], role = "STAFF"): void {
  mockAuthContext.auth.role = role;
  mockAuthContext.auth.view.permissions = permissions;
}

vi.mock("../_lib", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../_lib")>();
  return {
    ...actual,
    requireApiOrSession: async (_req: Request, _permission?: string) => {
      if (authShouldThrow) {
        throw new AuthError(401, "UNAUTHENTICATED", authErrorMessage);
      }
      return mockAuthContext;
    },
  };
});

vi.mock("@/lib/server/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/auth")>();
  return {
    ...actual,
    authenticateApiKey: vi.fn().mockResolvedValue({ businessId: "biz-test", keyId: "key-1" }),
  };
});

const mockBackgroundJobs = vi.hoisted(() => ({
  queueInvoicePdfJob: vi.fn(),
  getJobStatus: vi.fn(),
  getJobArtifact: vi.fn(),
  executeInvoicePdfJob: vi.fn(),
}));

vi.mock("@/lib/server/backgroundJobs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/backgroundJobs")>();
  return {
    ...actual,
    queueInvoicePdfJob: mockBackgroundJobs.queueInvoicePdfJob,
    getJobStatus: mockBackgroundJobs.getJobStatus,
    getJobArtifact: mockBackgroundJobs.getJobArtifact,
    executeInvoicePdfJob: mockBackgroundJobs.executeInvoicePdfJob,
  };
});

const mockReminderJobs = vi.hoisted(() => ({
  queueReminderJob: vi.fn(),
  executeReminderJob: vi.fn(),
}));

vi.mock("@/lib/server/reminderJob", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/reminderJob")>();
  return {
    ...actual,
    queueReminderJob: mockReminderJobs.queueReminderJob,
    executeReminderJob: mockReminderJobs.executeReminderJob,
  };
});

const mockGstJobs = vi.hoisted(() => ({
  queueGstSnapshotJob: vi.fn(),
  executeGstSnapshotJob: vi.fn(),
}));

vi.mock("@/lib/server/gstJob", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/gstJob")>();
  return {
    ...actual,
    queueGstSnapshotJob: mockGstJobs.queueGstSnapshotJob,
    executeGstSnapshotJob: mockGstJobs.executeGstSnapshotJob,
  };
});

describe("Jobs API routes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authShouldThrow = false;
    authErrorMessage = "Unauthorized";
    setAuthPermissions(
      [
        "dashboard.view",
        "sales.view",
        "sales.draft",
        "collect.view",
        "collect.record",
        "gst.view",
        "gst.prepare",
      ],
      "OWNER",
    );
  });

  describe("POST /api/v1/jobs (Queue)", () => {
    const validHeaders = {
      "Content-Type": "application/json",
      "x-workspace-version": "1",
      "idempotency-key": "idemp-key-1",
    };

    it("verifies authentication before any processing", async () => {
      authShouldThrow = true;
      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({ kind: "INVOICE_PDF", invoiceId: "inv-1" }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(401);
      expect(mockBackgroundJobs.queueInvoicePdfJob).not.toHaveBeenCalled();
      expect(mockReminderJobs.queueReminderJob).not.toHaveBeenCalled();
    });

    it("rejects missing idempotency key with HTTP 400", async () => {
      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-workspace-version": "1" },
        body: JSON.stringify({ kind: "INVOICE_PDF", invoiceId: "inv-1" }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error.message).toContain("Idempotency-Key");
      expect(mockBackgroundJobs.queueInvoicePdfJob).not.toHaveBeenCalled();
    });

    it("rejects missing expected version with HTTP 428 Precondition Required", async () => {
      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "idempotency-key": "idemp-key-1" },
        body: JSON.stringify({ kind: "INVOICE_PDF", invoiceId: "inv-1" }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(428);
      expect(mockBackgroundJobs.queueInvoicePdfJob).not.toHaveBeenCalled();
    });

    it("rejects an unknown job kind", async () => {
      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({ kind: "GST_FILING", invoiceId: "inv-1" }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error.message).toContain("INVOICE_PDF");
      expect(json.error.message).toContain("GST_SNAPSHOT");
      expect(mockBackgroundJobs.queueInvoicePdfJob).not.toHaveBeenCalled();
      expect(mockReminderJobs.queueReminderJob).not.toHaveBeenCalled();
      expect(mockGstJobs.queueGstSnapshotJob).not.toHaveBeenCalled();
    });

    it("queues INVOICE_PDF via queueInvoicePdfJob and returns HTTP 202", async () => {
      mockBackgroundJobs.queueInvoicePdfJob.mockResolvedValueOnce({
        data: {
          jobId: "job-new-123",
          kind: "INVOICE_PDF",
          status: "queued",
          invoiceId: "inv-1",
          createdAt: "2026-11-01T12:00:00Z",
        },
        version: "2",
        replayed: false,
      });

      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({ kind: "INVOICE_PDF", invoiceId: "inv-1" }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(202);
      const json = await res.json();
      expect(json.data.jobId).toBe("job-new-123");
      expect(json.data.kind).toBe("INVOICE_PDF");
      expect(json.meta.replayed).toBe(false);
      expect(json.meta.version).toBe("2");
    });

    it("returns HTTP 202 with replayed true on idempotent replay", async () => {
      mockBackgroundJobs.queueInvoicePdfJob.mockResolvedValueOnce({
        data: {
          jobId: "job-new-123",
          kind: "INVOICE_PDF",
          status: "queued",
          invoiceId: "inv-1",
          createdAt: "2026-11-01T12:00:00Z",
        },
        version: "2",
        replayed: true,
      });

      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({ kind: "INVOICE_PDF", invoiceId: "inv-1" }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(202);
      const json = await res.json();
      expect(json.meta.replayed).toBe(true);
      expect(json.data.jobId).toBe("job-new-123");
    });

    it("queues REMINDER via queueReminderJob with client channel and returns HTTP 202", async () => {
      mockReminderJobs.queueReminderJob.mockResolvedValueOnce({
        data: {
          jobId: "job-rem-1",
          kind: "REMINDER",
          status: "queued",
          invoiceId: "inv-1",
          createdAt: "2026-11-01T12:00:00Z",
        },
        version: "3",
        replayed: false,
      });

      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({
          kind: "REMINDER",
          invoiceId: "inv-1",
          channel: "WHATSAPP",
          // Untrusted client-supplied financial values must never reach the job
          balancePaise: 1,
          message: "pay me now",
          recipientPhone: "9999999999",
        }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(202);
      const json = await res.json();
      expect(json.data.kind).toBe("REMINDER");

      expect(mockReminderJobs.queueReminderJob).toHaveBeenCalledTimes(1);
      const call = mockReminderJobs.queueReminderJob.mock.calls[0][0];
      expect(call.businessId).toBe("biz-test");
      expect(call.invoiceId).toBe("inv-1");
      expect(call.channel).toBe("WHATSAPP");
      expect(call.actorId).toBe("user-1");
      // Route never forwards message text or recipients
      expect(call.body).toEqual(
        expect.objectContaining({ kind: "REMINDER", invoiceId: "inv-1", channel: "WHATSAPP" }),
      );
    });

    it("rejects REMINDER without a channel with HTTP 400", async () => {
      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({ kind: "REMINDER", invoiceId: "inv-1" }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(400);
      expect(mockReminderJobs.queueReminderJob).not.toHaveBeenCalled();
    });

    it("requires collect.record permission for REMINDER jobs", async () => {
      setAuthPermissions(["dashboard.view", "sales.view", "sales.draft"], "STAFF");

      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({ kind: "REMINDER", invoiceId: "inv-1", channel: "SMS" }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(403);
      expect(mockReminderJobs.queueReminderJob).not.toHaveBeenCalled();
    });

    it("requires sales.draft permission for INVOICE_PDF jobs", async () => {
      setAuthPermissions(["dashboard.view", "collect.view", "collect.record"], "STAFF");

      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({ kind: "INVOICE_PDF", invoiceId: "inv-1" }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(403);
      expect(mockBackgroundJobs.queueInvoicePdfJob).not.toHaveBeenCalled();
    });

    it("queues GST_SNAPSHOT by period without requiring invoiceId", async () => {
      mockGstJobs.queueGstSnapshotJob.mockResolvedValueOnce({
        data: {
          jobId: "job-gst-1",
          kind: "GST_SNAPSHOT",
          status: "queued",
          snapshotKind: "GSTR3B",
          from: "2026-11-01",
          to: "2026-11-30",
          createdAt: "2026-11-01T12:00:00Z",
        },
        version: "4",
        replayed: false,
      });

      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({
          kind: "GST_SNAPSHOT",
          snapshotKind: "GSTR3B",
          from: "2026-11-01",
          to: "2026-11-30",
          // Client financial values and review requests are not forwarded.
          taxablePaise: 999999,
          review: true,
        }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(202);
      const json = await res.json();
      expect(json.data.kind).toBe("GST_SNAPSHOT");
      expect(json.data.snapshotKind).toBe("GSTR3B");

      expect(mockGstJobs.queueGstSnapshotJob).toHaveBeenCalledTimes(1);
      const call = mockGstJobs.queueGstSnapshotJob.mock.calls[0][0];
      expect(call.businessId).toBe("biz-test");
      expect(call.snapshotKind).toBe("GSTR3B");
      expect(call.from).toBe("2026-11-01");
      expect(call.to).toBe("2026-11-30");
      expect(call.actorId).toBe("user-1");
      expect(call).not.toHaveProperty("invoiceId");
      expect(mockBackgroundJobs.queueInvoicePdfJob).not.toHaveBeenCalled();
      expect(mockReminderJobs.queueReminderJob).not.toHaveBeenCalled();
    });

    it("requires gst.prepare permission for GST_SNAPSHOT jobs", async () => {
      setAuthPermissions(["dashboard.view", "sales.view", "sales.draft", "collect.view", "collect.record"], "STAFF");

      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({
          kind: "GST_SNAPSHOT",
          snapshotKind: "GSTR1",
          from: "2026-11-01",
          to: "2026-11-30",
        }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(403);
      expect(mockGstJobs.queueGstSnapshotJob).not.toHaveBeenCalled();
    });

    it("rejects malformed GST dates and a cross-month range before queueing", async () => {
      for (const body of [
        { kind: "GST_SNAPSHOT", snapshotKind: "GSTR3B", from: "2026-11-31", to: "2026-12-01" },
        { kind: "GST_SNAPSHOT", snapshotKind: "GSTR3B", from: "2026-11-30", to: "2026-11-01" },
        { kind: "GST_SNAPSHOT", snapshotKind: "GSTR3B", from: "2026-11-01", to: "2026-12-01" },
      ]) {
        const req = new Request("http://localhost/api/v1/jobs", {
          method: "POST",
          headers: validHeaders,
          body: JSON.stringify(body),
        });

        const res = await queueJobRoute(req);
        expect(res.status).toBe(400);
        expect(mockGstJobs.queueGstSnapshotJob).not.toHaveBeenCalled();
      }
    });

    it("rejects GST_SNAPSHOT without snapshotKind", async () => {
      const req = new Request("http://localhost/api/v1/jobs", {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({ kind: "GST_SNAPSHOT", from: "2026-11-01", to: "2026-11-30" }),
      });

      const res = await queueJobRoute(req);
      expect(res.status).toBe(400);
      expect(mockGstJobs.queueGstSnapshotJob).not.toHaveBeenCalled();
    });
  });

  describe("GET /api/v1/jobs/[id] (Status)", () => {
    it("verifies authentication before querying status", async () => {
      authShouldThrow = true;
      const req = new Request("http://localhost/api/v1/jobs/job-1");
      const res = await getJobRoute(req, { params: Promise.resolve({ id: "job-1" }) });

      expect(res.status).toBe(401);
      expect(mockBackgroundJobs.getJobStatus).not.toHaveBeenCalled();
    });

    it("returns 404 when job is not found", async () => {
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce(null);

      const req = new Request("http://localhost/api/v1/jobs/job-unknown");
      const res = await getJobRoute(req, { params: Promise.resolve({ id: "job-unknown" }) });

      expect(res.status).toBe(404);
      const json = await res.json();
      expect(json.error.code).toBe("NOT_FOUND");
    });

    it("returns 200 with honest job status and masks internal tokens", async () => {
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({
        id: "job-1",
        kind: "INVOICE_PDF",
        status: "running",
        aggregateId: "inv-1",
        attempts: 1,
        maxAttempts: 5,
        lastErrorCode: null,
        artifactAvailable: false,
        createdAt: "2026-11-01T10:00:00Z",
        updatedAt: "2026-11-01T10:01:00Z",
      });

      const req = new Request("http://localhost/api/v1/jobs/job-1");
      const res = await getJobRoute(req, { params: Promise.resolve({ id: "job-1" }) });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.status).toBe("running");
      expect(json.data.artifactAvailable).toBe(false);
      expect(json.data).not.toHaveProperty("claim_token");
      expect(json.data).not.toHaveProperty("claimToken");
    });

    it("returns REMINDER status when the caller holds collect.view", async () => {
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({
        id: "job-rem-1",
        kind: "REMINDER",
        status: "completed",
        aggregateId: "inv-1",
        attempts: 1,
        maxAttempts: 5,
        lastErrorCode: null,
        artifactAvailable: true,
        createdAt: "2026-11-01T10:00:00Z",
        updatedAt: "2026-11-01T10:01:00Z",
      });

      const req = new Request("http://localhost/api/v1/jobs/job-rem-1");
      const res = await getJobRoute(req, { params: Promise.resolve({ id: "job-rem-1" }) });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.kind).toBe("REMINDER");
    });

    it("denies REMINDER status to callers without collect.view (403)", async () => {
      setAuthPermissions(["dashboard.view", "sales.view", "sales.draft"], "STAFF");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({
        id: "job-rem-1",
        kind: "REMINDER",
        status: "completed",
        aggregateId: "inv-1",
        attempts: 1,
        maxAttempts: 5,
        lastErrorCode: null,
        artifactAvailable: true,
        createdAt: "2026-11-01T10:00:00Z",
        updatedAt: "2026-11-01T10:01:00Z",
      });

      const req = new Request("http://localhost/api/v1/jobs/job-rem-1");
      const res = await getJobRoute(req, { params: Promise.resolve({ id: "job-rem-1" }) });

      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error.code).toBe("FORBIDDEN");
      // No job metadata leaks on denial
      expect(json.data).toBeUndefined();
    });

    it("returns GST_SNAPSHOT status to gst.view holders without exposing tokens", async () => {
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({
        id: "job-gst-1",
        kind: "GST_SNAPSHOT",
        status: "completed",
        aggregateId: "GSTR3B:2026-11-01:2026-11-30",
        attempts: 1,
        maxAttempts: 5,
        lastErrorCode: null,
        artifactAvailable: true,
        createdAt: "2026-11-01T10:00:00Z",
        updatedAt: "2026-11-01T10:01:00Z",
      });

      const req = new Request("http://localhost/api/v1/jobs/job-gst-1");
      const res = await getJobRoute(req, { params: Promise.resolve({ id: "job-gst-1" }) });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.kind).toBe("GST_SNAPSHOT");
      expect(json.data.artifactAvailable).toBe(true);
      expect(json.data).not.toHaveProperty("claim_token");
      expect(json.data).not.toHaveProperty("claimToken");
    });

    it("denies GST_SNAPSHOT status to sales/collections-only callers (403)", async () => {
      setAuthPermissions(
        ["dashboard.view", "sales.view", "sales.draft", "collect.view", "collect.record"],
        "STAFF",
      );
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({
        id: "job-gst-1",
        kind: "GST_SNAPSHOT",
        status: "completed",
        aggregateId: "GSTR3B:2026-11-01:2026-11-30",
        attempts: 1,
        maxAttempts: 5,
        lastErrorCode: null,
        artifactAvailable: true,
        createdAt: "2026-11-01T10:00:00Z",
        updatedAt: "2026-11-01T10:01:00Z",
      });

      const req = new Request("http://localhost/api/v1/jobs/job-gst-1");
      const res = await getJobRoute(req, { params: Promise.resolve({ id: "job-gst-1" }) });

      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error.code).toBe("FORBIDDEN");
      expect(json.data).toBeUndefined();
    });

    it("denies INVOICE_PDF status to callers without sales.view (403)", async () => {
      setAuthPermissions(["dashboard.view", "collect.view", "collect.record"], "STAFF");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({
        id: "job-1",
        kind: "INVOICE_PDF",
        status: "completed",
        aggregateId: "inv-1",
        attempts: 1,
        maxAttempts: 5,
        lastErrorCode: null,
        artifactAvailable: true,
        createdAt: "2026-11-01T10:00:00Z",
        updatedAt: "2026-11-01T10:01:00Z",
      });

      const req = new Request("http://localhost/api/v1/jobs/job-1");
      const res = await getJobRoute(req, { params: Promise.resolve({ id: "job-1" }) });

      expect(res.status).toBe(403);
    });
  });

  describe("GET /api/v1/jobs/[id]/artifact (Download)", () => {
    it("verifies authentication before serving artifact", async () => {
      authShouldThrow = true;
      const req = new Request("http://localhost/api/v1/jobs/job-1/artifact");
      const res = await getArtifactRoute(req, { params: Promise.resolve({ id: "job-1" }) });

      expect(res.status).toBe(401);
      expect(mockBackgroundJobs.getJobArtifact).not.toHaveBeenCalled();
    });

    it("returns 404 when job is not found", async () => {
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce(null);

      const req = new Request("http://localhost/api/v1/jobs/job-unknown/artifact");
      const res = await getArtifactRoute(req, { params: Promise.resolve({ id: "job-unknown" }) });

      expect(res.status).toBe(404);
      const json = await res.json();
      expect(json.error.message).toContain("job-unknown");
      expect(mockBackgroundJobs.getJobArtifact).not.toHaveBeenCalled();
    });

    it("returns 404 when artifact is not found", async () => {
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-1", kind: "INVOICE_PDF" });
      mockBackgroundJobs.getJobArtifact.mockResolvedValueOnce(null);

      const req = new Request("http://localhost/api/v1/jobs/job-1/artifact");
      const res = await getArtifactRoute(req, { params: Promise.resolve({ id: "job-1" }) });

      expect(res.status).toBe(404);
    });

    it("returns 200 with application/pdf and sanitized Content-Disposition", async () => {
      const pdfBytes = Buffer.from("%PDF-1.4 test invoice content");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-1", kind: "INVOICE_PDF" });
      mockBackgroundJobs.getJobArtifact.mockResolvedValueOnce({
        contentType: "application/pdf",
        byteSize: pdfBytes.byteLength,
        data: pdfBytes,
        filename: "INV/2026 001.pdf", // Unsanitized input
        createdAt: "2026-11-01T10:02:00Z",
      });

      const req = new Request("http://localhost/api/v1/jobs/job-1/artifact");
      const res = await getArtifactRoute(req, { params: Promise.resolve({ id: "job-1" }) });

      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/pdf");
      expect(res.headers.get("Cache-Control")).toContain("private");
      expect(res.headers.get("Cache-Control")).toContain("no-store");
      // Slashes and spaces sanitized
      expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="INV_2026_001.pdf"');

      const body = await res.arrayBuffer();
      expect(Buffer.from(body).toString()).toBe("%PDF-1.4 test invoice content");
    });

    it("serves REMINDER receipt as application/json for collect.view holders", async () => {
      const receipt = Buffer.from(JSON.stringify({ status: "accepted", providerRef: "wamid.123" }));
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-rem-1", kind: "REMINDER" });
      mockBackgroundJobs.getJobArtifact.mockResolvedValueOnce({
        contentType: "application/json",
        byteSize: receipt.byteLength,
        data: receipt,
        filename: "reminder-job-rem-1.json",
        createdAt: "2026-11-01T10:02:00Z",
      });

      const req = new Request("http://localhost/api/v1/jobs/job-rem-1/artifact");
      const res = await getArtifactRoute(req, { params: Promise.resolve({ id: "job-rem-1" }) });

      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/json");
      expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="reminder-job-rem-1.json"');

      const body = await res.json();
      expect(body.status).toBe("accepted");
      expect(body.providerRef).toBe("wamid.123");
    });

    it("denies REMINDER artifact to callers without collect.view (403)", async () => {
      setAuthPermissions(["dashboard.view", "sales.view", "sales.draft"], "STAFF");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-rem-1", kind: "REMINDER" });

      const req = new Request("http://localhost/api/v1/jobs/job-rem-1/artifact");
      const res = await getArtifactRoute(req, { params: Promise.resolve({ id: "job-rem-1" }) });

      expect(res.status).toBe(403);
      expect(mockBackgroundJobs.getJobArtifact).not.toHaveBeenCalled();
    });

    it("serves the GST snapshot artifact as application/json for gst.view holders", async () => {
      const artifactBytes = Buffer.from(
        JSON.stringify({
          snapshotId: "gst_123",
          status: "PREPARED",
          preparation: { prepared: true, reviewed: false, filed: false },
        }),
      );
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-gst-1", kind: "GST_SNAPSHOT" });
      mockBackgroundJobs.getJobArtifact.mockResolvedValueOnce({
        contentType: "application/json",
        byteSize: artifactBytes.byteLength,
        data: artifactBytes,
        filename: "gst-GSTR3B-2026-11-gst_123.json",
        createdAt: "2026-11-01T10:02:00Z",
      });

      const req = new Request("http://localhost/api/v1/jobs/job-gst-1/artifact");
      const res = await getArtifactRoute(req, { params: Promise.resolve({ id: "job-gst-1" }) });

      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/json");
      expect(res.headers.get("Content-Disposition")).toBe(
        'attachment; filename="gst-GSTR3B-2026-11-gst_123.json"',
      );

      const body = await res.json();
      expect(body.snapshotId).toBe("gst_123");
      expect(body.status).toBe("PREPARED");
      expect(body.preparation.reviewed).toBe(false);
      expect(body.preparation.filed).toBe(false);
    });

    it("denies GST_SNAPSHOT artifact to sales/collections-only callers (403)", async () => {
      setAuthPermissions(
        ["dashboard.view", "sales.view", "sales.draft", "collect.view", "collect.record"],
        "STAFF",
      );
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-gst-1", kind: "GST_SNAPSHOT" });

      const req = new Request("http://localhost/api/v1/jobs/job-gst-1/artifact");
      const res = await getArtifactRoute(req, { params: Promise.resolve({ id: "job-gst-1" }) });

      expect(res.status).toBe(403);
      expect(mockBackgroundJobs.getJobArtifact).not.toHaveBeenCalled();
    });

    it("denies INVOICE_PDF artifact to callers without sales.view (403)", async () => {
      setAuthPermissions(["dashboard.view", "collect.view", "collect.record"], "STAFF");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-1", kind: "INVOICE_PDF" });

      const req = new Request("http://localhost/api/v1/jobs/job-1/artifact");
      const res = await getArtifactRoute(req, { params: Promise.resolve({ id: "job-1" }) });

      expect(res.status).toBe(403);
      expect(mockBackgroundJobs.getJobArtifact).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/v1/jobs/[id]/execute (Worker Execution)", () => {
    const claimToken = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
    const executeHeaders = { "Content-Type": "application/json" };

    const executeRequest = (body: Record<string, unknown>, jobId = "job-1"): Request =>
      new Request(`http://localhost/api/v1/jobs/${jobId}/execute`, {
        method: "POST",
        headers: executeHeaders,
        body: JSON.stringify(body),
      });

    it("verifies authentication before executing job", async () => {
      authShouldThrow = true;
      const res = await executeJobRoute(executeRequest({ claimToken }), {
        params: Promise.resolve({ id: "job-1" }),
      });
      expect(res.status).toBe(401);
      expect(mockBackgroundJobs.executeInvoicePdfJob).not.toHaveBeenCalled();
      expect(mockReminderJobs.executeReminderJob).not.toHaveBeenCalled();
    });

    it("rejects non-UUID claimToken with HTTP 400 Bad Request", async () => {
      const res = await executeJobRoute(executeRequest({ claimToken: "not-a-uuid" }), {
        params: Promise.resolve({ id: "job-1" }),
      });
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error.message).toContain("valid UUID");
      expect(mockBackgroundJobs.executeInvoicePdfJob).not.toHaveBeenCalled();
    });

    it("returns 404 when the job is not found in the outbox", async () => {
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce(null);

      const res = await executeJobRoute(executeRequest({ claimToken }), {
        params: Promise.resolve({ id: "job-missing" }),
      });
      expect(res.status).toBe(404);
      expect(mockBackgroundJobs.executeInvoicePdfJob).not.toHaveBeenCalled();
      expect(mockReminderJobs.executeReminderJob).not.toHaveBeenCalled();
    });

    it("dispatches INVOICE_PDF jobs to executeInvoicePdfJob", async () => {
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-1", kind: "INVOICE_PDF", status: "running" });
      mockBackgroundJobs.executeInvoicePdfJob.mockResolvedValueOnce({
        jobId: "job-1",
        status: "completed",
        byteSize: 15420,
        filename: "INV-2026-001.pdf",
        reused: false,
      });

      const res = await executeJobRoute(executeRequest({ claimToken }), {
        params: Promise.resolve({ id: "job-1" }),
      });
      expect(res.status).toBe(200);
      expect(mockBackgroundJobs.executeInvoicePdfJob).toHaveBeenCalledWith("biz-test", "job-1", claimToken);
      expect(mockReminderJobs.executeReminderJob).not.toHaveBeenCalled();
    });

    it("dispatches REMINDER jobs to executeReminderJob using only the DB payload", async () => {
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-rem-1", kind: "REMINDER", status: "running" });
      mockReminderJobs.executeReminderJob.mockResolvedValueOnce({
        jobId: "job-rem-1",
        status: "completed",
        byteSize: 256,
        filename: "reminder-job-rem-1.json",
        reused: false,
        accepted: true,
        providerRef: "wamid.abc",
      });

      // Client must not be able to inject message text or recipients
      const res = await executeJobRoute(
        executeRequest({
          claimToken,
          message: "custom text",
          recipientPhone: "9999999999",
        }, "job-rem-1"),
        { params: Promise.resolve({ id: "job-rem-1" }) },
      );

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.status).toBe("completed");
      expect(json.data.accepted).toBe(true);
      expect(json.data.providerRef).toBe("wamid.abc");

      expect(mockReminderJobs.executeReminderJob).toHaveBeenCalledTimes(1);
      const [businessId, jobId, token] = mockReminderJobs.executeReminderJob.mock.calls[0];
      expect(businessId).toBe("biz-test");
      expect(jobId).toBe("job-rem-1");
      expect(token).toBe(claimToken);
    });

    it("dispatches GST_SNAPSHOT jobs to executeGstSnapshotJob using only the DB payload", async () => {
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({
        id: "job-gst-1",
        kind: "GST_SNAPSHOT",
        status: "running",
      });
      mockGstJobs.executeGstSnapshotJob.mockResolvedValueOnce({
        jobId: "job-gst-1",
        status: "completed",
        byteSize: 384,
        filename: "gst-GSTR3B-2026-11-gst_123.json",
        reused: false,
        snapshotId: "gst_123",
      });

      const res = await executeJobRoute(
        executeRequest(
          {
            claimToken,
            // Client values must not influence the snapshot.
            taxablePaise: 999999,
            review: true,
            documentIds: ["fake-doc"],
          },
          "job-gst-1",
        ),
        { params: Promise.resolve({ id: "job-gst-1" }) },
      );

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.snapshotId).toBe("gst_123");
      expect(json.data.reused).toBe(false);

      expect(mockGstJobs.executeGstSnapshotJob).toHaveBeenCalledTimes(1);
      expect(mockGstJobs.executeGstSnapshotJob).toHaveBeenCalledWith("biz-test", "job-gst-1", claimToken);
      expect(mockBackgroundJobs.executeInvoicePdfJob).not.toHaveBeenCalled();
      expect(mockReminderJobs.executeReminderJob).not.toHaveBeenCalled();
    });

    it("maps an oversized generated artifact to HTTP 413 ARTIFACT_TOO_LARGE", async () => {
      const { JobArtifactTooLargeError } = await import("@/lib/server/backgroundJobs");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-1", kind: "INVOICE_PDF", status: "running" });
      mockBackgroundJobs.executeInvoicePdfJob.mockRejectedValueOnce(new JobArtifactTooLargeError());
      const res = await executeJobRoute(executeRequest({ claimToken }), { params: Promise.resolve({ id: "job-1" }) });
      expect(res.status).toBe(413);
      expect((await res.json()).error.code).toBe("ARTIFACT_TOO_LARGE");
    });

    it("maps JobFencedOutError to HTTP 409 Conflict", async () => {
      const { JobFencedOutError } = await import("@/lib/server/backgroundJobs");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-1", kind: "INVOICE_PDF", status: "running" });
      mockBackgroundJobs.executeInvoicePdfJob.mockRejectedValueOnce(
        new JobFencedOutError("Fencing token mismatch"),
      );

      const res = await executeJobRoute(executeRequest({ claimToken }), {
        params: Promise.resolve({ id: "job-1" }),
      });
      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.error.code).toBe("FENCED_OUT");
      expect(json.error.message).toContain("Fencing token mismatch");
    });

    it("maps JobConflictError to HTTP 409 CONFLICT", async () => {
      const { JobConflictError } = await import("@/lib/server/backgroundJobs");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-1", kind: "INVOICE_PDF", status: "pending" });
      mockBackgroundJobs.executeInvoicePdfJob.mockRejectedValueOnce(
        new JobConflictError("Job job-1 is not in RUNNING status (current: PENDING)"),
      );

      const res = await executeJobRoute(executeRequest({ claimToken }), {
        params: Promise.resolve({ id: "job-1" }),
      });
      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.error.code).toBe("CONFLICT");
    });

    it("maps ReminderRecoveryNeededError to HTTP 409 RECOVERY_NEEDED", async () => {
      const { ReminderRecoveryNeededError } = await import("@/lib/server/reminderJob");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-rem-1", kind: "REMINDER", status: "running" });
      mockReminderJobs.executeReminderJob.mockRejectedValueOnce(
        new ReminderRecoveryNeededError("Prior dispatch attempt is in UNKNOWN state."),
      );

      const res = await executeJobRoute(executeRequest({ claimToken }, "job-rem-1"), {
        params: Promise.resolve({ id: "job-rem-1" }),
      });
      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.error.code).toBe("RECOVERY_NEEDED");
      expect(json.error.message).toContain("UNKNOWN");
    });

    it("maps ReminderAmbiguousOutcomeError to HTTP 409 PROVIDER_UNKNOWN", async () => {
      const { ReminderAmbiguousOutcomeError } = await import("@/lib/server/reminderJob");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-rem-1", kind: "REMINDER", status: "running" });
      mockReminderJobs.executeReminderJob.mockRejectedValueOnce(
        new ReminderAmbiguousOutcomeError("Ambiguous provider outcome (TIMEOUT).", "TIMEOUT"),
      );

      const res = await executeJobRoute(executeRequest({ claimToken }, "job-rem-1"), {
        params: Promise.resolve({ id: "job-rem-1" }),
      });
      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.error.code).toBe("PROVIDER_UNKNOWN");
      expect(json.error.providerCode).toBe("TIMEOUT");
    });

    it("maps ReminderConfigError to HTTP 503 PROVIDER_NOT_CONFIGURED", async () => {
      const { ReminderConfigError } = await import("@/lib/server/reminderJob");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-rem-1", kind: "REMINDER", status: "running" });
      mockReminderJobs.executeReminderJob.mockRejectedValueOnce(
        new ReminderConfigError("WhatsApp Cloud API is not configured. Missing required environment variables: WHATSAPP_API_TOKEN"),
      );

      const res = await executeJobRoute(executeRequest({ claimToken }, "job-rem-1"), {
        params: Promise.resolve({ id: "job-rem-1" }),
      });
      expect(res.status).toBe(503);
      const json = await res.json();
      expect(json.error.code).toBe("PROVIDER_NOT_CONFIGURED");
      expect(json.error.message).toContain("WHATSAPP_API_TOKEN");
    });

    it("maps ReminderRejectionError to HTTP 422 PROVIDER_REJECTED", async () => {
      const { ReminderRejectionError } = await import("@/lib/server/reminderJob");
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-rem-1", kind: "REMINDER", status: "running" });
      mockReminderJobs.executeReminderJob.mockRejectedValueOnce(
        new ReminderRejectionError("HTTP_400", "WhatsApp rejected with status 400"),
      );

      const res = await executeJobRoute(executeRequest({ claimToken }, "job-rem-1"), {
        params: Promise.resolve({ id: "job-rem-1" }),
      });
      expect(res.status).toBe(422);
      const json = await res.json();
      expect(json.error.code).toBe("PROVIDER_REJECTED");
      expect(json.error.providerCode).toBe("HTTP_400");
    });

    it("successfully returns 200 with completed execution details", async () => {
      mockBackgroundJobs.getJobStatus.mockResolvedValueOnce({ id: "job-1", kind: "INVOICE_PDF", status: "running" });
      mockBackgroundJobs.executeInvoicePdfJob.mockResolvedValueOnce({
        jobId: "job-1",
        status: "completed",
        byteSize: 15420,
        filename: "INV-2026-001.pdf",
        reused: false,
      });

      const res = await executeJobRoute(executeRequest({ claimToken }), {
        params: Promise.resolve({ id: "job-1" }),
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.status).toBe("completed");
      expect(json.data.reused).toBe(false);
      expect(json.data.byteSize).toBe(15420);
    });
  });
});
