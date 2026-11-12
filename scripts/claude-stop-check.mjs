import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function findProjectRoot(start) {
  let directory = resolve(start);
  while (true) {
    try {
      const pkg = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
      if (Array.isArray(pkg.workspaces) && pkg.scripts?.verify && pkg.scripts?.typecheck) return directory;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const parent = dirname(directory);
    if (parent === directory) throw new Error("Cannot locate the FinOS package root from the hook's working directory.");
    directory = parent;
  }
}

export function checkStop(input, run = spawnSync) {
  try {
    // cwd follows an active worktree; CLAUDE_PROJECT_DIR can still point at main.
    const root = findProjectRoot(input.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? scriptRoot);
    const require = createRequire(join(root, "package.json"));
    const compiler = require.resolve("typescript/bin/tsc");
    const result = run(process.execPath, [compiler, "--noEmit", "--pretty", "false"], {
      cwd: root, encoding: "utf8", timeout: 90_000, maxBuffer: 2 * 1024 * 1024,
    });
    if (!result.error && result.status === 0) return { exitCode: 0, message: "" };
    return {
      exitCode: 2,
      message: ["FinOS TypeScript check failed. Fix the errors before finishing.", result.stdout, result.stderr, result.error?.message]
        .filter(Boolean).join("\n").slice(0, 16000),
    };
  } catch (error) {
    return { exitCode: 2, message: `FinOS stop check could not run: ${error.message}` };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = checkStop(JSON.parse(readFileSync(0, "utf8")));
    if (result.message) console.error(result.message);
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error(`Invalid stop-hook input: ${error.message}`);
    process.exitCode = 2;
  }
}
