import { defineConfig } from "vitest/config";

// The integrations workspace is pure Node: no CSS transformer, and vitest must
// not walk up into the Next.js app's postcss.config.mjs (Tailwind v4's plugin is
// not a vite-loadable PostCSS plugin), so the postcss config is inlined empty.
export default defineConfig({
  test: { environment: "node", include: ["src/**/*.test.ts", "test/**/*.test.ts"] },
  css: { postcss: { plugins: [] } },
});
