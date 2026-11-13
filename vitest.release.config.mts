import { defineConfig } from "vitest/config";
export default defineConfig({
  test: { environment: "node", include: ["scripts/release.test.ts"], testTimeout: 180000 },
  css: { postcss: { plugins: [] } },
});
