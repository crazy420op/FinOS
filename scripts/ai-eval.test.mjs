import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateManifest, parseVitestJsonOutput, runAiEval } from "./ai-eval.mjs";

describe("Evaluation Runner: evaluateManifest", () => {
  const mockManifest = [
    {
      id: 1,
      title: "Test Case 1",
      expected: "Exact output",
      suite: "server",
      file: "src/foo.test.ts",
      leaf: "exact leaf test title",
      status: "VERIFIED",
    },
    {
      id: 2,
      title: "Test Case 2 (Unverified)",
      expected: "Gate fails",
      suite: "server",
      file: "src/bar.test.ts",
      leaf: "drift eval",
      status: "UNVERIFIED",
      notes: "Requires external provider DPA",
    },
    {
      id: 3,
      title: "Test Case 3 (Browser)",
      expected: "Renders properly",
      suite: "browser",
      file: "e2e/test.spec.ts",
      leaf: "browser keyboard nav",
      status: "VERIFIED",
    },
  ];

  it("passes when all verified tests have status === 'passed'", () => {
    const assertions = [
      {
        file: "src/foo.test.ts",
        title: "exact leaf test title",
        fullName: "suite > exact leaf test title",
        status: "passed",
      },
    ];
    const browser = {
      tests: [
        {
          file: "e2e/test.spec.ts",
          title: "browser keyboard nav",
          fullName: "e2e > browser keyboard nav",
          status: "passed",
        },
      ],
      error: null,
      commitSha: "abc1234",
    };

    const result = evaluateManifest(mockManifest, { assertions, browser, requireComplete: false });
    assert.equal(result.summary.passed, 2);
    assert.equal(result.summary.unverified, 1);
    assert.equal(result.summary.failed, 0);
    assert.equal(result.exitCode, 0);
    assert.equal(result.cases[0].evaluation, "PASSED");
    assert.equal(result.cases[1].evaluation, "UNVERIFIED");
    assert.equal(result.cases[2].evaluation, "PASSED");
  });

  it("fails when test assertion status is 'skipped' or 'todo'", () => {
    const assertions = [
      {
        file: "src/foo.test.ts",
        title: "exact leaf test title",
        fullName: "suite > exact leaf test title",
        status: "skipped", // Skipped must NEVER pass
      },
    ];
    const browser = { tests: [], error: "Missing report" };

    const result = evaluateManifest(mockManifest, { assertions, browser });
    assert.equal(result.summary.failed, 1);
    assert.equal(result.cases[0].evaluation, "FAILED");
    assert.match(result.cases[0].reason, /status was "skipped"/);
    assert.equal(result.exitCode, 1);
  });

  it("fails when test assertion is missing or leaf name does not match", () => {
    const assertions = [
      {
        file: "src/foo.test.ts",
        title: "completely different title",
        fullName: "suite > completely different title",
        status: "passed",
      },
    ];
    const browser = { tests: [], error: null };

    const result = evaluateManifest(mockManifest, { assertions, browser });
    assert.equal(result.summary.failed, 2); // case 1 not found, case 3 not found
    assert.equal(result.cases[0].evaluation, "FAILED");
    assert.match(result.cases[0].reason, /not found in executed test results/);
    assert.equal(result.exitCode, 1);
  });

  it("fails with non-zero exit code when --require-complete is specified and unverified cases exist", () => {
    const assertions = [
      {
        file: "src/foo.test.ts",
        title: "exact leaf test title",
        status: "passed",
      },
    ];
    const browser = {
      tests: [
        {
          file: "e2e/test.spec.ts",
          title: "browser keyboard nav",
          status: "passed",
        },
      ],
      error: null,
    };

    // Case 2 is honestly UNVERIFIED; in requireComplete mode, it must exit non-zero
    const result = evaluateManifest(mockManifest, { assertions, browser, requireComplete: true });
    assert.equal(result.summary.passed, 2);
    assert.equal(result.summary.unverified, 1);
    assert.equal(result.summary.failed, 0);
    assert.equal(result.exitCode, 1); // Exits 1 due to requireComplete
  });

  it("marks browser cases unverified when browser report is missing or stale", () => {
    const assertions = [
      {
        file: "src/foo.test.ts",
        title: "exact leaf test title",
        status: "passed",
      },
    ];
    const browser = {
      tests: [],
      error: "Stale browser report: commitSha deadbeef does not match current HEAD abc1234",
    };

    const result = evaluateManifest(mockManifest, { assertions, browser });
    assert.equal(result.cases[2].evaluation, "UNVERIFIED");
    assert.match(result.cases[2].reason, /Stale browser report/);
  });
});

describe("Evaluation Runner: parseVitestJsonOutput", () => {
  it("extracts assertions with exact status and normalized file paths", () => {
    const raw = JSON.stringify({
      testResults: [
        {
          name: "C:\\Users\\harsh\\repo\\src\\foo.test.ts",
          assertionResults: [
            { title: "test 1", fullName: "foo > test 1", status: "passed" },
            { title: "test 2", fullName: "foo > test 2", status: "failed" },
          ],
        },
      ],
    });

    const parsed = parseVitestJsonOutput(raw);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].file, "C:/Users/harsh/repo/src/foo.test.ts");
    assert.equal(parsed[0].status, "passed");
    assert.equal(parsed[1].status, "failed");
  });
});

describe("Evaluation Runner: runAiEval subprocess handling", () => {
  const passingVitestJson = JSON.stringify({
    testResults: [
      {
        name: "C:/test/sample.test.ts",
        assertionResults: [
          { title: "leaf test title", fullName: "leaf test title", status: "passed" },
        ],
      },
    ],
  });

  const testManifest = [
    {
      id: 1,
      title: "Mapped case",
      expected: "pass",
      suite: "server",
      file: "C:/test/sample.test.ts",
      leaf: "leaf test title",
      status: "VERIFIED",
    },
  ];

  it("exits 0 when child processes exit cleanly and mapped tests pass", () => {
    const logs = [];
    const logger = {
      log: (msg) => logs.push(msg),
      warn: (msg) => logs.push(msg),
      error: (msg) => logs.push(msg),
    };

    const mockSpawnSync = () => ({
      status: 0,
      stdout: passingVitestJson,
      stderr: "",
    });

    const exitCode = runAiEval([], {
      spawnSync: mockSpawnSync,
      manifest: testManifest,
      currentCommit: "abc1234",
      browser: { tests: [], error: null, commitSha: "abc1234" },
      logger,
    });

    assert.equal(exitCode, 0);
  });

  it("exits non-zero and preserves stderr when a child process exits with non-zero status (unmapped failure / crash)", () => {
    const errors = [];
    const logs = [];
    const logger = {
      log: (msg) => logs.push(msg),
      warn: (msg) => logs.push(msg),
      error: (msg) => errors.push(msg),
    };

    const mockSpawnSync = (bin, args) => {
      // Simulate server suite having an unmapped test crash or failure
      if (args.includes("src/lib/server/ai/")) {
        return {
          status: 1,
          stdout: passingVitestJson,
          stderr: "Vitest error: Uncaught TypeError in unmapped helper file",
        };
      }
      return {
        status: 0,
        stdout: passingVitestJson,
        stderr: "",
      };
    };

    const exitCode = runAiEval([], {
      spawnSync: mockSpawnSync,
      manifest: testManifest,
      currentCommit: "abc1234",
      browser: { tests: [], error: null, commitSha: "abc1234" },
      logger,
    });

    // Even though the mapped test passed, the runner MUST exit non-zero
    assert.equal(exitCode, 1);
    assert.ok(
      errors.some((e) => e.includes("Uncaught TypeError in unmapped helper file")),
      "Preserved child process stderr",
    );
    assert.ok(
      errors.some((e) => e.includes("Server test runner failed with exit code 1")),
      "Logged runner failure code",
    );
  });

  it("exits non-zero when child process encounters spawn error", () => {
    const errors = [];
    const logger = {
      log: () => {},
      warn: () => {},
      error: (msg) => errors.push(msg),
    };

    const mockSpawnSync = () => ({
      error: new Error("spawn ENOENT: vitest not found"),
      status: null,
      stdout: "",
      stderr: "Process killed: spawn ENOENT",
    });

    const exitCode = runAiEval([], {
      spawnSync: mockSpawnSync,
      manifest: testManifest,
      currentCommit: "abc1234",
      browser: { tests: [], error: null, commitSha: "abc1234" },
      logger,
    });

    assert.equal(exitCode, 1);
    assert.ok(
      errors.some((e) => e.includes("spawn ENOENT")),
      "Captured spawn error message",
    );
  });
});

it("rejects suffix paths and titles containing the expected leaf", () => {
  const manifest = [{ id: 1, file: "src/foo.test.ts", leaf: "exact", suite: "server", status: "VERIFIED" }];
  for (const assertion of [
    { file: "prefix/src/foo.test.ts", title: "exact", fullName: "exact", status: "passed" },
    { file: "src/foo.test.ts", title: "not exact", fullName: "suite exact", status: "passed" },
  ]) assert.equal(evaluateManifest(manifest, { assertions: [assertion] }).exitCode, 1);
});

it("rejects browser evidence from dirty or unresolved source", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const { loadBrowserReport, getCurrentCommitSha } = await import('./ai-eval.mjs');
  const cwd = mkdtempSync(join(tmpdir(), 'finos-provenance-'));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  try {
    git('init'); git('config', 'user.name', 'Synthetic Test'); git('config', 'user.email', 'test@example.invalid');
    writeFileSync(join(cwd, '.gitignore'), '.eval-cache/\n');
    git('add', '.gitignore'); git('commit', '-m', 'fixture');
    const sha = getCurrentCommitSha(cwd);
    mkdirSync(join(cwd, '.eval-cache'));
    writeFileSync(join(cwd, '.eval-cache/browser-report.json'), JSON.stringify({
      commitSha: sha, config: { rootDir: join(cwd, 'e2e') },
      suites: [{ file: 'sample.spec.ts', specs: [
        { file: 'sample.spec.ts', title: 'executed', tests: [{ results: [{ status: 'passed' }] }] },
        { file: 'sample.spec.ts', title: 'not executed', tests: [{ results: [] }] },
        { file: 'sample.spec.ts', title: 'no projects', tests: [] },
        { file: 'sample.spec.ts', title: 'missing results', tests: [{}] },
      ] }],
    }));
    assert.equal(loadBrowserReport(cwd, sha).error, null);
    assert.deepEqual(loadBrowserReport(cwd, sha).tests.map(({ file, status }) => ({ file, status })), [
      { file: 'e2e/sample.spec.ts', status: 'passed' },
      { file: 'e2e/sample.spec.ts', status: 'failed' },
      { file: 'e2e/sample.spec.ts', status: 'failed' },
      { file: 'e2e/sample.spec.ts', status: 'failed' },
    ]);
    assert.match(loadBrowserReport(cwd, '').error, /resolved HEAD/);
    writeFileSync(join(cwd, 'source.ts'), 'changed');
    assert.match(loadBrowserReport(cwd, sha).error, /clean working tree/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
