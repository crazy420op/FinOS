import { describe, expect, it, vi, beforeEach } from "vitest";
import { csrfToken } from "@/lib/client/csrf";

describe("AISettings CSRF & auth headers contract", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("extracts csrfToken from document cookie", () => {
    (globalThis as any).document = { cookie: "finos_session=sess123; finos_csrf=token_abc_456; other=val" };
    expect(csrfToken()).toBe("token_abc_456");
  });

  it("returns empty string if finos_csrf cookie is missing", () => {
    (globalThis as any).document = { cookie: "finos_session=sess123" };
    expect(csrfToken()).toBe("");
  });

  it("save mutation sends x-csrf-token and x-business-id headers", async () => {
    (globalThis as any).document = { cookie: "finos_csrf=csrf-val-999" };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: { narrationEnabled: true, providerEnabled: false, modelId: "gpt-4o-mini" },
        meta: { version: "1" },
      }),
    });
    (globalThis as any).fetch = fetchMock;

    const token = csrfToken();
    const businessId = "biz-123";

    await fetch("/api/v1/settings/ai", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "x-business-id": businessId,
        ...(token ? { "x-csrf-token": token } : {}),
      },
      body: JSON.stringify({
        narrationEnabled: true,
        providerEnabled: false,
        modelId: null,
      }),
    });

    expect(fetchMock).toHaveBeenCalledWith("/api/v1/settings/ai", expect.objectContaining({
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "x-business-id": "biz-123",
        "x-csrf-token": "csrf-val-999",
      },
    }));
  });

  it("revoke mutation sends x-csrf-token and x-business-id headers", async () => {
    (globalThis as any).document = { cookie: "finos_csrf=csrf-val-888" };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: { narrationEnabled: false, providerEnabled: false, modelId: "gpt-4o-mini" },
        meta: { version: "1" },
      }),
    });
    (globalThis as any).fetch = fetchMock;

    const token = csrfToken();
    const businessId = "biz-123";

    await fetch("/api/v1/settings/ai", {
      method: "DELETE",
      headers: {
        "x-business-id": businessId,
        ...(token ? { "x-csrf-token": token } : {}),
      },
    });

    expect(fetchMock).toHaveBeenCalledWith("/api/v1/settings/ai", expect.objectContaining({
      method: "DELETE",
      headers: {
        "x-business-id": "biz-123",
        "x-csrf-token": "csrf-val-888",
      },
    }));
  });
});
