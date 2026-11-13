import { defineConfig } from "vitest/config";

// Same rationale as packages/domain/vitest.config.ts: no CSS transformer, and
// vitest must not walk up into the Next.js app's postcss.config.mjs.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    fileParallelism: false,
  },
  css: { postcss: { plugins: [] } },
});
