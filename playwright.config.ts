import { defineConfig } from "@playwright/test";

const testUrl = process.env.FINOS_TEST_URL ?? "http://localhost:3000";
const parsedUrl = new URL(testUrl);
const port = process.env.PORT ?? (parsedUrl.port || "3000");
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
  webServer: process.env.FINOS_TEST_PRODUCTION === "1" ? undefined : {
    command: `npx next dev -p ${port}`,
    url: testUrl,
    reuseExistingServer: !isCI && !isCustomUrl,
    timeout: 120000,
  },
});
