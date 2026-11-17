import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("uses the release harness server in CI without starting a dev server", async () => {
  vi.stubEnv("CI", "true");
  vi.stubEnv("FINOS_TEST_URL", "http://127.0.0.1:45023");
  vi.stubEnv("FINOS_TEST_PRODUCTION", "1");
  const { default: config } = await import("../../playwright.config");
  expect(config.use?.baseURL).toBe("http://127.0.0.1:45023");
  expect(config.webServer).toBeUndefined();
});

it.each([
  ["", "", true],
  ["true", "", false],
  ["", "http://127.0.0.1:45023", false],
])("preserves dev server ownership for CI=%s and URL=%s", async (ci, url, reuse) => {
  vi.stubEnv("CI", ci);
  vi.stubEnv("FINOS_TEST_URL", url || undefined);
  vi.stubEnv("FINOS_TEST_PRODUCTION", undefined);
  vi.stubEnv("PORT", undefined);
  const { default: config } = await import("../../playwright.config");
  expect(config.webServer).toMatchObject({
    command: `npx next dev -p ${url ? "45023" : "3000"}`,
    url: url || "http://localhost:3000",
    reuseExistingServer: reuse,
  });
});
