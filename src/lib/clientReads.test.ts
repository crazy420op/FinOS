import { afterEach, describe, expect, it, vi } from "vitest";
import { readApi } from "./client/reports";
import { fetchPeriods } from "./client/gst";

afterEach(() => vi.unstubAllGlobals());

describe("client read responses", () => {
  it("reports an HTTP status when the report gateway returns HTML", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>Unavailable</html>", { status: 502 })));
    await expect(readApi("/api/v1/reports/trial-balance")).rejects.toThrow("Request failed (502)");
  });

  it("rejects a successful report response without data at the boundary", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})));
    await expect(readApi("/api/v1/reports/trial-balance")).rejects.toThrow("server response could not be read");
  });

  it("preserves server messages and valid GST period data", async () => {
    const periods = [{ periodKey: "2026-11", financialYear: "FY26-27", status: "OPEN" }];
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ error: { message: "Report permission denied" } }, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ data: periods })));
    await expect(readApi("/api/v1/reports/trial-balance")).rejects.toThrow("Report permission denied");
    await expect(fetchPeriods()).resolves.toEqual(periods);
  });
});
