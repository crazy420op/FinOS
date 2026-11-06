// Cross-platform post-build step: copies static assets into the standalone
// output so `npm start` works. Uses Node fs APIs — runs identically on
// Windows, macOS and Linux (no cp/tee/shell required).
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const standalone = join(root, ".next", "standalone");

if (!existsSync(standalone)) {
  console.error("✗ .next/standalone not found — run `next build` first.");
  process.exit(1);
}

mkdirSync(join(standalone, ".next"), { recursive: true });
cpSync(join(root, ".next", "static"), join(standalone, ".next", "static"), {
  recursive: true,
});

if (existsSync(join(root, "public"))) {
  cpSync(join(root, "public"), join(standalone, "public"), { recursive: true });
}

console.log("✓ standalone output ready (.next/static + public copied)");
