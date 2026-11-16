import { describe, expect, it, vi } from "vitest";
import { POST } from "./route";

vi.mock("../_lib", async importOriginal => ({
  ...await importOriginal<typeof import("../_lib")>(),
  requireAuth: vi.fn().mockResolvedValue({}),
}));

describe("Copilot legacy endpoint", () => {
  it("returns 410 Gone for the deprecated endpoint", async () => {
    const response = await POST(new Request("http://localhost/api/v1/copilot", { method: "POST", body: JSON.stringify({ input: "test" }) }));
    expect(response.status).toBe(410);
    expect(await response.json()).toMatchObject({ error: { code: "GONE" } });
  });
});
