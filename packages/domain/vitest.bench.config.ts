import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Store benchmarks are opt-in:
//   npx vitest run --config packages/domain/vitest.bench.config.ts
// The regular domain suite excludes `bench/**` so measurement runs never slow
// down correctness checks. Pin the root to this package so the documented
// command also works from the repository root.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: {
    environment: "node",
    include: ["bench/**/*.bench.ts"],
    css: { postcss: { plugins: [] } },
  },
});
