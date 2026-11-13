import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { runVerification } from "./verify.mjs";
import { checkStop } from "./claude-stop-check.mjs";

test("verification stops at the first failed check", () => {
  const tasks = [];
  const code = runVerification([], {
    npmCli: "npm cli with spaces.js", log: () => {},
    run: (_node, args, options) => {
      assert.equal(options.shell, undefined);
      assert.equal(args[0], "npm cli with spaces.js");
      tasks.push(args[2]);
      return { status: args[2] === "typecheck" ? 1 : 0 };
    },
  });
  assert.equal(code, 1);
  assert.deepEqual(tasks, ["build:packages", "typecheck"]);
});

test("verification includes optional checks only when requested", () => {
  for (const args of [[], ["--build", "--ui"]]) {
    const tasks = [];
    assert.equal(runVerification(args, {
      npmCli: "npm.js", log: () => {}, run: (_node, command) => { tasks.push(command[2]); return { status: 0 }; },
    }), 0);
    assert.equal(tasks.includes("build"), args.includes("--build"));
    assert.equal(tasks.includes("test:ui"), args.includes("--ui"));
    assert.ok(tasks.indexOf("build:packages") < tasks.indexOf("typecheck"));
  }
});

test("verification rejects unknown options and launch failures", () => {
  assert.throws(() => runVerification(["--skip-tests"], { npmCli: "npm.js" }), /Unknown/);
  assert.equal(runVerification([], { npmCli: "npm.js", log: () => {}, run: () => ({ error: new Error("Cannot spawn npm") }) }), 1);
});

test("stop check follows a worktree cwd and propagates compiler outcomes without a shell", () => {
  const root = mkdtempSync(join(tmpdir(), "finos hook fixture "));
  try {
    mkdirSync(join(root, "src"));
    mkdirSync(join(root, "node_modules/typescript/bin"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ workspaces: [], scripts: { verify: "node scripts/verify.mjs", typecheck: "tsc --noEmit" } }));
    writeFileSync(join(root, "node_modules/typescript/bin/tsc"), "// fixture compiler");
    for (const status of [0, 1]) {
      const result = checkStop({ cwd: join(root, "src"), stop_hook_active: true }, (_node, args, options) => {
        assert.equal(options.cwd, root);
        assert.equal(options.shell, undefined);
        assert.ok(args[0].startsWith(root));
        return { status, stdout: status ? "TS2322: regression" : "" };
      });
      assert.equal(result.exitCode, status ? 2 : 0);
      if (status) assert.match(result.message, /TS2322/);
    }
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    rmSync(root, { recursive: true, force: true });
  }
});

test("stop check blocks a real type error and passes after the source is fixed", () => {
  const root = mkdtempSync(join(tmpdir(), "finos compiler fixture "));
  try {
    mkdirSync(join(root, "node_modules/typescript/bin"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ workspaces: [], scripts: { verify: "node scripts/verify.mjs", typecheck: "tsc --noEmit" } }));
    writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, types: [], skipLibCheck: true }, include: ["sample.ts"] }));
    const compiler = createRequire(import.meta.url).resolve("typescript/lib/tsc.js");
    writeFileSync(join(root, "node_modules/typescript/bin/tsc"), `require(${JSON.stringify(compiler)});`);
    writeFileSync(join(root, "sample.ts"), 'const balance: number = "wrong";');
    const failed = checkStop({ cwd: root });
    assert.equal(failed.exitCode, 2);
    assert.match(failed.message, /TS2322/);
    writeFileSync(join(root, "sample.ts"), "const balance: number = 100;");
    assert.equal(checkStop({ cwd: root }).exitCode, 0);
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    rmSync(root, { recursive: true, force: true });
  }
});

test("stop check blocks on launch errors or invalid working directories", () => {
  assert.equal(checkStop({ cwd: process.cwd() }, () => ({ error: new Error("Timed out"), status: null })).exitCode, 2);
  assert.equal(checkStop({ cwd: join(tmpdir(), "missing-finos-directory") }).exitCode, 2);
});

test("strict database verification refuses an unavailable Docker daemon before spawning checks", () => {
  let ran = false;
  assert.throws(() => runVerification(["--require-db"], {
    npmCli: "npm.js",
    env: {},
    docker: () => ({ status: 1 }),
    run: () => { ran = true; return { status: 0 }; },
  }), /Docker is required/);
  assert.equal(ran, false);
});

test("strict database verification passes its explicit environment to every check", () => {
  const env = { FINOS_TEST_DATABASE_URL: "postgresql://test@localhost/finos_test" };
  let count = 0;
  assert.equal(runVerification(["--require-db"], {
    npmCli: "npm.js",
    env,
    docker: () => ({ status: 0 }),
    log: () => {},
    run: (_node, _args, options) => { assert.equal(options.env, env); count++; return { status: 0 }; },
  }), 0);
  assert.equal(count, 7);
});
