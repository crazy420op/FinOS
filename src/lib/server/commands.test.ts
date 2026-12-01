import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { IdempotencyService, MemoryStore, systemClock } from "@finos/domain";
import {
  InputError,
  MissingWorkspaceVersionError,
  businessDate,
  decimal,
  executeIdempotent,
  expectedVersion,
  idempotencyKey,
  legacyRequestHash,
  money,
  requestHash,
  requiredBusinessDate,
  requiredExpectedVersion,
  requiredString,
} from "./commands";

describe("command input boundaries", () => {
  it("excludes only top-level concurrency metadata from idempotency identity", () => {
    expect(requestHash({ amount: "10.00", version: "1" })).toBe(requestHash({ amount: "10.00", version: "2" }));
    expect(requestHash({ amount: "11.00", version: "1" })).not.toBe(requestHash({ amount: "10.00", version: "1" }));
    expect(requestHash({ document: { version: "1" } })).not.toBe(requestHash({ document: { version: "2" } }));
  });

  it("treats reordered object keys as the same request while preserving array order", () => {
    const first = { invoiceDate: "2026-11-01", lines: [{ hsn: "8479", quantity: "1" }], partyId: "party" };
    const reordered = { partyId: "party", lines: [{ quantity: "1", hsn: "8479" }], invoiceDate: "2026-11-01" };
    expect(requestHash(reordered)).toBe(requestHash(first));
    expect(legacyRequestHash(reordered)).not.toBe(legacyRequestHash(first));
    expect(requestHash({ lines: [{ quantity: "1", hsn: "8479" }] }))
      .not.toBe(requestHash({ lines: [{ hsn: "8479", quantity: "2" }] }));
    expect(requestHash({ lines: [{ quantity: "1" }, { hsn: "8479" }] }))
      .not.toBe(requestHash({ lines: [{ hsn: "8479" }, { quantity: "1" }] }));
  });

  it("preserves the pre-canonicalization digest for records written by an older deployment", () => {
    const body = { partyId: "party", amount: "10.00", version: "9" };
    expect(legacyRequestHash(body)).toBe(
      createHash("sha256").update(JSON.stringify({ partyId: "party", amount: "10.00" })).digest("hex"),
    );
    expect(legacyRequestHash({ amount: "10.00", partyId: "party" })).not.toBe(
      legacyRequestHash({ partyId: "party", amount: "10.00" }),
    );
  });

  it("reports malformed versions as deliberate input errors", () => {
    expect(() => expectedVersion(new Request("http://localhost", { headers: { "x-workspace-version": "not-an-integer" } }))).toThrow(InputError);
  });

  it("rejects writes that omit the workspace version instead of silently using the latest state", () => {
    expect(() => requiredExpectedVersion(new Request("http://localhost"))).toThrow(MissingWorkspaceVersionError);
    expect(() => requiredExpectedVersion(new Request("http://localhost", { headers: { "x-workspace-version": "-1" } }))).toThrow(InputError);
    expect(requiredExpectedVersion(new Request("http://localhost", { headers: { "x-workspace-version": "12" } }))).toBe(BigInt(12));
    expect(requiredExpectedVersion(new Request("http://localhost", { method: "POST", body: "{}" }), { version: 7 })).toBe(BigInt(7));
    expect(requiredExpectedVersion(new Request("http://localhost", { headers: { "x-workspace-version": "12" } }), { version: 7 })).toBe(BigInt(12));
  });

  it("validates calendar business dates before a domain command sees them", () => {
    expect(businessDate("2026-02-28", "invoiceDate")).toBe("2026-02-28");
    expect(businessDate("2028-02-29", "invoiceDate")).toBe("2028-02-29");
    expect(() => businessDate("2026-02-30", "invoiceDate")).toThrow("invoiceDate must be a valid YYYY-MM-DD business date");
    expect(() => businessDate("2026-13-01", "invoiceDate")).toThrow(InputError);
    expect(() => businessDate("2026-1-01", "invoiceDate")).toThrow(InputError);
    expect(() => requiredBusinessDate({ invoiceDate: "not-a-date" }, "invoiceDate")).toThrow(InputError);
    expect(() => requiredBusinessDate({}, "invoiceDate")).toThrow("invoiceDate is required");
  });

  it("normalizes idempotency keys and ignores blank values", () => {
    const request = (value?: string) => new Request("http://localhost", { headers: value === undefined ? {} : { "idempotency-key": value } });
    expect(idempotencyKey(request(" key-1 "))).toBe("key-1");
    expect(idempotencyKey(request(""))).toBeUndefined();
    expect(idempotencyKey(request())).toBeUndefined();
  });

  it("keeps invalid money and quantities in the safe validation error category", () => {
    expect(() => money("1.999")).toThrow(InputError);
    expect(() => decimal("invalid")).toThrow(InputError);
    expect(() => requiredString(null as unknown as Record<string, unknown>, "description")).toThrow(InputError);
  });
});

describe("idempotent write retries", () => {
  function workspace() {
    return { services: { idempotency: new IdempotencyService({ store: new MemoryStore(), clock: systemClock }) } };
  }

  it("executes an equivalent reordered payload once and replays its response", () => {
    const target = workspace();
    const execute = vi.fn(() => ({ receiptId: "receipt-1" }));
    const first = executeIdempotent(target, "test", "receipt.record", "retry-1", {
      amount: "10.00", allocations: [{ amount: "1.00", invoiceId: "invoice-1" }],
    }, execute);
    const retry = executeIdempotent(target, "test", "receipt.record", "retry-1", {
      allocations: [{ invoiceId: "invoice-1", amount: "1.00" }], amount: "10.00",
    }, execute);
    expect(first).toEqual({ result: { receiptId: "receipt-1" }, replayed: false });
    expect(retry).toEqual({ result: { receiptId: "receipt-1" }, replayed: true });
    expect(execute).toHaveBeenCalledOnce();
  });

  it("rejects a reused key whose request content changed", () => {
    const target = workspace();
    const execute = vi.fn(() => ({ receiptId: "receipt-1" }));
    executeIdempotent(target, "test", "receipt.record", "retry-1", { amount: "10.00" }, execute);
    expect(() => executeIdempotent(target, "test", "receipt.record", "retry-1", { amount: "11.00" }, execute))
      .toThrow(expect.objectContaining({ code: "IDEMPOTENCY_CONFLICT" }));
    expect(execute).toHaveBeenCalledOnce();
  });

  it("runs every intentional write that has no retry key", () => {
    const execute = vi.fn(() => ({ receiptId: "receipt-1" }));
    executeIdempotent(workspace(), "test", "receipt.record", undefined, { amount: "10.00" }, execute);
    executeIdempotent(workspace(), "test", "receipt.record", undefined, { amount: "10.00" }, execute);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("recognises a record hashed before canonicalization only for the same operation and key", () => {
    const store = new MemoryStore();
    const target = { services: { idempotency: new IdempotencyService({ store, clock: systemClock }) } };
    const body = { amount: "10.00", partyId: "party" };
    store.putRecord({
      businessId: "test", operation: "receipt.record", key: "retry-1",
      requestHash: legacyRequestHash(body), response: { receiptId: "receipt-1" },
      createdAt: "2026-01-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z",
    });
    const execute = vi.fn();
    const retry = executeIdempotent({
      services: target.services,
      legacyReplay: { operation: "receipt.record", key: "retry-1", requestHash: requestHash(body), legacyRequestHash: legacyRequestHash(body) },
    }, "test", "receipt.record", "retry-1", body, execute);
    expect(retry).toEqual({ result: { receiptId: "receipt-1" }, replayed: true });
    expect(execute).not.toHaveBeenCalled();
  });
});
