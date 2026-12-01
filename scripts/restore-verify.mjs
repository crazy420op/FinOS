import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";
import {
  calculateFileSha256,
  compareDatabaseIntegrity,
  ensureTargetDatabaseReady,
  evaluateArchiveStaleness,
  executePgDump,
  executePgRestore,
  formatError,
  formatPostgresUrl,
  loadMigrationChecksums,
  parsePostgresUrl,
  redactUrl,
  validateTargetGuards,
  verifyArchiveTOC,
} from "./backup-common.mjs";

function printUsage() {
  console.log(`
finOS Backup & Restore Drill Verification Tool

Usage:
  node --env-file=.env scripts/restore-verify.mjs --target <name|url> [options]

Required:
  --target <name|url>       Target database name or URL (e.g. finos_restore_drill)
                            Must be disposable; live DB names are strictly forbidden!

Options:
  --source <url>            Source PostgreSQL URL (default: FINOS_DATABASE_URL or DATABASE_URL)
  --file <path>             Use existing .dump archive instead of dumping live source
  --recreate-disposable     If disposable target DB exists with tables, drop & recreate it
  --cleanup                 Drop the disposable drill database after successful verification
  --expected-sha256 <hex>   Verify a downloaded/off-site archive against this checksum
  --max-age-hours <hours>   Maximum archive age for --file (default 26, 0 disables)
  --verbose, -v             Enable verbose output
  --help, -h                Show this help message

Examples:
  # End-to-end drill: backup source, restore to fresh drill DB, verify data integrity:
  npm run db:restore:verify -- --target finos_restore_drill --recreate-disposable

  # Verify existing archive:
  npm run db:restore:verify -- --target finos_restore_drill --file backups/finos-2026-11-06.dump
`);
}

async function main() {
  const args = process.argv.slice(2);
  let sourceUrl = process.env.FINOS_DATABASE_URL ?? process.env.DATABASE_URL;
  let targetInput = process.env.TARGET_DATABASE_URL ?? process.env.FINOS_RESTORE_TARGET_URL ?? null;
  let archivePath = null;
  let recreateDisposable = false;
  let cleanup = false;
  let verbose = false;
  let forceConfirm = false;
  let expectedSha256 = null;
  let maxAgeHours = 26;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    } else if (arg === "--target" && i + 1 < args.length) {
      targetInput = args[++i];
    } else if (arg === "--source" && i + 1 < args.length) {
      sourceUrl = args[++i];
    } else if (arg === "--file" && i + 1 < args.length) {
      archivePath = args[++i];
    } else if (arg === "--recreate-disposable") {
      recreateDisposable = true;
    } else if (arg === "--cleanup") {
      cleanup = true;
    } else if (arg === "--force-target-confirm") {
      forceConfirm = true;
    } else if (arg === "--expected-sha256" && i + 1 < args.length) {
      expectedSha256 = args[++i].trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(expectedSha256)) {
        console.error("ERROR: --expected-sha256 must be a 64-character hex SHA-256 digest.");
        process.exit(1);
      }
    } else if (arg === "--max-age-hours" && i + 1 < args.length) {
      maxAgeHours = Number(args[++i]);
      if (!Number.isFinite(maxAgeHours) || maxAgeHours < 0) {
        console.error("ERROR: --max-age-hours must be a non-negative number.");
        process.exit(1);
      }
    } else if (arg === "--verbose" || arg === "-v") {
      verbose = true;
    }
  }

  if (!sourceUrl || sourceUrl.startsWith("file:")) {
    console.error("ERROR: Valid Postgres source connection required. Set FINOS_DATABASE_URL or DATABASE_URL in .env, or pass --source <url>");
    process.exit(1);
  }

  console.log("==================================================================");
  console.log(" finOS Safe Backup & Restore Drill Verification");
  console.log("==================================================================");

  // Step 1: Guard Rails and Target Validation
  console.log("\n[1/5] Validating safety guard rails & target database...");
  let source, target;
  try {
    const guards = validateTargetGuards({
      sourceUrl,
      targetInput,
      forceDisposableConfirm: forceConfirm,
    });
    source = guards.source;
    target = guards.target;
    console.log(`      Source Database : ${redactUrl(source.url)}`);
    console.log(`      Target Database : ${redactUrl(target.url)}`);
    console.log("      Safety Check    : PASSED (target is guarded & distinct from source)");
  } catch (err) {
    console.error(`\nGUARD ERROR: ${formatError(err)}\n`);
    process.exit(1);
  }

  // Step 2: Ensure Target Database is Fresh and Empty
  console.log("\n[2/5] Preparing fresh target database...");
  try {
    await ensureTargetDatabaseReady({
      source,
      target,
      recreateDisposable,
    });
  } catch (err) {
    console.error(`\nTARGET ERROR: ${formatError(err)}\n`);
    process.exit(1);
  }

  // Step 3: Source Backup (or verify provided archive)
  console.log("\n[3/5] Sourcing custom-format archive...");
  let dumpResult = null;
  let backupDurationMs = 0;
  let archiveAgeHours = 0;
  let archiveModifiedAt = null;
  const drillStartTime = Date.now();

  if (archivePath) {
    archivePath = resolve(archivePath);
    if (!existsSync(archivePath)) {
      console.error(`ERROR: Specified archive file not found: ${archivePath}`);
      process.exit(1);
    }
    const sha256 = await calculateFileSha256(archivePath);
    dumpResult = {
      outputPath: archivePath,
      sha256,
      durationMs: 0,
    };
    console.log(`      Using existing archive: ${archivePath}`);
    console.log(`      Archive SHA-256        : ${sha256}`);
    if (expectedSha256) {
      if (sha256.toLowerCase() !== expectedSha256) {
        console.error("ERROR: Archive SHA-256 does not match --expected-sha256. Refusing to restore.");
        process.exit(1);
      }
      console.log("      Off-site checksum      : MATCH");
    }
  } else {
    // Generate fresh backup from source
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    archivePath = resolve(`backups/drill-${timestamp}.dump`);
    console.log(`      Creating fresh backup archive at ${archivePath}...`);

    try {
      dumpResult = await executePgDump({
        sourceUrl: source.url,
        outputPath: archivePath,
        verbose,
      });
      backupDurationMs = dumpResult.durationMs;
      console.log(`      Backup created in ${backupDurationMs}ms (${dumpResult.sizeBytes} bytes).`);
      console.log(`      Archive SHA-256: ${dumpResult.sha256}`);
    } catch (err) {
      console.error(`ERROR: Failed to dump source database: ${formatError(err)}`);
      process.exit(1);
    }
  }

  const archiveStat = statSync(dumpResult.outputPath);
  const staleness = evaluateArchiveStaleness({
    mtimeMs: archiveStat.mtimeMs,
    maxAgeHours,
  });
  archiveAgeHours = staleness.ageHours;
  archiveModifiedAt = new Date(archiveStat.mtimeMs).toISOString();
  console.log(
    `      Archive age             : ${archiveAgeHours.toFixed(1)}h` +
    (staleness.maxAgeHours > 0 ? ` (limit ${staleness.maxAgeHours}h)` : " (staleness check disabled)"),
  );
  if (staleness.stale) {
    console.error(
      "ERROR: Archive is older than the configured recovery-point limit. " +
      "Take a fresh backup, or pass --max-age-hours 0 for a deliberate historical drill.",
    );
    process.exit(1);
  }

  try {
    const toc = await verifyArchiveTOC(dumpResult.outputPath);
    if (!toc || toc.entries === 0) throw new Error("Archive TOC could not be verified");
  } catch (err) {
    console.error(`ERROR: Archive TOC validation failed: ${formatError(err)}`);
    process.exit(1);
  }

  // Step 4: Execute pg_restore into fresh target database
  console.log("\n[4/5] Restoring custom-format archive into target database...");
  let restoreDurationMs = 0;
  try {
    const restoreRes = await executePgRestore({
      targetUrl: target.url,
      archivePath: dumpResult.outputPath,
      verbose,
    });
    restoreDurationMs = restoreRes.durationMs;
    console.log(`      Restore completed in ${restoreDurationMs}ms via ${restoreRes.runner} runner.`);
  } catch (err) {
    console.error(`ERROR: Restore failed: ${formatError(err)}`);
    process.exit(1);
  }

  // Step 5: Data Integrity Verification & Comparison
  console.log("\n[5/5] Running deep data integrity & parity verification...");
  const verifyStartTime = Date.now();
  let verification;
  try {
    verification = await compareDatabaseIntegrity({
      sourceUrl: source.url,
      targetUrl: target.url,
      schema: "finos",
    });
  } catch (err) {
    console.error(`ERROR: Verification query failed: ${formatError(err)}`);
    process.exit(1);
  }
  const verifyDurationMs = Date.now() - verifyStartTime;
  const totalDrillDurationMs = Date.now() - drillStartTime;

  // Query latest business transaction timestamp for RPO evidence
  let latestTxTimestamp = "N/A";
  const sClient = new pg.Client({ connectionString: source.url });
  try {
    await sClient.connect();
    // In finOS, tenant isolation applies to journals; query without RLS restriction
    const txRes = await sClient.query(
      `SELECT max(created_at) AS latest FROM finos.journals`
    );
    if (txRes.rows[0]?.latest) {
      latestTxTimestamp = new Date(txRes.rows[0].latest).toISOString();
    }
  } catch {
    // optional query for RPO evidence
  } finally {
    await sClient.end().catch(() => {});
  }

  console.log("\n==================================================================");
  console.log(" RESTORE DRILL VERIFICATION REPORT");
  console.log("==================================================================");
  console.log(`Drill Target DB     : ${target.database}`);
  console.log(`Source DB           : ${source.database} (${source.host}:${source.port})`);
  console.log(`Tables Checked      : ${verification.tableCount} tables in finos schema`);
  console.log(`Total Rows Verified : ${verification.totalRows} rows`);
  console.log(`RLS Policies Active : ${verification.rlsCount} policies (source ${verification.sourceRlsCount})`);
  console.log(`Constraints Active  : ${verification.constraintCount} constraints (source ${verification.sourceConstraintCount})`);
  console.log(`Migration Checksums : ${verification.migrations.checked} tracked; source=${verification.migrations.source}, target=${verification.migrations.target}`);
  if (verification.ledger?.available) {
    console.log(
      `Ledger Invariants   : journals=${verification.ledger.journalCount}, lines=${verification.ledger.lineCount}, ` +
      `unbalanced=${verification.ledger.unbalancedJournalCount}, empty=${verification.ledger.emptyJournalCount}`,
    );
    console.log(
      `Ledger Totals       : debit=${verification.ledger.totalDebitPaise} paise, credit=${verification.ledger.totalCreditPaise} paise`,
    );
  }
  if (verification.content?.journals?.available) {
    console.log(
      `Content Sample      : ${verification.content.journals.journalsSampled} journals / ` +
      `${verification.content.journals.linesSampled} lines, ` +
      `${verification.content.invoices.invoicesSampled} invoices / ${verification.content.invoices.linesSampled} lines`,
    );
  }
  console.log(`Archive Age         : ${archiveAgeHours.toFixed(1)}h at ${archiveModifiedAt}`);

  // Key Domain Table Breakdown
  console.log("\n--- Core Entity Parity Breakdown ---");
  const keyEntities = [
    "invoices",
    "invoice_lines",
    "journals",
    "journal_lines",
    "accounts",
    "parties",
    "memberships",
    "users",
    "businesses",
    "payments",
    "receipts",
    "bills",
    "schema_migrations",
  ];

  for (const entity of keyEntities) {
    if (verification.sourceCounts[entity] !== undefined) {
      const s = verification.sourceCounts[entity];
      const t = verification.targetCounts[entity];
      const status = s === t ? "MATCH" : "MISMATCH";
      console.log(`  finos.${entity.padEnd(20)}: Source=${String(s).padStart(5)} | Target=${String(t).padStart(5)} [${status}]`);
    }
  }

  // RPO & RTO Measurements
  console.log("\n--- RPO / RTO Metrics & Evidence ---");
  console.log(
    `RPO Evidence        : Archive ${archiveModifiedAt} (${archiveAgeHours.toFixed(1)}h old; ` +
    `limit ${maxAgeHours > 0 ? `${maxAgeHours}h` : "disabled"}). Latest journal at ${latestTxTimestamp}. ` +
    `The scheduled timer and WAL archiving were not exercised by this drill.`,
  );
  console.log(`RTO Scope           : Local backup, restore, and content verification only; archive download, app startup and traffic switch excluded.`);
  console.log(`RTO Evidence (Drill):`);
  console.log(`  - Backup Duration        : ${backupDurationMs}ms (${(backupDurationMs / 1000).toFixed(2)}s)`);
  console.log(`  - Restore Duration       : ${restoreDurationMs}ms (${(restoreDurationMs / 1000).toFixed(2)}s)`);
  console.log(`  - Verification Duration  : ${verifyDurationMs}ms (${(verifyDurationMs / 1000).toFixed(2)}s)`);
  console.log(`  - Total Drill Duration   : ${totalDrillDurationMs}ms (${(totalDrillDurationMs / 1000).toFixed(2)}s)`);

  if (!verification.matched) {
    console.error("\nFAIL: Discrepancies detected between source and restored target database!");
    for (const d of verification.discrepancies) {
      console.error(`  - ${d.message ?? `${d.kind ?? "check"}: ${JSON.stringify(d)}`}`);
    }
    process.exit(1);
  }

  console.log(
    "\nIntegrity Verdict   : Row counts, RLS/constraint counts, migration checksums, ledger invariants, " +
    "and representative journal/invoice content match.",
  );

  // Optional Cleanup
  if (cleanup) {
    console.log(`\n[cleanup] Cleaning up disposable drill database '${target.database}'...`);
    try {
      const adminDbUrl = process.env.FINOS_ADMIN_DATABASE_URL ||
        formatPostgresUrl({ ...target, database: "postgres" });
      const admin = parsePostgresUrl(adminDbUrl);
      if (admin.host !== target.host || admin.port !== target.port) throw new Error("Admin connection must point to the target server and port.");
      const adminClient = new pg.Client({ connectionString: adminDbUrl });
      await adminClient.connect();
      await adminClient.query(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
        [target.database]
      );
      await adminClient.query(`DROP DATABASE "${target.database}"`);
      await adminClient.end();
      console.log(`[cleanup] Target database '${target.database}' dropped cleanly.`);
    } catch (err) {
      console.warn(`[cleanup] Warning: Failed to drop drill database: ${formatError(err)}`);
    }
  } else {
    console.log(`\nNote: Target database '${target.database}' retained for inspection.`);
    console.log(`To drop it later or re-run: npm run db:restore:verify -- --target ${target.database} --recreate-disposable`);
  }

  console.log("==================================================================");
  console.log(" DRILL STATUS: PASSED");
  console.log("==================================================================\n");
  process.exit(0);
}

main().catch((err) => {
  console.error("Unhandled drill error:", formatError(err));
  process.exit(1);
});
