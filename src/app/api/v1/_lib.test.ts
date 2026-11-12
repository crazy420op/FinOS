import { describe, expect, it } from "vitest";
import { handleApiError, requireApiOrSession } from "./_lib";
import { PayloadTooLargeError } from "@/lib/server/requestBody";
import { InputError } from "@/lib/server/commands";

describe("requireApiOrSession", () => {
  it("keeps unexpected internal messages out of API responses", async () => {
    const response = handleApiError(new Error("private driver connection details"));
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("private driver");
  });

  it("keeps deliberate input validation errors useful", async () => {
    const response = handleApiError(new InputError("amount is required"));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { message: "amount is required" } });
  });
  it("reports a bounded-body rejection as HTTP 413", async () => {
    const response = handleApiError(new PayloadTooLargeError(12000));
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });
  });
  it("preserves the session error when no API-key credentials were supplied", async () => {
    await expect(
      requireApiOrSession(new Request("http://localhost/api/v1/state")),
    ).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
      message: "Sign in to continue.",
    });
  });
});
