import { defineConfig } from "vitest/config";

// Unit tests for the Next.js app's server modules (src/lib/server). The
// workspace packages under packages/ have their own vitest configs and are run
// via `npm test -w @finos/domain ...`; this config deliberately scopes to src/
// so the two suites stay separate.
export default defineConfig({
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
  // Same rationale as packages/*/vitest.config.ts: vitest must not load the
  // Next.js app's postcss.config.mjs (Tailwind v4 plugin format).
  css: { postcss: { plugins: [] } },
});
