import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  test: {
    environment: "node",
    include: ["scripts/benchmark-party-balances.ts"],
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
