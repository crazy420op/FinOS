import { resolve } from "node:path";
import pg from "pg";
import {
  executePgDump,
  formatError,
  redactUrl,
  verifyArchiveTOC,
} from "./backup-common.mjs";

function printUsage() {
  console.log(`
finOS Safe Backup Tool (pg_dump Custom Format)

Usage:
  node --env-file=.env scripts/backup.mjs [options]

Options:
  --source <url>        PostgreSQL source URL (default: FINOS_DATABASE_URL or DATABASE_URL)
  --output, -o <file>   Target archive file path (default: backups/finos-<iso-timestamp>.dump)
  --verbose, -v         Enable detailed output
  --help, -h            Show this help message
`);
}

async function main() {
  const args = process.argv.slice(2);
  let sourceUrl = process.env.FINOS_DATABASE_URL ?? process.env.DATABASE_URL;
  let outputPath = null;
  let verbose = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    } else if (arg === "--source" && i + 1 < args.length) {
      sourceUrl = args[++i];
    } else if ((arg === "--output" || arg === "-o") && i + 1 < args.length) {
      outputPath = args[++i];
    } else if (arg === "--verbose" || arg === "-v") {
      verbose = true;
    }
  }

  if (!sourceUrl || sourceUrl.startsWith("file:")) {
    console.error("ERROR: Valid Postgres connection required. Set FINOS_DATABASE_URL or DATABASE_URL in .env, or pass --source <url>");
    process.exit(1);
  }

  // Generate default output path if not provided
  if (!outputPath) {
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    outputPath = resolve(`backups/finos-${timestamp}.dump`);
  } else {
    outputPath = resolve(outputPath);
  }

  console.log("==================================================================");
  console.log(" finOS Database Backup (pg_dump Custom Format)");
  console.log("==================================================================");
  console.log(`Source Database : ${redactUrl(sourceUrl)}`);
  console.log(`Target Archive  : ${outputPath}`);
  console.log(`Backup Format   : custom (-Fc, compressed, toc-indexed)`);

  // Verify connection to source database
  console.log("\n[1/3] Verifying source database connection...");
  const client = new pg.Client({ connectionString: sourceUrl });
  try {
    await client.connect();
    const countRes = await client.query(
      "SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'finos'"
    );
    const tableCount = countRes.rows[0]?.count ?? 0;
    console.log(`      Connected successfully. finos schema has ${tableCount} tables.`);
  } catch (err) {
    console.error(`ERROR: Failed to connect to source database: ${formatError(err)}`);
    process.exit(1);
  } finally {
    await client.end().catch(() => {});
  }

  // Execute dump
  console.log("\n[2/3] Executing pg_dump custom-format archive...");
  let dumpResult;
  try {
    dumpResult = await executePgDump({
      sourceUrl,
      outputPath,
      verbose,
    });
    console.log(`      Dump completed in ${dumpResult.durationMs}ms via ${dumpResult.runner} runner.`);
  } catch (err) {
    console.error(`ERROR: Backup failed: ${formatError(err)}`);
    process.exit(1);
  }

  // Verify archive validity with pg_restore --list
  console.log("\n[3/3] Validating archive table of contents (TOC)...");
  try {
    const toc = await verifyArchiveTOC(outputPath);
    if (toc) {
      console.log(`      Archive TOC validated successfully (${toc.entries} entries).`);
    } else {
      console.log("      Archive TOC validation skipped (pg_restore runner not available for verification).");
    }
  } catch (err) {
    console.error(`ERROR: Archive TOC check failed: ${formatError(err)}`);
    process.exit(1);
  }

  const sizeKb = (dumpResult.sizeBytes / 1024).toFixed(2);
  const sizeMb = (dumpResult.sizeBytes / (1024 * 1024)).toFixed(3);

  console.log("\n==================================================================");
  console.log(" BACKUP COMPLETED SUCCESSFULLY");
  console.log("==================================================================");
  console.log(`Archive File    : ${dumpResult.outputPath}`);
  console.log(`Archive Size    : ${dumpResult.sizeBytes} bytes (${sizeKb} KB / ${sizeMb} MB)`);
  console.log(`SHA-256 Checksum: ${dumpResult.sha256}`);
  console.log(`Backup Duration : ${dumpResult.durationMs}ms`);
  console.log(`Completed At    : ${new Date().toISOString()}`);
  console.log("==================================================================\n");
  process.exit(0);
}

main().catch((err) => {
  console.error("Unhandled backup error:", formatError(err));
  process.exit(1);
});
