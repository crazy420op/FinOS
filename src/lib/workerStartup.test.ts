import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function start(overrides: Record<string, string>) {
  return spawnSync(process.execPath, [fileURLToPath(new URL("../../apps/worker/dist/production.js", import.meta.url))], {
    env: { ...process.env, NODE_ENV: "production", DATABASE_URL: "postgresql://unreachable.invalid/forbidden", FINOS_DATABASE_URL: "postgresql://unreachable.invalid/forbidden", FINOS_WORKER_DATABASE_URL: "", FINOS_WORKER_BUSINESS_ID: "", FINOS_WORKER_BASE_URL: "", FINOS_WORKER_API_KEY: "", ...overrides },
    encoding: "utf8", timeout: 10000, windowsHide: true,
  });
}
it("does not fall back to an application's database when worker configuration is absent", () => {
  const result = start({});
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("FINOS_WORKER_DATABASE_URL is required");
  expect(result.stderr).not.toContain("getaddrinfo");
  expect(result.stdout).toBe("");
});
it("requires explicit service credentials before opening a configured database", () => {
  const result = start({
    FINOS_WORKER_DATABASE_URL: "postgresql://finos_worker:fixture-secret@unreachable.invalid/forbidden?sslmode=verify-full",
    FINOS_WORKER_BUSINESS_ID: "11111111-1111-4111-8111-111111111111",
    FINOS_WORKER_BASE_URL: "http://127.0.0.1:3000",
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("FINOS_WORKER_API_KEY is required");
  expect(result.stderr).not.toContain("getaddrinfo");
});
