import { describe, expect, it } from "vitest";
import { requireApiOrSession } from "./_lib";

describe("requireApiOrSession", () => {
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
