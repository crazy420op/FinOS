import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { csrfToken, postCommand, refreshWorkspace, setWorkspaceVersion } from "./commandClient";
import { useStore } from "./store";
import { SEED } from "./seed";

describe("command response recovery", () => {
  it("treats a malformed CSRF cookie as missing instead of throwing before the request", () => {
    vi.stubGlobal("document", { cookie: "finos_csrf=%E0%A4%A" });
    expect(csrfToken()).toBe("");
  });

  it("reuses a key after a lost response, then starts a new key after confirmed success", async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError("Network disconnected"))
      .mockImplementation((path: string) => Promise.resolve(Response.json(path === "/api/v1/state"
        ? { data: { ...SEED, locations: [] }, meta: { version: "2" } }
        : { data: { receiptId: "receipt-retry" }, meta: { version: "2" } })));
    vi.stubGlobal("fetch", fetch);
    const payload = { amount: "13.00" };
    await expect(postCommand("/api/v1/receipts", payload)).rejects.toThrow("Network disconnected");
    await postCommand("/api/v1/receipts", payload);
    const posts = () => fetch.mock.calls.filter(call => call[0] === "/api/v1/receipts");
    const key = posts()[0]![1].headers["idempotency-key"];
    expect(posts()[1]![1].headers["idempotency-key"]).toBe(key);
    await postCommand("/api/v1/receipts", payload);
    expect(posts()[2]![1].headers["idempotency-key"]).not.toBe(key);
  });

  beforeEach(() => {
    vi.stubGlobal("document", { cookie: "finos_csrf=test-token" });
    setWorkspaceVersion("1");
    useStore.getState().setWorkspaceRefreshError("");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("preserves a confirmed command result when its workspace refresh fails", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ data: { receiptId: "receipt-1" }, meta: { version: "2" } }))
      .mockResolvedValueOnce(new Response("Unavailable", { status: 503 }));
    vi.stubGlobal("fetch", fetch);
    await expect(postCommand("/api/v1/receipts", { amount: "10.00" })).resolves.toEqual({ receiptId: "receipt-1" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(useStore.getState().workspaceRefreshError).toContain("could not refresh");
    await expect(postCommand("/api/v1/receipts", { amount: "10.00" })).rejects.toThrow("Refresh it");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("reports the HTTP failure when a gateway returns HTML", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>Bad Gateway</html>", { status: 502 })));
    await expect(postCommand("/api/v1/receipts", {})).rejects.toThrow("Request failed (502)");
  });

  it("clears the stale-workspace block after a successful read-only retry", async () => {
    useStore.getState().setWorkspaceRefreshError("Needs refresh");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { ...SEED, locations: [] }, meta: { version: "3" } })));
    await expect(refreshWorkspace()).resolves.toBe(true);
    expect(useStore.getState().workspaceRefreshError).toBe("");
  });

  it("preserves a conflict message even when its recovery fetch also fails", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ error: { message: "Workspace changed; refresh and retry." } }, { status: 409 }))
      .mockRejectedValueOnce(new Error("Network unavailable")));
    await expect(postCommand("/api/v1/receipts", {})).rejects.toThrow("Workspace changed; refresh and retry.");
  });

  it("uses one CSRF reader for encoded cookies regardless of separator spacing", () => {
    vi.stubGlobal("document", { cookie: "other=value;finos_csrf=token%2Bvalue%3D; next=1" });
    expect(csrfToken()).toBe("token+value=");
  });

  it("does not send a second command to the same endpoint while the first is pending", async () => {
    let complete!: (response: Response) => void;
    const fetch = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>(resolve => { complete = resolve; }))
      .mockResolvedValueOnce(Response.json({ data: { ...SEED, locations: [] }, meta: { version: "2" } }));
    vi.stubGlobal("fetch", fetch);
    const first = postCommand("/api/v1/receipts", { amount: "10.00" });
    try {
      await expect(postCommand("/api/v1/receipts", { amount: "10.00" })).rejects.toThrow("already in progress");
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      complete(Response.json({ data: { receiptId: "receipt-1" } }));
      await first;
    }
  });
});
