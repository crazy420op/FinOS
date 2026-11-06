import { defineConfig } from "vitest/config";

// Same rationale as packages/domain/vitest.config.ts: no CSS transformer, and
// vitest must not walk up into the Next.js app's postcss.config.mjs.
export default defineConfig({
  test: { environment: "node" },
  css: { postcss: { plugins: [] } },
});
