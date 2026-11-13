import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "@/lib/server/auth";
import { GET } from "./route";

const auth = vi.hoisted(() => vi.fn());
vi.mock("../../_lib", async importOriginal => ({
  ...await importOriginal<typeof import("../../_lib")>(),
  requireApiOrSession: auth,
}));
beforeEach(() => { auth.mockReset(); auth.mockResolvedValue({ businessId: "business" }); });
afterEach(() => vi.unstubAllEnvs());

describe("integration configuration status", () => {
  it("requires settings access before exposing configuration state", async () => {
    auth.mockRejectedValue(new AuthError(403, "FORBIDDEN", "Forbidden"));
    expect((await GET(new Request("http://localhost/api/v1/integrations/status"))).status).toBe(403);
    expect(auth).toHaveBeenCalledWith(expect.any(Request), "settings.view", { mutation: false });
  });
  it("keeps live issuance unavailable and simulation disabled in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("COPILOT_API_KEY", "");
    const { data } = await (await GET(new Request("http://localhost/api/v1/integrations/status"))).json();
    expect(data.irn.liveAvailable).toBe(false);
    expect(data.eway.liveAvailable).toBe(false);
    expect(data.simulationAvailable).toBe(false);
    expect(data.assistant.mode).toBe("LOCAL");
  });
  it("distinguishes external configuration from a verified connection without leaking secrets", async () => {
    vi.stubEnv("COPILOT_BASE_URL", "https://private-provider.test/v1");
    vi.stubEnv("COPILOT_API_KEY", "private-secret");
    vi.stubEnv("COPILOT_MODEL", "private-model");
    const response = await GET(new Request("http://localhost/api/v1/integrations/status"));
    const raw = await response.text();
    expect(JSON.parse(raw).data.assistant).toEqual({ mode: "EXTERNAL_CONFIGURED", connectionVerified: false });
    for (const privateValue of ["private-provider", "private-secret", "private-model"]) expect(raw).not.toContain(privateValue);
  });
});
