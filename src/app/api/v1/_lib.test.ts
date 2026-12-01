import { describe, expect, it } from "vitest";
import { handleApiError, requireApiOrSession } from "./_lib";
import { PayloadTooLargeError } from "@/lib/server/requestBody";
import { InputError, MissingWorkspaceVersionError } from "@/lib/server/commands";
import { VersionConflictError } from "@finos/database";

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
  it("maps a missing workspace version to HTTP 428 PRECONDITION_REQUIRED", async () => {
    const response = handleApiError(new MissingWorkspaceVersionError());
    expect(response.status).toBe(428);
    expect(await response.json()).toMatchObject({ error: { code: "PRECONDITION_REQUIRED" } });
  });
  it("maps a stale workspace version to HTTP 409 VERSION_CONFLICT with the current version", async () => {
    const response = handleApiError(new VersionConflictError("biz-1", BigInt(4), BigInt(2)));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: "VERSION_CONFLICT", currentVersion: "4" },
    });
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
