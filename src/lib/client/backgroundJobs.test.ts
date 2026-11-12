import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import {
  clearLastJobId,
  fetchJobStatus,
  getJobArtifactUrl,
  getLastJobId,
  getResponsibleRoleText,
  saveLastJobId,
  validateJobRecord,
} from "./backgroundJobs";

describe("backgroundJobs client library", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    const mockSessionStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
    };

    // Provide browser-like window.sessionStorage in node test runner
    (globalThis as unknown as { window: { sessionStorage: typeof mockSessionStorage } }).window = {
      sessionStorage: mockSessionStorage,
    };
  });

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
    vi.unstubAllGlobals();
  });

  describe("validateJobRecord", () => {
    it("validates a compliant completed job record", () => {
      const raw = {
        id: "job_123",
        businessId: "biz_alpha",
        kind: "INVOICE_PDF",
        status: "completed",
        aggregateId: "inv_456",
        attempts: 1,
        maxAttempts: 3,
        artifactAvailable: true,
        createdAt: "2025-01-01T00:00:00.000Z",
        updatedAt: "2025-01-01T00:01:00.000Z",
      };
      const record = validateJobRecord(raw);
      expect(record.id).toBe("job_123");
      expect(record.kind).toBe("INVOICE_PDF");
      expect(record.status).toBe("completed");
      expect(record.artifactAvailable).toBe(true);
    });

    it("throws plain error for non-object payloads", () => {
      expect(() => validateJobRecord(null)).toThrow("Malformed job metadata: server response is not an object");
      expect(() => validateJobRecord("invalid")).toThrow("Malformed job metadata: server response is not an object");
    });

    it("throws plain error when id or kind is missing or invalid", () => {
      expect(() => validateJobRecord({ kind: "INVOICE_PDF", status: "queued" })).toThrow(
        "Malformed job metadata: missing job id",
      );
      expect(() => validateJobRecord({ id: "job_1", kind: "UNKNOWN_KIND", status: "queued" })).toThrow(
        "Malformed job metadata: invalid or missing job kind (UNKNOWN_KIND)",
      );
    });

    it("throws plain error when status is invalid", () => {
      expect(() =>
        validateJobRecord({ id: "job_1", kind: "REMINDER", status: "not_a_valid_status" }),
      ).toThrow("Malformed job metadata: invalid or missing job status (not_a_valid_status)");
    });

    it("handles optional fields safely", () => {
      const record = validateJobRecord({
        id: "job_gst_1",
        businessId: "biz_alpha",
        kind: "GST_SNAPSHOT",
        status: "queued",
      });
      expect(record.aggregateId).toBeUndefined();
      expect(record.attempts).toBe(0);
      expect(record.maxAttempts).toBe(1);
      expect(record.artifactAvailable).toBe(false);
      expect(record.lastErrorCode).toBeUndefined();
    });
  });

  describe("safe sessionStorage scoping", () => {
    it("scopes storage strictly per business and job kind", () => {
      saveLastJobId("biz_alpha", "INVOICE_PDF", "job_pdf_alpha");
      saveLastJobId("biz_beta", "INVOICE_PDF", "job_pdf_beta");
      saveLastJobId("biz_alpha", "REMINDER", "job_rem_alpha");

      expect(getLastJobId("biz_alpha", "INVOICE_PDF")).toBe("job_pdf_alpha");
      expect(getLastJobId("biz_beta", "INVOICE_PDF")).toBe("job_pdf_beta");
      expect(getLastJobId("biz_alpha", "REMINDER")).toBe("job_rem_alpha");
      expect(getLastJobId("biz_beta", "REMINDER")).toBeNull();
    });

    it("clears storage by business and kind without affecting others", () => {
      saveLastJobId("biz_alpha", "GST_SNAPSHOT", "job_gst_alpha");
      saveLastJobId("biz_beta", "GST_SNAPSHOT", "job_gst_beta");

      clearLastJobId("biz_alpha", "GST_SNAPSHOT");

      expect(getLastJobId("biz_alpha", "GST_SNAPSHOT")).toBeNull();
      expect(getLastJobId("biz_beta", "GST_SNAPSHOT")).toBe("job_gst_beta");
    });

    it("returns null safely when window is undefined", () => {
      delete (globalThis as { window?: unknown }).window;
    vi.unstubAllGlobals();
      expect(getLastJobId("biz_alpha", "INVOICE_PDF")).toBeNull();
      expect(() => saveLastJobId("biz_alpha", "INVOICE_PDF", "job_1")).not.toThrow();
      expect(() => clearLastJobId("biz_alpha", "INVOICE_PDF")).not.toThrow();
    });
  });

  describe("getJobArtifactUrl", () => {
    it("constructs the private authenticated artifact URL", () => {
      expect(getJobArtifactUrl("job_xyz")).toBe("/api/v1/jobs/job_xyz/artifact");
    });
  });

  describe("getResponsibleRoleText", () => {
    it("returns descriptive role text for permission keys", () => {
      expect(getResponsibleRoleText("sales.draft")).toContain("staff member");
      expect(getResponsibleRoleText("collect.record")).toContain("queue reminders");
      expect(getResponsibleRoleText("gst.prepare")).toContain("owner or accountant");
    });
  });
});

it("rejects job metadata without an explicit tenant identity", () => {
  expect(() => validateJobRecord({ id: "job", kind: "INVOICE_PDF", status: "completed" })).toThrow("missing business id");
});

it("binds a status request to its tenant and rejects a mismatched response", async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ data: { id: "job", businessId: "biz_beta", kind: "INVOICE_PDF", status: "completed" } }));
  vi.stubGlobal("fetch", request);
  try {
    await expect(fetchJobStatus("job", "biz_alpha")).rejects.toThrow("does not belong to this business");
    expect(request.mock.calls[0][1].headers).toEqual({ "x-business-id": "biz_alpha" });
  } finally { vi.unstubAllGlobals(); }
});
