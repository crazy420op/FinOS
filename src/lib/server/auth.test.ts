import { randomBytes, scryptSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { passwordHash, verifyStoredPassword } from "./auth";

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
