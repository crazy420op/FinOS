import { describe, expect, it } from "vitest";
import { POST } from "./route";

describe("sign-in body validation", () => {
  it("rejects an oversized declared body before checking credentials", async () => {
    const response = await POST(new Request("http://localhost/api/auth/login", { method: "POST", headers: { "content-length": "20000" }, body: "{}" }));
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });
  });

  it("reports malformed JSON as a client error", async () => {
    const response = await POST(new Request("http://localhost/api/auth/login", { method: "POST", body: "{" }));
    expect(response.status).toBe(400);
  });
});
