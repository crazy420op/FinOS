import { describe, expect, it, vi } from "vitest";
import { POST } from "./route";

vi.mock("../_lib", async importOriginal => ({
  ...await importOriginal<typeof import("../_lib")>(),
  requireAuth: vi.fn().mockResolvedValue({}),
}));

describe("Copilot input validation", () => {
  it("gives a useful validation message for JSON null", async () => {
    const response = await POST(new Request("http://localhost/api/v1/copilot", { method: "POST", body: "null" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { message: "Input is required." } });
  });
});
