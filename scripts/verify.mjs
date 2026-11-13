import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function runVerification(args, { run = spawnSync, docker = spawnSync, npmCli = process.env.npm_execpath, log = console.log, env = process.env } = {}) {
  if (!npmCli) throw new Error("Run this check with npm run verify so the npm CLI is available.");
  const unknown = args.filter(arg => !["--build", "--ui", "--require-db"].includes(arg));
  if (unknown.length) throw new Error(`Unknown verification option: ${unknown.join(", ")}`);
  if (args.includes("--require-db")) {
    const dockerCheck = docker("docker", ["info"], { stdio: "ignore" });
    if (dockerCheck.error || dockerCheck.status !== 0) {
      throw new Error("Docker is required for disposable PostgreSQL integration verification.");
    }
  }
  log("[verify] Database integration suites use isolated disposable Docker PostgreSQL clusters.");
  const tasks = ["build:packages", "typecheck", "typecheck:packages", "lint", "test:tooling", "test:server", "test:packages"];
  if (args.includes("--build")) tasks.push("build");
  if (args.includes("--ui")) tasks.push("test:ui");
  for (const task of tasks) {
    log(`[verify] npm run ${task}`);
    // Invoke npm's JS entrypoint directly: no .cmd shim or shell quoting.
    const result = run(process.execPath, [npmCli, "run", task], { cwd: root, stdio: "inherit", env });
    if (result.error || result.status !== 0) {
      log(`[verify] ${task} failed${result.error ? `: ${result.error.message}` : ""}.`);
      return 1;
    }
  }
  log("[verify] All requested checks passed. Report any skipped integration tests separately.");
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = runVerification(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
