import { createHash } from "node:crypto";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import pg from "pg";

export const PROTECTED_DB_NAMES = new Set([
  "finos",
  "postgres",
  "production",
  "prod",
  "live",
  "main",
  "master",
  "finos_production",
  "finos_prod",
  "finos_live",
  "defaultdb",
]);

export const DISPOSABLE_NAME_PATTERN = /(?:drill|test|disposable|restore|temp|verify)/i;

/**
 * Parse and validate a PostgreSQL connection URL.
 */
export function parsePostgresUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") {
    throw new Error("Missing PostgreSQL connection URL.");
  }
  if (rawUrl.startsWith("file:")) {
    throw new Error(`Invalid PostgreSQL connection URL '${rawUrl}'. SQLite/file URLs are not supported for Postgres backups.`);
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    throw new Error(`Invalid database URL '${rawUrl}': ${err.message}`);
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(`Expected postgresql:// or postgres:// URL, got '${parsed.protocol}'`);
  }

  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!database) {
    throw new Error(`Database URL '${redactUrl(rawUrl)}' lacks a database name in the path.`);
  }

  return {
    url: rawUrl,
    protocol: parsed.protocol,
    host: parsed.hostname || "localhost",
    port: parsed.port ? parseInt(parsed.port, 10) : 5432,
    user: decodeURIComponent(parsed.username || "finos"),
    password: decodeURIComponent(parsed.password || ""),
    database,
  };
}

/**
 * Redact passwords in connection URLs for safe logging.
 */
export function redactUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) {
      parsed.password = "******";
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Format connection components back into a URL.
 */
export function formatPostgresUrl({ user, password, host, port = 5432, database }) {
  const auth = password ? `${encodeURIComponent(user)}:${encodeURIComponent(password)}@` : user ? `${encodeURIComponent(user)}@` : "";
  return `postgresql://${auth}${host}:${port}/${encodeURIComponent(database)}`;
}

function dockerDatabaseHost(host) {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" ? "host.docker.internal" : host;
}

/**
 * Find a running Docker container hosting PostgreSQL.
 */
export function getDockerPostgresContainer() {
  if (process.env.FINOS_DOCKER_CONTAINER) {
    return process.env.FINOS_DOCKER_CONTAINER;
  }
  try {
    const output = execFileSync("docker", ["ps", "--format", "{{.Names}}\t{{.Image}}"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const lines = output.trim().split("\n").filter(Boolean);
    const candidates = [];
    for (const line of lines) {
      const [name, image] = line.split("\t");
      if (name && (name.includes("finos-db") || (image && image.includes("postgres")))) {
        candidates.push(name.trim());
      }
    }
    // Prefer finos-db or finos-db-e2e
    const exactFinos = candidates.find((n) => n === "finos-db" || n === "finos-db-e2e");
    if (exactFinos) return exactFinos;
    return candidates[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Detect tool runner (native CLI or Docker).
 */
export function findPgTool(toolName) {
  const envOverride = process.env[`${toolName.toUpperCase()}_PATH`];
  if (envOverride && existsSync(envOverride)) {
    return { type: "native", command: envOverride };
  }

  // Check if available on system PATH
  try {
    execFileSync(toolName, ["--version"], { stdio: "ignore" });
    return { type: "native", command: toolName };
  } catch {
    // Check Docker
    const container = getDockerPostgresContainer();
    if (container) {
      return { type: "docker", container, command: toolName };
    }
  }

  return null;
}

/**
 * Validate target database safety guards.
 * Prevents dropping or overwriting live databases.
 */
export function validateTargetGuards({ sourceUrl, targetInput, forceDisposableConfirm = false }) {
  if (!targetInput || !String(targetInput).trim()) {
    throw new Error(
      "Explicit target database name or URL is required.\n" +
      "Provide --target <name|url> or set TARGET_DATABASE_URL.\n" +
      "Example: npm run db:restore:verify -- --target finos_restore_drill"
    );
  }

  const cleanTarget = String(targetInput).trim();
  const source = parsePostgresUrl(sourceUrl);

  let target;
  if (cleanTarget.startsWith("postgres://") || cleanTarget.startsWith("postgresql://")) {
    target = parsePostgresUrl(cleanTarget);
  } else {
    // Target is a database name on the same Postgres host
    target = {
      ...source,
      database: cleanTarget,
      url: formatPostgresUrl({ ...source, database: cleanTarget }),
    };
  }

  const targetDbLower = target.database.toLowerCase();
  const sourceDbLower = source.database.toLowerCase();

  // Guard 1: Never overwrite source database
  if (targetDbLower === sourceDbLower) {
    throw new Error(
      `SAFETY VIOLATION: Target database '${target.database}' matches source database!\n` +
      `Overwriting or restoring directly into the live/source database is strictly prohibited.`
    );
  }

  // Guard 2: Never allow protected / live database names
  if (PROTECTED_DB_NAMES.has(targetDbLower)) {
    throw new Error(
      `SAFETY VIOLATION: Target database '${target.database}' is a protected/live database name!\n` +
      `Restore drills must target a disposable, non-production database (e.g. 'finos_restore_drill').`
    );
  }

  if (!/^[a-z][a-z0-9_]{0,62}$/.test(target.database)) {
    throw new Error("SAFETY GUARD: Target database name must contain only lowercase letters, digits, and underscores and start with a letter.");
  }

  // Guard 3: Target name must indicate disposable/drill nature unless explicitly confirmed
  if (!DISPOSABLE_NAME_PATTERN.test(targetDbLower) && !forceDisposableConfirm) {
    throw new Error(
      `SAFETY GUARD: Target database name '${target.database}' does not contain a recognized disposable pattern\n` +
      `(e.g. 'drill', 'test', 'restore', 'temp', or 'disposable').\n` +
      `Recommended name: 'finos_restore_drill'.\n` +
      `To override with an arbitrary name, pass --force-target-confirm.`
    );
  }

  return { source, target };
}

/**
 * Ensure the target database exists and is completely fresh (empty),
 * or recreate it if explicitly allowed for disposable drill databases.
 */
export async function ensureTargetDatabaseReady({ source, target, recreateDisposable = false }) {
  // Connect to administrative database (postgres) to inspect/create target DB
  const adminDbUrl = process.env.FINOS_ADMIN_DATABASE_URL ||
    formatPostgresUrl({ ...target, database: "postgres" });
  const admin = parsePostgresUrl(adminDbUrl);
  if (admin.host !== target.host || admin.port !== target.port) throw new Error("SAFETY GUARD: Admin connection must point to the target server and port.");

  const adminClient = new pg.Client({ connectionString: adminDbUrl });
  let adminConnected = false;
  try {
    await adminClient.connect();
    adminConnected = true;
  } catch (err) {
    // If connecting to 'postgres' fails, try connecting directly to target if it exists
    adminConnected = false;
  }

  if (adminConnected) {
    try {
      const existsRes = await adminClient.query(
        "SELECT 1 FROM pg_database WHERE datname = $1",
        [target.database]
      );
      const exists = existsRes.rows.length > 0;

      if (exists) {
        // Inspect whether target database has tables
        const targetClient = new pg.Client({ connectionString: target.url });
        await targetClient.connect();
        let tableCount = 0;
        try {
          const countRes = await targetClient.query(
            "SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema NOT IN ('information_schema', 'pg_catalog')"
          );
          tableCount = countRes.rows[0]?.count ?? 0;
        } finally {
          await targetClient.end();
        }

        if (tableCount > 0) {
          if (!recreateDisposable) {
            throw new Error(
              `SAFETY GUARD: Target database '${target.database}' already exists and contains ${tableCount} tables.\n` +
              `It is NOT fresh/empty. Refusing to overwrite existing database objects.\n` +
              `To drop and recreate this disposable drill database, pass --recreate-disposable.`
            );
          }

          // Verify disposable name before dropping
          if (!DISPOSABLE_NAME_PATTERN.test(target.database.toLowerCase())) {
            throw new Error(
              `REFUSING TO DROP: Target database '${target.database}' does not match disposable pattern.\n` +
              `Only disposable drill databases matching pattern /(drill|test|temp|restore|disposable)/ can be dropped.`
            );
          }

          console.log(`[drill-guard] Target '${target.database}' exists with ${tableCount} tables. Dropping and recreating fresh disposable database...`);
          await adminClient.query(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
            [target.database]
          );
          await adminClient.query(`DROP DATABASE "${target.database}"`);
          await adminClient.query(`CREATE DATABASE "${target.database}"`);
          console.log(`[drill-guard] Fresh database '${target.database}' created.`);
        } else {
          console.log(`[drill-guard] Target database '${target.database}' exists and is completely fresh (0 tables).`);
        }
      } else {
        console.log(`[drill-guard] Creating fresh target database '${target.database}'...`);
        await adminClient.query(`CREATE DATABASE "${target.database}"`);
        console.log(`[drill-guard] Fresh target database '${target.database}' created.`);
      }
    } finally {
      await adminClient.end();
    }
  } else {
    // Admin connection wasn't available; check direct target connection
    const targetClient = new pg.Client({ connectionString: target.url });
    await targetClient.connect();
    try {
      const countRes = await targetClient.query(
        "SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema NOT IN ('information_schema', 'pg_catalog')"
      );
      const tableCount = countRes.rows[0]?.count ?? 0;
      if (tableCount > 0) {
        throw new Error(
          `SAFETY GUARD: Target database '${target.database}' already contains ${tableCount} tables.\n` +
          `Refusing to overwrite a non-empty database.`
        );
      }
    } finally {
      await targetClient.end();
    }
  }
}

/**
 * Execute pg_dump custom format.
 */
export async function executePgDump({ sourceUrl, outputPath, verbose = false }) {
  const runner = findPgTool("pg_dump");
  if (!runner) {
    throw new Error(
      "Neither 'pg_dump' nor a running Postgres Docker container ('finos-db') was found.\n" +
      "Please ensure pg_dump is installed in PATH or start Postgres container via: docker compose up -d db"
    );
  }

  const parsed = parsePostgresUrl(sourceUrl);
  await mkdir(dirname(outputPath), { recursive: true });

  const startTime = Date.now();

  if (runner.type === "native") {
    if (verbose) console.log(`[backup] Using native pg_dump at ${runner.command}`);
    await new Promise((resolve, reject) => {
      const args = [
        "--format=custom",
        `--file=${outputPath}`,
        (() => { const url = new URL(sourceUrl); url.password = ""; return url.toString(); })(),
      ];
      const child = spawn(runner.command, args, {
        env: { ...process.env, PGPASSWORD: parsed.password },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr.on("data", (d) => { stderr += d.toString(); });
      child.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`pg_dump failed with exit code ${code}: ${stderr.trim()}`));
      });
      child.on("error", reject);
    });
  } else {
    // Docker execution
    if (verbose) console.log(`[backup] Using Docker container '${runner.container}' for pg_dump`);
    await new Promise((resolve, reject) => {
      const args = [
        "exec",
        "-i",
        "-e",
        `PGPASSWORD=${parsed.password}`,
        runner.container,
        "pg_dump",
        "-h",
        dockerDatabaseHost(parsed.host),
        "-p",
        String(parsed.port),
        "-U",
        parsed.user,
        "-d",
        parsed.database,
        "--format=custom",
      ];
      const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
      const outStream = createWriteStream(outputPath);
      let stderr = "";
      let childDone = false;
      let streamDone = false;
      const finish = () => { if (childDone && streamDone) resolve(); };

      child.stdout.pipe(outStream);
      child.stderr.on("data", (d) => { stderr += d.toString(); });

      child.on("close", (code) => {
        if (code === 0) { childDone = true; finish(); }
        else reject(new Error(`Docker pg_dump failed with exit code ${code}: ${stderr.trim()}`));
      });
      child.on("error", reject);
      outStream.on("finish", () => { streamDone = true; finish(); });
      outStream.on("error", reject);
    });
  }

  const durationMs = Date.now() - startTime;
  if (!existsSync(outputPath)) {
    throw new Error(`Dump completed but output file was not found at ${outputPath}`);
  }

  const stat = statSync(outputPath);
  if (stat.size === 0) {
    throw new Error(`Dump completed but output file is 0 bytes at ${outputPath}`);
  }

  // Calculate SHA-256
  const sha256 = await calculateFileSha256(outputPath);

  return {
    outputPath,
    sizeBytes: stat.size,
    sha256,
    durationMs,
    runner: runner.type,
  };
}

/**
 * Execute pg_restore custom format into target database.
 */
export async function executePgRestore({ targetUrl, archivePath, verbose = false }) {
  if (!existsSync(archivePath)) {
    throw new Error(`Archive file not found at ${archivePath}`);
  }

  const runner = findPgTool("pg_restore");
  if (!runner) {
    throw new Error(
      "Neither 'pg_restore' nor a running Postgres Docker container ('finos-db') was found."
    );
  }

  const parsed = parsePostgresUrl(targetUrl);
  const startTime = Date.now();

  if (runner.type === "native") {
    if (verbose) console.log(`[restore] Using native pg_restore at ${runner.command}`);
    await new Promise((resolve, reject) => {
      const args = [
        "--no-owner",
        "--exit-on-error",
        `--dbname=${(() => { const url = new URL(targetUrl); url.password = ""; return url.toString(); })()}`,
        archivePath,
      ];
      const child = spawn(runner.command, args, {
        env: { ...process.env, PGPASSWORD: parsed.password },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr.on("data", (d) => { stderr += d.toString(); });
      child.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`pg_restore failed with exit code ${code}: ${stderr.trim()}`));
      });
      child.on("error", reject);
    });
  } else {
    // Docker execution
    if (verbose) console.log(`[restore] Using Docker container '${runner.container}' for pg_restore`);
    await new Promise((resolve, reject) => {
      const args = [
        "exec",
        "-i",
        "-e",
        `PGPASSWORD=${parsed.password}`,
        runner.container,
        "pg_restore",
        "-h",
        dockerDatabaseHost(parsed.host),
        "-p",
        String(parsed.port),
        "-U",
        parsed.user,
        "-d",
        parsed.database,
        "--no-owner",
        "--exit-on-error",
      ];
      const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
      const inStream = createReadStream(archivePath);
      let stderr = "";

      inStream.pipe(child.stdin);
      child.stderr.on("data", (d) => { stderr += d.toString(); });

      child.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`Docker pg_restore failed with exit code ${code}: ${stderr.trim()}`));
      });
      child.on("error", reject);
      inStream.on("error", reject);
    });
  }

  const durationMs = Date.now() - startTime;
  return { durationMs, runner: runner.type };
}

/**
 * Verify custom archive validity with pg_restore --list.
 */
export async function verifyArchiveTOC(archivePath) {
  const runner = findPgTool("pg_restore");
  if (!runner) return null;

  return new Promise((resolve, reject) => {
    let output = "";
    if (runner.type === "native") {
      const child = spawn(runner.command, ["--list", archivePath], { stdio: ["ignore", "pipe", "pipe"] });
      child.stdout.on("data", (d) => { output += d.toString(); });
      child.on("close", (code) => {
        if (code === 0) {
          const lines = output.split("\n").filter((l) => l.trim() && !l.startsWith(";"));
          resolve({ entries: lines.length });
        } else {
          reject(new Error(`pg_restore --list exited with code ${code}`));
        }
      });
      child.on("error", reject);
    } else {
      const child = spawn("docker", ["exec", "-i", runner.container, "pg_restore", "--list"], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      const inStream = createReadStream(archivePath);
      inStream.pipe(child.stdin);
      child.stdout.on("data", (d) => { output += d.toString(); });
      child.on("close", (code) => {
        if (code === 0) {
          const lines = output.split("\n").filter((l) => l.trim() && !l.startsWith(";"));
          resolve({ entries: lines.length });
        } else {
          reject(new Error(`Docker pg_restore --list exited with code ${code}`));
        }
      });
      child.on("error", reject);
    }
  });
}

/**
 * Calculate SHA-256 checksum of a file.
 */
export async function calculateFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

/**
 * Compare data integrity between source and target databases.
 */
export async function compareDatabaseIntegrity({ sourceUrl, targetUrl, schema = "finos" }) {
  const sourceClient = new pg.Client({ connectionString: sourceUrl });
  const targetClient = new pg.Client({ connectionString: targetUrl });

  await sourceClient.connect();
  await targetClient.connect();

  try {
    // List all tables in schema
    const tablesRes = await targetClient.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name`,
      [schema]
    );
    const tables = tablesRes.rows.map((r) => r.table_name);
    const sourceTablesRes = await sourceClient.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name`,
      [schema]
    );
    const sourceTables = sourceTablesRes.rows.map((r) => r.table_name);

    const sourceCounts = {};
    const targetCounts = {};
    const discrepancies = [];
    for (const table of sourceTables) if (!tables.includes(table)) discrepancies.push({ table, sourceCount: "present", targetCount: "missing" });
    for (const table of tables) if (!sourceTables.includes(table)) discrepancies.push({ table, sourceCount: "missing", targetCount: "present" });
    let totalRows = 0;

    for (const table of tables) {
      if (!sourceTables.includes(table)) continue;
      const sRes = await sourceClient.query(`SELECT count(*)::bigint AS count FROM "${schema}"."${table}"`);
      const tRes = await targetClient.query(`SELECT count(*)::bigint AS count FROM "${schema}"."${table}"`);
      const sCount = Number(sRes.rows[0]?.count ?? 0);
      const tCount = Number(tRes.rows[0]?.count ?? 0);

      sourceCounts[table] = sCount;
      targetCounts[table] = tCount;
      totalRows += tCount;

      if (sCount !== tCount) {
        discrepancies.push({
          table,
          sourceCount: sCount,
          targetCount: tCount,
        });
      }
    }

    // Verify RLS policies
    const rlsRes = await targetClient.query(
      `SELECT count(*)::int AS count
       FROM pg_policy pol
       JOIN pg_class cls ON pol.polrelid = cls.oid
       JOIN pg_namespace nsp ON cls.relnamespace = nsp.oid
       WHERE nsp.nspname = $1`,
      [schema]
    );
    const rlsCount = rlsRes.rows[0]?.count ?? 0;

    // Verify constraints count
    const constraintsRes = await targetClient.query(
      `SELECT count(*)::int AS count
       FROM information_schema.table_constraints
       WHERE table_schema = $1`,
      [schema]
    );
    const constraintCount = constraintsRes.rows[0]?.count ?? 0;

    return {
      tableCount: tables.length,
      totalRows,
      tables,
      sourceCounts,
      targetCounts,
      discrepancies,
      rlsCount,
      constraintCount,
      matched: discrepancies.length === 0,
    };
  } finally {
    await sourceClient.end();
    await targetClient.end();
  }
}
