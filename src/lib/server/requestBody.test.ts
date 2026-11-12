import { describe, expect, it } from "vitest";
import { PayloadTooLargeError, readLimitedText } from "./requestBody";
import { jsonBody } from "./commands";

describe("request body byte limits", () => {
  it("rejects an oversized declared body before consuming it", async () => {
    const request = new Request("http://localhost", { method: "POST", headers: { "content-length": "100" }, body: "{}" });
    await expect(readLimitedText(request, 10)).rejects.toBeInstanceOf(PayloadTooLargeError);
    expect(request.bodyUsed).toBe(false);
  });

  it("enforces the actual bytes even when the length header understates the body", async () => {
    const request = new Request("http://localhost", { method: "POST", headers: { "content-length": "1" }, body: "₹₹₹₹" });
    await expect(readLimitedText(request, 10)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });

  it("accepts a body exactly at the byte limit", async () => {
    const request = new Request("http://localhost", { method: "POST", body: "₹₹" });
    await expect(readLimitedText(request, 6)).resolves.toBe("₹₹");
  });

  it("retains empty-body compatibility only for routes that explicitly allow it", async () => {
    const request = () => new Request("http://localhost", { method: "POST" });
    await expect(jsonBody(request(), { allowEmpty: true })).resolves.toEqual({});
    await expect(jsonBody(request())).rejects.toThrow("JSON object");
  });

  it("does not silently turn malformed action JSON into an empty command", async () => {
    const request = new Request("http://localhost", { method: "POST", body: "{" });
    await expect(jsonBody(request, { allowEmpty: true })).rejects.toThrow("JSON object");
  });

  it("does not bypass the size limit for empty-body-compatible routes", async () => {
    const request = new Request("http://localhost", { method: "POST", headers: { "content-length": String(13 * 1024 * 1024) } });
    await expect(jsonBody(request, { allowEmpty: true })).rejects.toBeInstanceOf(PayloadTooLargeError);
  });
});
