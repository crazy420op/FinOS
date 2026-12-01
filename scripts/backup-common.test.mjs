import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  compareRecoveryEvidence,
  evaluateArchiveStaleness,
  executePgDump,
  executePgRestore,
  formatError,
  loadMigrationChecksums,
  parsePostgresUrl,
  redactSecrets,
  redactUrl,
} from "./backup-common.mjs";

const SECRET = "s3cr3t-drill-pass";

function tempDirectory() {
  return mkdtempSync(join(tmpdir(), "finos-backup-test-"));
}

function fakeSpawn(run) {
  return (command, args, options = {}) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new Writable({
      write(_chunk, _encoding, callback) { callback(); },
    });
    setImmediate(async () => {
      try {
        const result = await run({ command, args, options, child }) ?? {};
        if (result.stdout) child.stdout.write(result.stdout);
        child.stdout.end();
        if (result.stderr) child.stderr.write(result.stderr);
        child.stderr.end();
        child.emit("close", result.code ?? 0);
      } catch (error) {
        child.stdout.end();
        child.stderr.end();
        child.emit("error", error);
      }
    });
    return child;
  };
}

function matchedEvidence() {
  return {
    tables: ["journals", "journal_lines", "invoices", "invoice_lines", "schema_migrations"],
    rowCounts: {
      journals: 2,
      journal_lines: 4,
      invoices: 2,
      invoice_lines: 2,
      schema_migrations: 1,
    },
    rlsCount: 3,
    constraintCount: 8,
    migrations: {
      available: true,
      rows: [{ name: "001_init.sql", checksum: "abc" }],
    },
    ledger: {
      available: true,
      journalCount: "2",
      lineCount: "4",
      emptyJournalCount: "0",
      unbalancedJournalCount: "0",
      invalidLineCount: "0",
      totalDebitPaise: "23600",
      totalCreditPaise: "23600",
    },
    invoices: {
      available: true,
      invoiceCount: "2",
      lineCount: "2",
      totalTaxablePaise: "20000",
      totalTaxPaise: "3600",
      totalPaise: "23600",
      headerTotalMismatchCount: "0",
      lineTotalMismatchCount: "0",
    },
    content: {
      journals: {
        available: true,
        journalsSampled: 2,
        linesSampled: 4,
        journalsDigest: "journal-digest",
        linesDigest: "journal-line-digest",
      },
      invoices: {
        available: true,
        invoicesSampled: 2,
        linesSampled: 2,
        invoicesDigest: "invoice-digest",
        linesDigest: "invoice-line-digest",
      },
    },
  };
}

const expectedMigrations = [{ name: "001_init.sql", checksum: "abc" }];

test("configuration errors and log formatting never echo the password", () => {
  const secretCases = [
    `postgresql://finos:${SECRET}@[bad/db`,
    `file:${SECRET}`,
    `mysql://finos:${SECRET}@localhost/finos`,
    `postgresql://finos:${SECRET}@localhost`,
  ];
  for (const raw of secretCases) {
    assert.throws(
      () => parsePostgresUrl(raw),
      (error) => !error.message.includes(SECRET) && !error.message.includes(raw),
    );
  }

  const malformedButReadable = `postgresql://finos:${SECRET}@localhost:not-a-port/finos`;
  assert.throws(
    () => parsePostgresUrl(malformedButReadable),
    (error) => !error.message.includes(SECRET),
  );
  assert.ok(!redactUrl(malformedButReadable).includes(SECRET));
  assert.equal(redactUrl(`postgresql://finos:${SECRET}@localhost/finos`), "postgresql://finos:***@localhost/finos");

  const driverError = new Error(`failed ${malformedButReadable}`);
  assert.ok(!formatError(driverError).includes(SECRET));
  assert.ok(!redactSecrets(`password=${SECRET}`).includes(SECRET));
  assert.ok(!redactSecrets(`--password ${SECRET}`).includes(SECRET));
});

test("native pg_dump receives the password through a private PGPASSFILE, not argv or env", async () => {
  const directory = tempDirectory();
  const outputPath = join(directory, "backup.dump");
  let captured;
  const spawnImpl = fakeSpawn(async ({ args, options }) => {
    captured = { args, options };
    const passFile = options.env.PGPASSFILE;
    assert.ok(passFile, "PGPASSFILE was not provided");
    captured.passFile = passFile;
    captured.passContents = readFileSync(passFile, "utf8");
    if (process.platform !== "win32") captured.passMode = statSync(passFile).mode & 0o777;
    const fileArg = args.find((arg) => arg.startsWith("--file="));
    assert.ok(fileArg, "pg_dump output path argument is missing");
    writeFileSync(fileArg.slice("--file=".length), "custom-format-fixture");
    return { code: 0 };
  });

  try {
    const result = await executePgDump({
      sourceUrl: `postgresql://finos:${SECRET}@localhost:5432/finos`,
      outputPath,
      spawnImpl,
      findRunner: () => ({ type: "native", command: "pg_dump" }),
    });

    assert.equal(result.runner, "native");
    assert.equal(result.sizeBytes, Buffer.byteLength("custom-format-fixture"));
    assert.ok(!captured.args.join(" ").includes(SECRET), "password leaked into pg_dump argv");
    assert.equal(captured.options.env.PGPASSWORD, undefined);
    assert.ok(captured.options.env.PGPASSFILE, "PGPASSFILE was not provided");
    assert.ok(captured.passContents.includes(`:${SECRET}`), "PGPASSFILE does not contain the password entry");
    if (process.platform !== "win32") assert.equal(captured.passMode, 0o600);
    assert.equal(existsSync(captured.passFile), false, "PGPASSFILE was not removed");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("docker pg_dump uses a 0600 --env-file and never puts the password in argv", async () => {
  const directory = tempDirectory();
  const outputPath = join(directory, "backup.dump");
  let captured;
  let envFileContents;
  const spawnImpl = fakeSpawn(async ({ args, options, child }) => {
    captured = { args, options };
    const envFileIndex = args.indexOf("--env-file");
    assert.notEqual(envFileIndex, -1, "docker pg_dump did not use --env-file");
    envFileContents = readFileSync(args[envFileIndex + 1], "utf8");
    if (process.platform !== "win32") captured.envFileMode = statSync(args[envFileIndex + 1]).mode & 0o777;
    child.stdout.end("docker-custom-format-fixture");
    return { code: 0 };
  });
  const sourceUrl = `postgresql://finos:${SECRET}@localhost:55432/finos`;

  try {
    const result = await executePgDump({
      sourceUrl,
      outputPath,
      spawnImpl,
      findRunner: () => ({ type: "docker", container: "finos-drill-db", command: "pg_dump" }),
    });

    assert.equal(result.runner, "docker");
    assert.ok(!captured.args.join(" ").includes(SECRET), "password leaked into docker argv");
    assert.ok(!captured.args.includes(`PGPASSWORD=${SECRET}`), "password passed with -e");
    assert.equal(envFileContents, `PGPASSWORD=${SECRET}\n`);
    if (process.platform !== "win32") assert.equal(captured.envFileMode, 0o600);
    assert.ok(!existsSync(captured.args[captured.args.indexOf("--env-file") + 1]), "env file was not removed");
    assert.ok(result.sha256.length === 64);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("dump failures report the exit without forwarding the credential", async () => {
  const directory = tempDirectory();
  const outputPath = join(directory, "backup.dump");
  const sourceUrl = `postgresql://finos:${SECRET}@localhost:5432/finos`;
  try {
    await assert.rejects(
      executePgDump({
        sourceUrl,
        outputPath,
        spawnImpl: fakeSpawn(async ({ child }) => {
          child.stderr.write(`docker: failed for ${sourceUrl} PGPASSWORD=${SECRET}`);
          return { code: 2 };
        }),
        findRunner: () => ({ type: "docker", container: "finos-drill-db", command: "pg_dump" }),
      }),
      (error) => {
        assert.ok(!error.message.includes(SECRET));
        assert.match(error.message, /exit code 2/);
        assert.match(error.message, /postgresql:\/\/finos:\*\*\*@localhost/);
        return true;
      },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("error formatting ignores enumerable driver properties that may hold secrets", () => {
  const error = new Error("connection failed");
  error.connectionString = `postgresql://finos:${SECRET}@localhost/finos`;
  error.config = { password: SECRET };
  const rendered = formatError(error);
  assert.equal(rendered, "connection failed");
  assert.ok(!rendered.includes(SECRET));
});

test("pg_restore keeps the password out of argv and redacts subprocess stderr", async () => {
  const directory = tempDirectory();
  const archivePath = join(directory, "backup.dump");
  writeFileSync(archivePath, "archive");
  const sourceUrl = `postgresql://finos:${SECRET}@localhost:5432/finos`;
  const targetUrl = `postgresql://finos:${SECRET}@localhost:5432/finos_restore_drill`;
  let captured;

  try {
    await executePgRestore({
      targetUrl,
      archivePath,
      spawnImpl: fakeSpawn(async ({ args, options }) => {
        captured = { args, options };
        assert.ok(options.env.PGPASSFILE, "PGPASSFILE was not provided");
        captured.passFile = options.env.PGPASSFILE;
        captured.passContents = readFileSync(options.env.PGPASSFILE, "utf8");
        return { code: 0 };
      }),
      findRunner: () => ({ type: "native", command: "pg_restore" }),
    });
    assert.ok(!captured.args.join(" ").includes(SECRET), "password leaked into pg_restore argv");
    assert.ok(captured.args.some((arg) => arg.startsWith("--dbname=postgresql://finos@localhost")));
    assert.equal(captured.options.env.PGPASSWORD, undefined);
    assert.ok(captured.passContents.includes(`:${SECRET}\n`));
    assert.equal(existsSync(captured.passFile), false, "PGPASSFILE was not removed");

    let dockerArgs;
    await executePgRestore({
      targetUrl,
      archivePath,
      spawnImpl: fakeSpawn(async ({ args }) => {
        dockerArgs = args;
        return { code: 0 };
      }),
      findRunner: () => ({ type: "docker", container: "finos-drill-db", command: "pg_restore" }),
    });
    assert.ok(!dockerArgs.join(" ").includes(SECRET));
    assert.ok(dockerArgs.includes("--env-file"));
    assert.ok(!existsSync(dockerArgs[dockerArgs.indexOf("--env-file") + 1]));

    await assert.rejects(
      executePgRestore({
        targetUrl,
        archivePath,
        spawnImpl: fakeSpawn(async ({ child }) => {
          child.stderr.write(`password authentication failed: postgresql://finos:${SECRET}@localhost/finos`);
          return { code: 1 };
        }),
        findRunner: () => ({ type: "native", command: "pg_restore" }),
      }),
      (error) => {
        assert.ok(!error.message.includes(SECRET), "subprocess stderr leaked the password");
        assert.match(error.message, /password authentication failed/);
        assert.match(error.message, /postgresql:\/\/finos:\*\*\*@/);
        return true;
      },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("recovery comparison detects content, ledger and migration tampering", () => {
  const source = matchedEvidence();
  const target = matchedEvidence();
  let result = compareRecoveryEvidence(source, target, expectedMigrations);
  assert.equal(result.matched, true);
  assert.deepEqual(result.discrepancies, []);

  const changedContent = matchedEvidence();
  changedContent.content.journals.journalsDigest = "different";
  result = compareRecoveryEvidence(matchedEvidence(), changedContent, expectedMigrations);
  assert.equal(result.matched, false);
  assert.ok(result.discrepancies.some((item) => item.kind === "content"));

  const unbalanced = matchedEvidence();
  unbalanced.ledger.unbalancedJournalCount = "1";
  result = compareRecoveryEvidence(matchedEvidence(), unbalanced, expectedMigrations);
  assert.equal(result.matched, false);
  assert.ok(result.discrepancies.some((item) => item.kind === "ledger"));

  const wrongMigration = matchedEvidence();
  wrongMigration.migrations.rows[0].checksum = "not-the-tracked-checksum";
  result = compareRecoveryEvidence(matchedEvidence(), wrongMigration, expectedMigrations);
  assert.equal(result.matched, false);
  assert.ok(result.discrepancies.some((item) => item.kind === "migrations"));

  const lostRows = matchedEvidence();
  lostRows.rowCounts.invoices = 1;
  result = compareRecoveryEvidence(matchedEvidence(), lostRows, expectedMigrations);
  assert.equal(result.matched, false);
  assert.ok(result.discrepancies.some((item) => item.kind === "row_count"));
});

test("archive staleness follows the documented 26-hour daily-backup limit", () => {
  const nowMs = Date.parse("2026-12-01T12:00:00Z");
  assert.equal(evaluateArchiveStaleness({ mtimeMs: nowMs - 3_600_000, nowMs }).stale, false);
  assert.equal(evaluateArchiveStaleness({ mtimeMs: nowMs - 27 * 3_600_000, nowMs }).stale, true);
  assert.equal(
    evaluateArchiveStaleness({ mtimeMs: nowMs - 48 * 3_600_000, nowMs, maxAgeHours: 0 }).stale,
    false,
  );
  assert.throws(() => evaluateArchiveStaleness({ mtimeMs: nowMs, nowMs, maxAgeHours: -1 }), /non-negative/);
});

test("tracked migration checksums are stable LF-normalised SHA-256 values", async () => {
  const migrations = await loadMigrationChecksums();
  assert.ok(migrations.length >= 28);
  assert.equal(migrations[0].name, "001_init.sql");
  assert.match(migrations[0].checksum, /^[a-f0-9]{64}$/);
  assert.deepEqual(
    migrations.map((migration) => migration.name),
    [...migrations.map((migration) => migration.name)].sort(),
  );
});
