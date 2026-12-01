import { createHash, randomBytes, scryptSync } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
const { authQuery } = vi.hoisted(() => ({ authQuery: vi.fn() }));
vi.mock("./authDb", () => ({ authPool: () => ({ query: authQuery }) }));
import { authenticateApiKey, passwordHash, roleHasPermission, sameOrigin, sessionTokenFromRequest, verifyStoredPassword } from "./auth";
import { POST as logout } from "../../app/api/auth/logout/route";

describe("request authentication boundaries", () => {
  it("uses the configured public origin behind a TLS proxy without trusting forwarded headers", () => {
    vi.stubEnv("FINOS_PUBLIC_ORIGIN", "https://pilot.nomadictech.space");
    try {
      expect(sameOrigin(new Request("http://web:3000/api", { headers: { origin: "https://pilot.nomadictech.space" } }))).toBe(true);
      expect(sameOrigin(new Request("http://web:3000/api", { headers: { origin: "https://evil.example", "x-forwarded-host": "evil.example" } }))).toBe(false);
    } finally { vi.unstubAllEnvs(); }
  });
  it("keeps inventory writes separate from read-only support and staff", () => {
    for (const role of ["OWNER", "ACCOUNTANT"] as const) {
      expect(roleHasPermission(role, "inventory.manage")).toBe(true);
      expect(roleHasPermission(role, "inventory.view")).toBe(true);
    }
    expect(roleHasPermission("SUPPORT", "inventory.view")).toBe(true);
    expect(roleHasPermission("SUPPORT", "inventory.manage")).toBe(false);
    expect(roleHasPermission("STAFF", "inventory.manage")).toBe(false);
  });
  it("keeps worker execution separate from staff and read-only permissions", () => {
    expect(roleHasPermission("OWNER", "jobs.process")).toBe(true);
    expect(roleHasPermission("ACCOUNTANT", "jobs.process")).toBe(true);
    expect(roleHasPermission("STAFF", "jobs.process")).toBe(false);
    expect(roleHasPermission("SUPPORT", "jobs.process")).toBe(false);
  });
  it("treats a malformed encoded session cookie as absent", () => {
    expect(sessionTokenFromRequest(new Request("https://app.test", { headers: { cookie: "finos_session=%E0%A4%A" } }))).toBeUndefined();
  });

  it("rejects malformed CSRF cookies during logout without throwing", async () => {
    const response = await logout(new Request("https://app.test/api/auth/logout", { method: "POST", headers: { cookie: "finos_csrf=%E0%A4%A", "x-csrf-token": "token" } }));
    expect(response.status).toBe(403);
  });

  it("requires both scheme and host to match an explicit origin", () => {
    expect(sameOrigin(new Request("https://app.test", { headers: { origin: "http://app.test" } }))).toBe(false);
    expect(sameOrigin(new Request("https://app.test", { headers: { origin: "https://app.test" } }))).toBe(true);
  });
});

// Round-trip and migration coverage for the stored password formats:
// current `scrypt$N$r$p$salt$hash` (N=2^16) and legacy `scrypt$salt$hash`
// (Node default N=2^14), which must still verify and report an upgrade hash.
describe("stored password hashes", () => {
  it("round-trips a password in the current self-describing format", async () => {
    const stored = await passwordHash("correct horse battery staple");
    expect(stored).toMatch(/^scrypt\$65536\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    const verified = await verifyStoredPassword("correct horse battery staple", stored);
    expect(verified.valid).toBe(true);
    expect(verified.upgradedHash).toBeUndefined();
  });

  it("rejects a wrong password in the current format", async () => {
    const stored = await passwordHash("correct horse battery staple");
    const verified = await verifyStoredPassword("wrong password entirely", stored);
    expect(verified.valid).toBe(false);
    expect(verified.upgradedHash).toBeUndefined();
  });

  it("verifies a legacy-cost hash and reports the transparent upgrade", async () => {
    // Written the way seed data and rows before the cost raise stored hashes:
    // Node's scrypt defaults (N=2^14, r=8, p=1), `scrypt$salt$hash`.
    const salt = randomBytes(16).toString("hex");
    const legacy = `scrypt$${salt}$${scryptSync("legacy secret", salt, 32).toString("hex")}`;
    expect(legacy.split("$")).toHaveLength(3);
    const verified = await verifyStoredPassword("legacy secret", legacy);
    expect(verified.valid).toBe(true);
    expect(verified.upgradedHash).toBeDefined();
    expect(verified.upgradedHash).toMatch(/^scrypt\$65536\$8\$1\$/);
    // The upgraded hash verifies with no further upgrade pending.
    const reverified = await verifyStoredPassword("legacy secret", verified.upgradedHash!);
    expect(reverified.valid).toBe(true);
    expect(reverified.upgradedHash).toBeUndefined();
  });

  it("rejects a wrong password against a legacy hash without proposing an upgrade", async () => {
    const salt = randomBytes(16).toString("hex");
    const legacy = `scrypt$${salt}$${scryptSync("legacy secret", salt, 32).toString("hex")}`;
    const verified = await verifyStoredPassword("not the password", legacy);
    expect(verified.valid).toBe(false);
    expect(verified.upgradedHash).toBeUndefined();
  });

  it("fails closed on malformed stored hashes", async () => {
    for (const stored of ["", "plaintext", "argon2$abc$def", "scrypt$only-two", `scrypt$${"9".repeat(30)}$8$1$ab$cd`, "scrypt$1$8$1$salt$deadbeef"]) {
      const verified = await verifyStoredPassword("anything", stored);
      expect(verified.valid).toBe(false);
      expect(verified.upgradedHash).toBeUndefined();
    }
  });
});

describe("API key authentication", () => {
  const syntheticKey = "finos_synthetic_test_key_r13";
  const digest = createHash("sha256").update(syntheticKey).digest("hex");

  beforeEach(() => {
    authQuery.mockReset();
  });

  it("looks up an active key by SHA-256 digest instead of scanning all keys", async () => {
    authQuery
      .mockResolvedValueOnce({
        rows: [{ id: "key-1", business_id: "biz-1", key_hash: digest, permissions: ["sales.view"] }],
      })
      .mockResolvedValueOnce({ rows: [] });

    const auth = await authenticateApiKey(
      new Request("https://app.test/api/v1/state", {
        headers: { Authorization: `Bearer ${syntheticKey}`, "x-business-id": "biz-1" },
      }),
      "sales.view",
    );

    expect(auth).toEqual({ businessId: "biz-1", keyId: "key-1" });
    expect(authQuery).toHaveBeenCalledTimes(2);
    expect(authQuery.mock.calls[0][0]).toMatch(/WHERE\s+key_hash\s*=\s*\$1\s+AND\s+active/i);
    expect(authQuery.mock.calls[0][1]).toEqual([digest]);
    expect(authQuery.mock.calls[1][0]).toMatch(/UPDATE\s+finos\.api_keys\s+SET\s+last_used_at\s*=\s*now\(\)/i);
    expect(authQuery.mock.calls[1][1]).toEqual(["key-1"]);
  });

  it("rejects missing API keys without querying the database", async () => {
    await expect(authenticateApiKey(new Request("https://app.test/api/v1/state"))).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
    });
    expect(authQuery).not.toHaveBeenCalled();
  });

  it("rejects revoked or unknown API keys before updating last_used_at", async () => {
    authQuery.mockResolvedValueOnce({ rows: [] });

    await expect(
      authenticateApiKey(new Request("https://app.test/api/v1/state", { headers: { "x-api-key": syntheticKey } })),
    ).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(authQuery).toHaveBeenCalledTimes(1);
    expect(authQuery.mock.calls[0][1]).toEqual([digest]);
  });

  it("rejects a mismatched stored digest even if returned by the store", async () => {
    const otherDigest = createHash("sha256").update("different-synthetic-key").digest("hex");
    authQuery.mockResolvedValueOnce({
      rows: [{ id: "key-1", business_id: "biz-1", key_hash: otherDigest, permissions: ["sales.view"] }],
    });

    await expect(
      authenticateApiKey(new Request("https://app.test/api/v1/state", { headers: { "x-api-key": syntheticKey } })),
    ).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(authQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects keys lacking the required permission scope before recording use", async () => {
    authQuery.mockResolvedValueOnce({
      rows: [{ id: "key-1", business_id: "biz-1", key_hash: digest, permissions: ["sales.view"] }],
    });

    await expect(
      authenticateApiKey(
        new Request("https://app.test/api/v1/invoices", { headers: { "x-api-key": syntheticKey } }),
        "sales.post",
      ),
    ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(authQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects cross-business requests even when the key has the required scope", async () => {
    authQuery.mockResolvedValueOnce({
      rows: [{ id: "key-1", business_id: "biz-1", key_hash: digest, permissions: ["sales.post"] }],
    });

    await expect(
      authenticateApiKey(
        new Request("https://app.test/api/v1/invoices", {
          headers: { "x-api-key": syntheticKey, "x-business-id": "biz-2" },
        }),
        "sales.post",
      ),
    ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(authQuery).toHaveBeenCalledTimes(1);
  });
});
