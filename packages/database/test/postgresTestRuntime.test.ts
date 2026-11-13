import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assertDisposableTestDatabaseUrl } from "./support/postgresRuntime.js";

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));

function testFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return testFiles(path);
    return entry.isFile() && /\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}

describe("PostgreSQL integration-test safety", () => {
  it("accepts only explicitly disposable FinOS database names", () => {
    expect(assertDisposableTestDatabaseUrl(
      "postgresql://postgres:synthetic@127.0.0.1:5432/finos_test",
    ).pathname).toBe("/finos_test");
    expect(assertDisposableTestDatabaseUrl(
      "postgresql://postgres:synthetic@127.0.0.1:5432/finos_test_irn_20261113",
    ).pathname).toBe("/finos_test_irn_20261113");

    expect(() => assertDisposableTestDatabaseUrl(
      "postgresql://postgres:synthetic@127.0.0.1:5432/finos",
    )).toThrow(/disposable test database/i);
    expect(() => assertDisposableTestDatabaseUrl(
      "postgresql://postgres:synthetic@127.0.0.1:5432/postgres",
    )).toThrow(/disposable test database/i);
    expect(() => assertDisposableTestDatabaseUrl(
      "postgresql://postgres:synthetic@127.0.0.1:5432/template1",
    )).toThrow(/disposable test database/i);
    expect(() => assertDisposableTestDatabaseUrl(
      "https://example.test/finos_test",
    )).toThrow(/PostgreSQL connection string/i);
  });

  it("does not reveal a rejected connection secret", () => {
    const secret = "do-not-print-this-password";
    try {
      assertDisposableTestDatabaseUrl(`postgresql://postgres:${secret}@127.0.0.1:5432/finos`);
      expect.unreachable("the production database URL must be rejected");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).not.toContain(secret);
    }
  });

  it("contains no global finos_app password mutation in integration tests", () => {
    const forbidden = new RegExp(
      ["ALTER", "ROLE", "finos_app", "PASSWORD"].join("\\s+"),
      "i",
    );
    const candidates = [
      ...testFiles(join(repositoryRoot, "src")),
      ...testFiles(join(repositoryRoot, "packages", "database", "test")),
    ];
    const violations = candidates
      .filter((path) => path !== fileURLToPath(import.meta.url))
      .filter((path) => forbidden.test(readFileSync(path, "utf8")))
      .map((path) => relative(repositoryRoot, path));

    expect(violations).toEqual([]);
  });

  it("runs database migrations only through the isolated-cluster safety helper", () => {
    const directMigrationReference = "scripts/migrate.mjs";
    const helperPath = join(repositoryRoot, "packages", "database", "test", "support", "postgresRuntime.ts");
    const candidates = [
      ...testFiles(join(repositoryRoot, "src")),
      ...testFiles(join(repositoryRoot, "packages", "database", "test")),
    ];
    const violations = candidates
      .filter((path) => path !== fileURLToPath(import.meta.url))
      .filter((path) => path !== helperPath)
      .filter((path) => readFileSync(path, "utf8").includes(directMigrationReference))
      .map((path) => relative(repositoryRoot, path));

    expect(violations).toEqual([]);
  });

  it("never silently skips the real PostgreSQL invariants", () => {
    const integrationSuites = [
      join(repositoryRoot, "packages", "database", "test", "outboxDelivery.integration.test.ts"),
      join(repositoryRoot, "packages", "database", "test", "roundtrip.test.ts"),
      join(repositoryRoot, "packages", "database", "test", "workspaceSnapshot.integration.test.ts"),
      join(repositoryRoot, "packages", "database", "test", "gstTaxFacts.integration.test.ts"),
      join(repositoryRoot, "src", "lib", "server", "backgroundJobs.integration.test.ts"),
      join(repositoryRoot, "src", "lib", "server", "gstOperations.integration.test.ts"),
    ];
    const violations = integrationSuites
      .filter((path) => /describe\s*\.\s*skipIf|FINOS_TEST_DATABASE_URL/.test(readFileSync(path, "utf8")))
      .map((path) => relative(repositoryRoot, path));

    expect(violations).toEqual([]);
  });
});
