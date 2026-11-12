import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as upiLink } from "./upi-link/route";
import { POST as einvoice } from "./einvoice/route";
import { POST as reminder } from "./reminders/send/route";
import { POST as verification } from "./upi-link/verify/route";

vi.mock("./_lib", async importOriginal => {
  const actual = await importOriginal<typeof import("./_lib")>();
  return {
    ...actual,
    requireApiOrSession: vi.fn().mockResolvedValue({ businessId: "test", business: {} }),
    withAuth: vi.fn(async (_request, handler) => {
      try { return await handler({ business: { name: "Test", legalName: "Test", upiId: "test@upi" } }); }
      catch (error) { return actual.handleApiError(error); }
    }),
  };
});

describe("provider endpoint body limits", () => {
  it.each([
    ["UPI link", upiLink], ["e-invoice", einvoice], ["reminder", reminder], ["UPI verification", verification],
  ] as const)("bounds the %s request before acting on it", async (_name, handler) => {
    const request = new NextRequest("http://localhost/api/v1/test", {
      method: "POST", headers: { "content-length": String(13 * 1024 * 1024) }, body: "{}",
    });
    const response = await handler(request);
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });
  });
});
