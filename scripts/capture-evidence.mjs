import { spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";

const defaultEvidenceDir = resolve(process.cwd(), ".eval-cache/evidence");
const evidenceDir = process.env.EVIDENCE_DIR || process.argv[2] || defaultEvidenceDir;
mkdirSync(evidenceDir, { recursive: true });
console.log(`[capture] Target evidence directory: ${evidenceDir}`);

const root = process.cwd();
const npmCli = process.env.npm_execpath || resolve(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");

const commands = [
  { name: "01-typecheck.txt", cmd: process.execPath, args: [npmCli, "run", "typecheck"] },
  { name: "02-typecheck-packages.txt", cmd: process.execPath, args: [npmCli, "run", "typecheck:packages"] },
  { name: "03-lint.txt", cmd: process.execPath, args: [npmCli, "run", "lint"] },
  { name: "04-test-tooling.txt", cmd: process.execPath, args: [npmCli, "run", "test:tooling"] },
  { name: "05-eval-runner-unit.txt", cmd: process.execPath, args: ["--test", "scripts/ai-eval.test.mjs"] },
  { name: "06-ai-eval-runner.txt", cmd: process.execPath, args: ["scripts/ai-eval.mjs"] },
  { name: "07-ai-eval-require-complete.txt", cmd: process.execPath, args: ["scripts/ai-eval.mjs", "--require-complete"] },
  { name: "08-test-server.txt", cmd: process.execPath, args: [npmCli, "run", "test:server"] },
  { name: "09-test-packages.txt", cmd: process.execPath, args: [npmCli, "run", "test:packages"] },
];

for (const c of commands) {
  console.log(`[capture] Running ${c.name}...`);
  const res = spawnSync(c.cmd, c.args, { cwd: root, encoding: "utf-8", maxBuffer: 100 * 1024 * 1024 });
  const content = [
    `=== Command: ${c.cmd} ${c.args.join(" ")} ===`,
    `Exit Code: ${res.status}`,
    `=== STDOUT ===`,
    res.stdout || "",
    `=== STDERR ===`,
    res.stderr || "",
  ].join("\n");
  writeFileSync(resolve(evidenceDir, c.name), content, "utf-8");
  console.log(`[capture] Saved ${c.name} (exit code ${res.status})`);
}

console.log("[capture] All evidence captured successfully.");
