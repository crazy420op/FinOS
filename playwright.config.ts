import { defineConfig } from "@playwright/test";

const explicitUrl = process.env.FINOS_TEST_URL;
const port = process.env.PORT ?? (explicitUrl ? new URL(explicitUrl).port || (new URL(explicitUrl).protocol === "https:" ? "443" : "80") : "3000");
const testUrl = explicitUrl ?? `http://localhost:${port}`;
const parsedUrl = new URL(testUrl);
if (explicitUrl && process.env.PORT && port !== (parsedUrl.port || (parsedUrl.protocol === "https:" ? "443" : "80"))) {
  throw new Error("FINOS_TEST_URL conflicts with PORT");
}
const isCustomUrl = Boolean(process.env.FINOS_TEST_URL);
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: {
    baseURL: testUrl,
    channel: process.platform === "win32" ? "msedge" : undefined,
    viewport: { width: 320, height: 800 },
    reducedMotion: "reduce",
  },
  // The release harness owns the production server's startup and teardown.
  ...(explicitUrl && process.env.FINOS_TEST_PRODUCTION === "1" ? {} : { webServer: {
    command: `npx next dev -p ${port}`,
    url: testUrl,
    reuseExistingServer: !isCI && !isCustomUrl,
    timeout: 120000,
  } }),
});
