import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateManifest, parseVitestJsonOutput } from "./ai-eval.mjs";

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
