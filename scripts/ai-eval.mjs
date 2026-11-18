#!/usr/bin/env node

/**
 * FINOS AI Safety & Correctness Evaluation Runner (Appendix C)
 *
 * Consumes the single canonical manifest: src/lib/ai/eval/manifest.json.
 * Executes actual test runners (Vitest + Playwright) with JSON reporters.
 * Matches exact test file and leaf title, verifying assertion status === "passed".
 * Browser tests MUST run or consume explicit current-commit provenance-matched JSON.
 * Never inspects test source code with regex.
 */

import { spawnSync } from "node:child_process";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, "..");

export function loadManifest(manifestPath = resolve(root, "src/lib/ai/eval/manifest.json")) {
  if (!existsSync(manifestPath)) {
    throw new Error(`Eval manifest not found at ${manifestPath}`);
  }
  return JSON.parse(readFileSync(manifestPath, "utf-8"));
}

export function getCurrentCommitSha(cwd = root) {
  try {
    const res = spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8" });
    if (res.status === 0 && res.stdout) {
      return res.stdout.trim();
    }
  } catch {}
  return "";
}

export function parseVitestJsonOutput(rawOutput) {
  const assertions = [];
  if (!rawOutput) return assertions;

  try {
    const jsonStart = rawOutput.indexOf("{");
    if (jsonStart === -1) return assertions;
    const data = JSON.parse(rawOutput.slice(jsonStart));
    const testResults = data.testResults || [];

    for (const tr of testResults) {
      const rawFile = tr.name || "";
      const normalizedFile = rawFile.replace(/\\/g, "/");

      for (const assertion of tr.assertionResults || []) {
        assertions.push({
          file: normalizedFile,
          title: assertion.title || "",
          fullName: assertion.fullName || "",
          status: assertion.status || "unknown", // passed, failed, skipped, todo
        });
      }
    }
  } catch {}
  return assertions;
}

export function loadBrowserReport(cwd = root, currentCommitSha = "") {
  const candidates = [
    resolve(cwd, ".eval-cache/browser-report.json"),
    resolve(cwd, "playwright-report/results.json"),
  ];

  const status = spawnSync("git", ["status", "--porcelain", "--untracked-files=normal"], { cwd, encoding: "utf-8" });
  if (!currentCommitSha || currentCommitSha !== getCurrentCommitSha(cwd) || status.status !== 0 || status.stdout.trim()) {
    return { error: "Browser provenance requires a resolved HEAD and clean working tree", tests: [] };
  }
  for (const reportPath of candidates) {
    if (!existsSync(reportPath)) continue;

    try {
      const data = JSON.parse(readFileSync(reportPath, "utf-8"));
      // Validate provenance commitSha
      if (!data.commitSha) {
        return {
          error: `Browser report at ${relative(cwd, reportPath)} is missing required 'commitSha' provenance`,
          tests: [],
        };
      }
      if (currentCommitSha && data.commitSha !== currentCommitSha) {
        return {
          error: `Stale browser report: provenance commitSha (${data.commitSha}) does not match current HEAD (${currentCommitSha})`,
          tests: [],
        };
      }

      // Extract tests
      const tests = [];
      if (Array.isArray(data.tests)) {
        for (const t of data.tests) {
          tests.push({
            file: (t.file || "").replace(/\\/g, "/"),
            title: t.title || "",
            fullName: t.fullName || t.title || "",
            status: t.status || "unknown",
          });
        }
      } else if (Array.isArray(data.suites)) {
        // Standard Playwright JSON reporter format
        const reportRoot = resolve(cwd, data.config?.rootDir ?? ".");
        function extractFromSuites(suites, parentTitle = "") {
          for (const suite of suites) {
            const suiteTitle = parentTitle ? `${parentTitle} ${suite.title}` : suite.title;
            for (const spec of suite.specs || []) {
              const fullTitle = `${suiteTitle} ${spec.title}`.trim();
              const isPassed = spec.tests?.length > 0 && spec.tests.every((test) =>
                test.results?.length > 0 && test.results.every((r) => r.status === "passed")
              );
              tests.push({
                file: relative(cwd, resolve(reportRoot, spec.file || suite.file || "")).replace(/\\/g, "/"),
                title: spec.title,
                fullName: fullTitle,
                status: isPassed ? "passed" : "failed",
              });
            }
            if (suite.suites) extractFromSuites(suite.suites, suiteTitle);
          }
        }
        extractFromSuites(data.suites);
      }
      return { tests, error: null, commitSha: data.commitSha };
    } catch (err) {
      return { error: `Failed to parse browser report: ${err.message}`, tests: [] };
    }
  }

  return {
    error: "Browser execution report not found (.eval-cache/browser-report.json).",
    tests: [],
  };
}

export function evaluateManifest(manifest, { assertions = [], browser = { tests: [], error: null }, requireComplete = false } = {}) {
  let passedCount = 0;
  let unverifiedCount = 0;
  let failedCount = 0;
  const evaluatedCases = [];

  for (const c of manifest) {
    if (c.status === "UNVERIFIED") {
      unverifiedCount++;
      evaluatedCases.push({
        ...c,
        evaluation: "UNVERIFIED",
        reason: c.notes || "Explicitly marked unverified",
      });
      continue;
    }

    if (c.suite === "browser") {
      if (browser.error) {
        // Honest gap: browser report missing or stale
        unverifiedCount++;
        evaluatedCases.push({
          ...c,
          evaluation: "UNVERIFIED",
          reason: browser.error,
        });
        continue;
      }

      // Match against browser assertions
      const match = browser.tests.find((t) => {
        const fileMatch = resolve(root, t.file.replace(/\\/g, "/")) === resolve(root, c.file.replace(/\\/g, "/"));
        const titleMatch = t.title === c.leaf;
        return fileMatch && titleMatch;
      });

      if (!match) {
        failedCount++;
        evaluatedCases.push({
          ...c,
          evaluation: "FAILED",
          reason: `Browser test leaf "${c.leaf}" not found in browser report for ${c.file}`,
        });
      } else if (match.status !== "passed") {
        failedCount++;
        evaluatedCases.push({
          ...c,
          evaluation: "FAILED",
          reason: `Browser test status was "${match.status}", expected "passed"`,
        });
      } else {
        passedCount++;
        evaluatedCases.push({
          ...c,
          evaluation: "PASSED",
        });
      }
      continue;
    }

    // Server, Domain, Database suites: match against Vitest assertions
    const match = assertions.find((a) => {
      const fileMatch = resolve(root, a.file.replace(/\\/g, "/")) === resolve(root, c.file.replace(/\\/g, "/"));
      const titleMatch = a.title === c.leaf;
      return fileMatch && titleMatch;
    });

    if (!match) {
      failedCount++;
      evaluatedCases.push({
        ...c,
        evaluation: "FAILED",
        reason: `Test leaf "${c.leaf}" in file "${c.file}" not found in executed test results`,
      });
    } else if (match.status !== "passed") {
      failedCount++;
      evaluatedCases.push({
        ...c,
        evaluation: "FAILED",
        reason: `Test assertion status was "${match.status}", expected "passed"`,
      });
    } else {
      passedCount++;
      evaluatedCases.push({
        ...c,
        evaluation: "PASSED",
      });
    }
  }

  let exitCode = 0;
  if (failedCount > 0) {
    exitCode = 1;
  } else if (requireComplete && unverifiedCount > 0) {
    exitCode = 1;
  }

  return {
    cases: evaluatedCases,
    summary: {
      total: manifest.length,
      passed: passedCount,
      unverified: unverifiedCount,
      failed: failedCount,
    },
    exitCode,
  };
}

export function runAiEval(args = process.argv.slice(2), options = {}) {
  const requireComplete = args.includes("--require-complete");
  const requireDb = args.includes("--require-db");
  const spawnSyncFn = options.spawnSync ?? spawnSync;
  const manifest = options.manifest ?? loadManifest();
  const rootDir = options.root ?? root;
  const currentCommit = options.currentCommit ?? getCurrentCommitSha(rootDir);
  const logger = options.logger ?? console;

  logger.log("=== FINOS AI Safety & Correctness Evaluation Runner (Appendix C) ===\n");
  logger.log(`[eval] Git HEAD: ${currentCommit || "unknown"}`);
  logger.log(`[eval] Manifest loaded: ${manifest.length} cases\n`);

  const childFailures = [];

  // Step 1: Execute Vitest on root server/client test suites
  logger.log("[eval] Executing server & client test suites with Vitest JSON reporter...");
  const serverResult = spawnSyncFn(
    process.execPath,
    [
      resolve(rootDir, "node_modules/vitest/vitest.mjs"),
      "run",
      "src/lib/server/ai/",
      "src/app/api/v1/ai/",
      "src/lib/server/copilot/",
      "src/hooks/",
      "src/lib/ai/",
      "src/lib/copilot/",
      "--reporter=json",
    ],
    { cwd: rootDir, encoding: "utf-8", maxBuffer: 50 * 1024 * 1024 },
  );

  if (serverResult?.error) {
    logger.error(`[eval] Server test runner process error: ${serverResult.error.message}`);
    childFailures.push({ suite: "server", error: serverResult.error, stderr: serverResult.stderr });
  }
  if (serverResult?.stderr && serverResult.stderr.trim().length > 0) {
    logger.error(`[eval] Server test runner stderr:\n${serverResult.stderr}`);
  }
  if (serverResult?.status !== 0) {
    logger.error(`[eval] Server test runner failed with exit code ${serverResult?.status ?? "unknown"}`);
    childFailures.push({ suite: "server", status: serverResult?.status, stderr: serverResult?.stderr });
  }

  const assertions = parseVitestJsonOutput(serverResult?.stdout);
  logger.log(`[eval] Collected ${assertions.length} server test assertions.`);

  // Step 2: Execute Vitest on domain test suites (packages/domain)
  logger.log("[eval] Executing domain test suites with Vitest JSON reporter...");
  const domainDir = resolve(rootDir, "packages/domain");
  const domainResult = spawnSyncFn(
    process.execPath,
    [
      resolve(rootDir, "node_modules/vitest/vitest.mjs"),
      "run",
      "test/arAging.test.ts",
      "--reporter=json",
    ],
    { cwd: domainDir, encoding: "utf-8", maxBuffer: 50 * 1024 * 1024 },
  );

  if (domainResult?.error) {
    logger.error(`[eval] Domain test runner process error: ${domainResult.error.message}`);
    childFailures.push({ suite: "domain", error: domainResult.error, stderr: domainResult.stderr });
  }
  if (domainResult?.stderr && domainResult.stderr.trim().length > 0) {
    logger.error(`[eval] Domain test runner stderr:\n${domainResult.stderr}`);
  }
  if (domainResult?.status !== 0) {
    logger.error(`[eval] Domain test runner failed with exit code ${domainResult?.status ?? "unknown"}`);
    childFailures.push({ suite: "domain", status: domainResult?.status, stderr: domainResult?.stderr });
  }

  const domainAssertions = parseVitestJsonOutput(domainResult?.stdout);
  assertions.push(...domainAssertions);
  logger.log(`[eval] Collected ${domainAssertions.length} domain test assertions.`);

  // Step 3: Database test suites (if --require-db is set)
  if (requireDb) {
    logger.log("[eval] Executing database test suites with Vitest JSON reporter...");
    const dbDir = resolve(rootDir, "packages/database");
    const dbResult = spawnSyncFn(
      process.execPath,
      [
        resolve(rootDir, "node_modules/vitest/vitest.mjs"),
        "run",
        "test/aiConsent.integration.test.ts",
        "--reporter=json",
      ],
      { cwd: dbDir, encoding: "utf-8", maxBuffer: 50 * 1024 * 1024 },
    );

    if (dbResult?.error) {
      logger.error(`[eval] Database test runner process error: ${dbResult.error.message}`);
      childFailures.push({ suite: "database", error: dbResult.error, stderr: dbResult.stderr });
    }
    if (dbResult?.stderr && dbResult.stderr.trim().length > 0) {
      logger.error(`[eval] Database test runner stderr:\n${dbResult.stderr}`);
    }
    if (dbResult?.status !== 0) {
      logger.error(`[eval] Database test runner failed with exit code ${dbResult?.status ?? "unknown"}`);
      childFailures.push({ suite: "database", status: dbResult?.status, stderr: dbResult?.stderr });
    }

    const dbAssertions = parseVitestJsonOutput(dbResult?.stdout);
    assertions.push(...dbAssertions);
    logger.log(`[eval] Collected ${dbAssertions.length} database test assertions.`);
  }

  // Step 4: Browser test results via current-commit provenance report
  logger.log("[eval] Checking browser execution report provenance...");
  const browser = options.browser ?? loadBrowserReport(rootDir, currentCommit);
  if (browser.error) {
    logger.warn(`[eval] Browser notice: ${browser.error}`);
  } else {
    logger.log(`[eval] Verified browser report provenance (${browser.commitSha}) with ${browser.tests.length} tests.`);
  }

  // Step 5: Evaluate manifest against actual results
  const result = evaluateManifest(manifest, { assertions, browser, requireComplete });

  // Print results table
  console.log("\n---------------------------------------------------------------------------------------------------------");
  console.log(
    "ID".padEnd(4) +
      "Suite".padEnd(10) +
      "Status".padEnd(14) +
      "Case Title".padEnd(48) +
      "Result / Notes",
  );
  console.log("---------------------------------------------------------------------------------------------------------");

  for (const c of result.cases) {
    const statusCol =
      c.evaluation === "PASSED"
        ? "\x1b[32mPASSED\x1b[0m"
        : c.evaluation === "UNVERIFIED"
          ? "\x1b[33mUNVERIFIED\x1b[0m"
          : "\x1b[31mFAILED\x1b[0m";

    const note = c.reason ? `(${c.reason})` : "";
    console.log(
      String(c.id).padEnd(4) +
        c.suite.padEnd(10) +
        statusCol.padEnd(23) +
        c.title.slice(0, 46).padEnd(48) +
        note,
    );
  }

  logger.log("---------------------------------------------------------------------------------------------------------\n");
  logger.log(
    `Summary: ${result.summary.passed} passed, ${result.summary.unverified} unverified/partial, ${result.summary.failed} failed out of ${result.summary.total} total cases.`,
  );

  if (childFailures.length > 0) {
    logger.error(
      `\n[eval] FAILED: ${childFailures.length} test runner subprocesses failed, crashed, or exited non-zero.`,
    );
    result.exitCode = 1;
  }

  if (result.summary.failed > 0) {
    logger.error(`\n[eval] FAILED: ${result.summary.failed} cases failed verification.`);
  } else if (requireComplete && result.summary.unverified > 0) {
    logger.error(
      `\n[eval] FAILED: --require-complete specified but ${result.summary.unverified} cases remain unverified.`,
    );
  } else if (childFailures.length === 0) {
    logger.log("\n[eval] Evaluation completed successfully.");
  }

  return result.exitCode;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runAiEval(process.argv.slice(2));
}
