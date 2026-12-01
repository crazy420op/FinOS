import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@finos/domain";
import { executeIdempotent, legacyRequestHash, requestHash } from "./commands";
import { invalidateAllWorkspaces, loadWorkspace, runCommand, seedChartForBusiness } from "./workspace";

const repo = vi.hoisted(() => ({ getVersion: vi.fn(), hydrate: vi.fn(), loadSnapshot: vi.fn(), persist: vi.fn() }));
const profile = vi.hoisted(() => ({ stateCode: "27" as string | undefined, placeOfSupply: undefined as string | undefined }));
vi.mock("./pg", () => ({ workspaceRepo: () => repo }));
vi.mock("./auth", async (importOriginal) => {
  const { AuthError } = await importOriginal<typeof import("./auth")>();
  return { AuthError };
});

beforeEach(() => {
  invalidateAllWorkspaces();
  vi.resetAllMocks();
  profile.stateCode = "27";
  profile.placeOfSupply = undefined;
  repo.getVersion.mockResolvedValue(BigInt(1));
  repo.hydrate.mockResolvedValue(new MemoryStore().snapshot());
  repo.loadSnapshot.mockImplementation(async (id: string) => ({
    version: await repo.getVersion(),
    profile: { id, name: "Test", legalName: "Test", ...profile },
    state: await repo.hydrate(),
  }));
});

describe("workspace commit visibility", () => {
  it("returns the authentication error when the snapshot has no business", async () => {
    repo.loadSnapshot.mockResolvedValueOnce({
      version: BigInt(0), profile: undefined, state: new MemoryStore().snapshot(),
    });
    await expect(loadWorkspace("missing")).rejects.toMatchObject({
      status: 401, code: "UNAUTHENTICATED", message: "Business not found.",
    });
  });

  it("fails closed when the coherent snapshot loader is unavailable", async () => {
    const loadSnapshot = repo.loadSnapshot;
    repo.loadSnapshot = undefined as never;
    try {
      await expect(loadWorkspace("test")).rejects.toBeInstanceOf(TypeError);
      expect(repo.getVersion).not.toHaveBeenCalled();
      expect(repo.hydrate).not.toHaveBeenCalled();
    } finally {
      repo.loadSnapshot = loadSnapshot;
    }
  });

  it.each([
    { stateCode: "27-Maharashtra", placeOfSupply: undefined, expected: "27" },
    { stateCode: "", placeOfSupply: "29-Karnataka", expected: "29" },
  ])("normalizes legacy tax profile $stateCode / $placeOfSupply", async ({ stateCode, placeOfSupply, expected }) => {
    profile.stateCode = stateCode;
    profile.placeOfSupply = placeOfSupply;
    expect((await loadWorkspace("test")).sellerState).toBe(expected);
  });

  it("replays a committed key with a stale version without repeating its mutation", async () => {
    repo.persist.mockResolvedValue(BigInt(2));
    const execute = vi.fn(() => ({ receiptId: "receipt-1" }));
    const command = (workspace: Awaited<ReturnType<typeof loadWorkspace>>) =>
      workspace.services.idempotency.run("test", "receipt.record", "key-1", "hash-1", execute);
    const replay = { operation: "receipt.record", key: "key-1", requestHash: "hash-1" };
    await runCommand("test", BigInt(1), command, replay);
    repo.getVersion.mockResolvedValue(BigInt(2));
    const retried = await runCommand("test", BigInt(1), command, replay);
    expect(retried.result).toEqual({ result: { receiptId: "receipt-1" }, replayed: true });
    expect(execute).toHaveBeenCalledOnce();
    expect(repo.persist).toHaveBeenCalledOnce();
  });

  it("replays a record persisted under the legacy request digest across a canonicalization rollout", async () => {
    // A record committed before canonicalized hashing (key order dependent) must
    // still replay once the deployment stores the canonicalized digest.
    const body = { amount: "10.00", method: "CASH", businessDate: "2026-11-01" };
    const canonical = requestHash(body);
    const legacy = legacyRequestHash(body);
    const fixture = new MemoryStore();
    fixture.putRecord({ businessId: "test", operation: "receipt.record", key: "legacy-key", requestHash: legacy, response: { receiptId: "receipt-legacy" }, createdAt: "2026-01-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z" });
    repo.hydrate.mockResolvedValue(fixture.snapshot());
    repo.getVersion.mockResolvedValue(BigInt(2));
    const execute = vi.fn(() => ({ receiptId: "receipt-new" }));
    const replay = { operation: "receipt.record", key: "legacy-key", requestHash: canonical, legacyRequestHash: legacy };
    const command = (workspace: Awaited<ReturnType<typeof loadWorkspace>>) =>
      executeIdempotent(workspace, "test", "receipt.record", "legacy-key", body, execute);
    const retried = await runCommand("test", BigInt(1), command, replay);
    expect(retried.result).toEqual({ result: { receiptId: "receipt-legacy" }, replayed: true });
    expect(execute).not.toHaveBeenCalled();
    expect(repo.persist).not.toHaveBeenCalled();
  });

  it("does not replay a legacy digest when the retried request carries a different body", async () => {
    const stored = { amount: "10.00", method: "CASH", businessDate: "2026-11-01" };
    const other = { amount: "11.00", method: "CASH", businessDate: "2026-11-02" };
    const fixture = new MemoryStore();
    fixture.putRecord({ businessId: "test", operation: "receipt.record", key: "legacy-key", requestHash: legacyRequestHash(stored), response: { receiptId: "receipt-legacy" }, createdAt: "2026-01-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z" });
    repo.hydrate.mockResolvedValue(fixture.snapshot());
    repo.getVersion.mockResolvedValue(BigInt(2));
    const execute = vi.fn();
    const replay = { operation: "receipt.record", key: "legacy-key", requestHash: requestHash(other), legacyRequestHash: legacyRequestHash(other) };
    const command = (workspace: Awaited<ReturnType<typeof loadWorkspace>>) =>
      executeIdempotent(workspace, "test", "receipt.record", "legacy-key", other, execute);
    await expect(runCommand("test", BigInt(1), command, replay)).rejects.toMatchObject({ name: "VersionConflictError" });
    expect(execute).not.toHaveBeenCalled();
    expect(repo.persist).not.toHaveBeenCalled();
  });

  it("still rejects stale versions for a new key before executing any mutation", async () => {
    const execute = vi.fn();
    await expect(runCommand("test", BigInt(0), execute, { operation: "receipt.record", key: "new-key", requestHash: "new-hash" })).rejects.toBeInstanceOf(Error);
    expect(execute).not.toHaveBeenCalled();
    expect(repo.persist).not.toHaveBeenCalled();
  });

  it("never persists writes attempted through the stale replay path", async () => {
    const fixture = new MemoryStore();
    fixture.putRecord({ businessId: "test", operation: "receipt.record", key: "known-key", requestHash: "hash", response: {}, createdAt: "2026-01-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z" });
    repo.hydrate.mockResolvedValue(fixture.snapshot());
    const command = runCommand("test", BigInt(0), workspace => seedChartForBusiness(workspace.store, "test", "Test bank"), { operation: "receipt.record", key: "known-key", requestHash: "hash" });
    await expect(command).rejects.toMatchObject({ name: "VersionConflictError" });
    expect(repo.persist).not.toHaveBeenCalled();
    expect((await loadWorkspace("test")).store.snapshot().accounts).toHaveLength(0);
  });

  it.each([
    { operation: "receipt.record", hash: "changed", expiresAt: "2099-01-01T00:00:00Z" },
    { operation: "receipt.record", hash: "hash", expiresAt: "2000-01-01T00:00:00Z" },
    { operation: "another.operation", hash: "hash", expiresAt: "2099-01-01T00:00:00Z" },
  ])("rejects stale replay for $operation / $hash / $expiresAt", async ({ operation, hash, expiresAt }) => {
    const fixture = new MemoryStore();
    fixture.putRecord({ businessId: "test", operation: "receipt.record", key: "known-key", requestHash: "hash", response: {}, createdAt: "1999-01-01T00:00:00Z", expiresAt });
    repo.hydrate.mockResolvedValue(fixture.snapshot());
    const execute = vi.fn();
    await expect(runCommand("test", BigInt(0), execute, { operation, key: "known-key", requestHash: hash })).rejects.toMatchObject({ name: "VersionConflictError" });
    expect(execute).not.toHaveBeenCalled();
    expect(repo.persist).not.toHaveBeenCalled();
  });

  it("never exposes a command's uncommitted changes to concurrent readers", async () => {
    let rejectPersist!: (error: Error) => void;
    repo.persist.mockImplementation(() => new Promise((_resolve, reject) => { rejectPersist = reject; }));
    await loadWorkspace("test");
    const command = runCommand("test", BigInt(1), workspace => seedChartForBusiness(workspace.store, "test", "Test bank"));
    const rejected = expect(command).rejects.toThrow("Commit failed");
    await vi.waitFor(() => expect(repo.persist).toHaveBeenCalledOnce());
    try {
      const read = await loadWorkspace("test");
      expect(read.store.snapshot().accounts).toHaveLength(0);
    } finally {
      rejectPersist(new Error("Commit failed"));
      await rejected;
    }
    expect((await loadWorkspace("test")).store.snapshot().accounts).toHaveLength(0);
  });

  it("publishes the new working set only after persistence succeeds", async () => {
    let commit!: (version: bigint) => void;
    repo.persist.mockImplementation(() => new Promise<bigint>(resolve => { commit = resolve; }));
    const before = await loadWorkspace("test");
    const command = runCommand("test", BigInt(1), workspace => seedChartForBusiness(workspace.store, "test", "Test bank"));
    await vi.waitFor(() => expect(repo.persist).toHaveBeenCalledOnce());
    repo.getVersion.mockResolvedValue(BigInt(2));
    commit(BigInt(2));
    await command;
    const after = await loadWorkspace("test");
    expect(after.version).toBe(BigInt(2));
    expect(after.store.snapshot().accounts.length).toBeGreaterThan(0);
    expect(before.store.snapshot().accounts).toHaveLength(0);
  });

  it("replays an in-flight retry whose record was hashed before canonicalization", async () => {
    const body = { amount: "10.00", partyId: "party", allocations: [{ invoiceId: "invoice", amount: "1.00" }] };
    const fixture = new MemoryStore();
    fixture.putRecord({
      businessId: "test", operation: "receipt.record", key: "legacy-key",
      requestHash: legacyRequestHash(body), response: { receiptId: "legacy-receipt" },
      createdAt: "2026-01-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z",
    });
    repo.hydrate.mockResolvedValue(fixture.snapshot());
    repo.getVersion.mockResolvedValue(BigInt(2));
    const execute = vi.fn();
    const command = runCommand("test", BigInt(2), workspace =>
      executeIdempotent(workspace, "test", "receipt.record", "legacy-key", body, execute),
      { operation: "receipt.record", key: "legacy-key", requestHash: requestHash(body), legacyRequestHash: legacyRequestHash(body) },
    );
    expect((await command).result).toEqual({ result: { receiptId: "legacy-receipt" }, replayed: true });
    expect(execute).not.toHaveBeenCalled();
    expect(repo.persist).not.toHaveBeenCalled();
  });

  it("accepts a legacy-hashed record after the caller's version went stale", async () => {
    const body = { supplierPartyId: "party", billDate: "2026-11-01", lines: [{ description: "Test", hsn: "8479", quantity: "1", unit: "NOS", unitPrice: "100.00" }] };
    const fixture = new MemoryStore();
    fixture.putRecord({
      businessId: "test", operation: "bill.post", key: "legacy-retry",
      requestHash: legacyRequestHash(body), response: { billId: "legacy-bill" },
      createdAt: "2026-01-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z",
    });
    repo.hydrate.mockResolvedValue(fixture.snapshot());
    repo.getVersion.mockResolvedValue(BigInt(3));
    const execute = vi.fn();
    const command = runCommand("test", BigInt(2), workspace =>
      executeIdempotent(workspace, "test", "bill.post", "legacy-retry", body, execute),
      { operation: "bill.post", key: "legacy-retry", requestHash: requestHash(body), legacyRequestHash: legacyRequestHash(body) },
    );
    expect((await command).result).toEqual({ result: { billId: "legacy-bill" }, replayed: true });
    expect(execute).not.toHaveBeenCalled();
    expect(repo.persist).not.toHaveBeenCalled();
  });

  it("does not accept a legacy record for different request content", async () => {
    const original = { amount: "10.00", partyId: "party" };
    const changed = { amount: "11.00", partyId: "party" };
    const fixture = new MemoryStore();
    fixture.putRecord({
      businessId: "test", operation: "receipt.record", key: "legacy-key",
      requestHash: legacyRequestHash(original), response: { receiptId: "legacy-receipt" },
      createdAt: "2026-01-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z",
    });
    repo.hydrate.mockResolvedValue(fixture.snapshot());
    repo.getVersion.mockResolvedValue(BigInt(3));
    const execute = vi.fn();
    const command = runCommand("test", BigInt(2), workspace =>
      executeIdempotent(workspace, "test", "receipt.record", "legacy-key", changed, execute),
      { operation: "receipt.record", key: "legacy-key", requestHash: requestHash(changed), legacyRequestHash: legacyRequestHash(changed) },
    );
    await expect(command).rejects.toMatchObject({ name: "VersionConflictError" });
    expect(execute).not.toHaveBeenCalled();
    expect(repo.persist).not.toHaveBeenCalled();
  });
});
