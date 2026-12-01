import { createHash } from "node:crypto";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import pg from "pg";

const REDACTED = "***";
const PASSWORD_QUERY_KEYS = new Set(["password", "passwd", "pwd"]);
const MIGRATION_DIRECTORY = new URL("../packages/database/migrations/", import.meta.url);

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
 * Replace credential material in arbitrary text before it reaches a log,
 * terminal or error report. Handles URL userinfo, password key/value pairs and
 * caller-supplied secret values (including their URL-encoded form).
 */
export function redactSecrets(value, secrets = []) {
  let text = typeof value === "string" ? value : value == null ? "" : String(value);
  const variants = new Set();
  for (const secret of secrets) {
    if (typeof secret !== "string" || secret.length === 0) continue;
    variants.add(secret);
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) variants.add(encoded);
  }
  for (const variant of [...variants].sort((a, b) => b.length - a.length)) {
    text = text.split(variant).join(REDACTED);
  }
  // scheme://user:password@host - never echo the password, even for a URL we
  // could not parse. The password cannot contain an unescaped @ or / in a URL.
  text = text.replace(
    /([a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:)([^\s/@]*)(@)/gi,
    `$1${REDACTED}$3`,
  );
  // password=... / pwd: ... / PGPASSWORD=...
  text = text.replace(
    /\b(password|passwd|pwd|PGPASSWORD)\b(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
    `$1$2${REDACTED}`,
  );
  // --password value / --password=value
  text = text.replace(/(--password(?:=|\s+))([^\s]+)/gi, `$1${REDACTED}`);
  return text;
}

/**
 * Render an error for operator output without exposing embedded credentials or
 * enumerable properties (driver errors sometimes carry connection details).
 */
export function formatError(error, { secrets = [] } = {}) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const code = error && typeof error === "object" && typeof error.code === "string"
    ? ` (${error.code})`
    : "";
  return redactSecrets(`${message || "Unknown error"}${code}`, secrets);
}

function hasPassword(value) {
  return typeof value === "string" && value.length > 0;
}

function sanitizedUrl(rawUrl, { removePassword = false } = {}) {
  const parsed = new URL(rawUrl);
  parsed.password = removePassword ? "" : REDACTED;
  for (const key of [...parsed.searchParams.keys()]) {
    if (!PASSWORD_QUERY_KEYS.has(key.toLowerCase())) continue;
    if (removePassword) parsed.searchParams.delete(key);
    else parsed.searchParams.set(key, REDACTED);
  }
  return parsed.toString();
}

/** Strip credentials from a connection URL for display. */
export function redactUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) return "";
  try {
    return sanitizedUrl(rawUrl);
  } catch {
    // An unparseable value may still contain a readable URL and password.
    return redactSecrets(rawUrl);
  }
}

/** Build a connection URL safe to pass in a subprocess argument list. */
function connectionUrlWithoutPassword(rawUrl) {
  return sanitizedUrl(rawUrl, { removePassword: true });
}

function secretValues(parsed) {
  const values = new Set();
  if (hasPassword(parsed.password)) values.add(parsed.password);
  if (hasPassword(parsed.rawPassword)) values.add(parsed.rawPassword);
  if (hasPassword(parsed.password)) values.add(encodeURIComponent(parsed.password));
  return [...values].filter(Boolean);
}

function escapePgPass(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/:/g, "\\:");
}

/**
 * Create credential files with owner-only permissions. PGPASSFILE keeps the
 * password out of the native client's environment and arguments; the Docker
 * env file keeps it out of `docker exec -e KEY=value` arguments.
 */
async function createCredentialFiles(parsed) {
  if (!hasPassword(parsed.password)) return null;
  const directory = await mkdtemp(join(tmpdir(), "finos-db-credentials-"));
  const pgpassPath = join(directory, "pgpass");
  const dockerEnvPath = join(directory, "docker.env");
  const pgpassLine = [
    escapePgPass(parsed.host),
    escapePgPass(parsed.port),
    escapePgPass(parsed.database),
    escapePgPass(parsed.user),
    escapePgPass(parsed.password),
  ].join(":") + "\n";
  try {
    await Promise.all([
      writeFile(pgpassPath, pgpassLine, { encoding: "utf8", mode: 0o600 }),
      writeFile(dockerEnvPath, `PGPASSWORD=${parsed.password}\n`, { encoding: "utf8", mode: 0o600 }),
    ]);
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return {
    pgpassPath,
    dockerEnvPath,
    secrets: secretValues(parsed),
    async cleanup() {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    },
  };
}

function childEnvironment(base, credentials) {
  const env = { ...base };
  if (!credentials) return env;
  delete env.PGPASSWORD;
  env.PGPASSFILE = credentials.pgpassPath;
  return env;
}

function subprocessError(label, code, stderr, credentials) {
  const detail = redactSecrets(stderr.trim(), credentials?.secrets ?? []);
  const suffix = detail ? `: ${detail.slice(0, 4000)}` : "";
  return new Error(`${label} failed with exit code ${code}${suffix}`);
}

/**
 * Parse and validate a PostgreSQL connection URL.
 */
export function parsePostgresUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") {
    throw new Error("Missing PostgreSQL connection URL.");
  }
  if (rawUrl.startsWith("file:")) {
    throw new Error("Invalid PostgreSQL connection URL. SQLite/file URLs are not supported for Postgres backups.");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid database URL. Expected postgresql://user:password@host:port/database.");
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
    rawPassword: parsed.password || "",
    database,
  };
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
 * Execute pg_dump custom format. The password travels through PGPASSFILE for a
 * native client and a 0600 --env-file for the Docker fallback; it is never part
 * of the spawned command line.
 */
export async function executePgDump({
  sourceUrl,
  outputPath,
  verbose = false,
  spawnImpl = spawn,
  findRunner = findPgTool,
}) {
  const runner = findRunner("pg_dump");
  if (!runner) {
    throw new Error(
      "Neither 'pg_dump' nor a running Postgres Docker container ('finos-db') was found.\n" +
      "Please ensure pg_dump is installed in PATH or start Postgres container via: docker compose up -d db"
    );
  }

  const parsed = parsePostgresUrl(sourceUrl);
  await mkdir(dirname(outputPath), { recursive: true });
  const credentials = await createCredentialFiles(parsed);

  const startTime = Date.now();

  try {
    if (runner.type === "native") {
      if (verbose) console.log(`[backup] Using native pg_dump at ${runner.command}`);
      await new Promise((resolve, reject) => {
        const args = [
          "--format=custom",
          `--file=${outputPath}`,
          connectionUrlWithoutPassword(sourceUrl),
        ];
        const child = spawnImpl(runner.command, args, {
          env: childEnvironment(process.env, credentials),
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stderr = "";
        child.stderr.on("data", (d) => { stderr += d.toString(); });
        child.on("close", (code) => {
          if (code === 0) resolve();
          else reject(subprocessError("pg_dump", code, stderr, credentials));
        });
        child.on("error", (error) => reject(new Error(formatError(error, credentials ?? {}))));
      });
    } else {
      // Docker execution. --env-file feeds the password to `docker exec`
      // without placing it in argv (unlike `-e PGPASSWORD=...`).
      if (verbose) console.log(`[backup] Using Docker container '${runner.container}' for pg_dump`);
      await new Promise((resolve, reject) => {
        const args = ["exec", "-i"];
        if (credentials) args.push("--env-file", credentials.dockerEnvPath);
        args.push(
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
        );
        const child = spawnImpl("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
        const outStream = createWriteStream(outputPath);
        let stderr = "";
        let childDone = false;
        let streamDone = false;
        const finish = () => { if (childDone && streamDone) resolve(); };

        child.stdout.pipe(outStream);
        child.stderr.on("data", (d) => { stderr += d.toString(); });

        child.on("close", (code) => {
          if (code === 0) { childDone = true; finish(); }
          else {
            child.stdout.unpipe(outStream);
            outStream.destroy();
            reject(subprocessError("Docker pg_dump", code, stderr, credentials));
          }
        });
        child.on("error", (error) => {
          child.stdout.unpipe(outStream);
          outStream.destroy();
          reject(new Error(formatError(error, credentials)));
        });
        outStream.on("finish", () => { streamDone = true; finish(); });
        outStream.on("error", (error) => reject(new Error(formatError(error, credentials))));
      });
    }
  } finally {
    await credentials?.cleanup();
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
export async function executePgRestore({
  targetUrl,
  archivePath,
  verbose = false,
  spawnImpl = spawn,
  findRunner = findPgTool,
}) {
  if (!existsSync(archivePath)) {
    throw new Error(`Archive file not found at ${archivePath}`);
  }

  const runner = findRunner("pg_restore");
  if (!runner) {
    throw new Error(
      "Neither 'pg_restore' nor a running Postgres Docker container ('finos-db') was found."
    );
  }

  const parsed = parsePostgresUrl(targetUrl);
  const credentials = await createCredentialFiles(parsed);
  const startTime = Date.now();

  try {
    if (runner.type === "native") {
      if (verbose) console.log(`[restore] Using native pg_restore at ${runner.command}`);
      await new Promise((resolve, reject) => {
        const args = [
          "--no-owner",
          "--exit-on-error",
          `--dbname=${connectionUrlWithoutPassword(targetUrl)}`,
          archivePath,
        ];
        const child = spawnImpl(runner.command, args, {
          env: childEnvironment(process.env, credentials),
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stderr = "";
        child.stderr.on("data", (d) => { stderr += d.toString(); });
        child.on("close", (code) => {
          if (code === 0) resolve();
          else reject(subprocessError("pg_restore", code, stderr, credentials));
        });
        child.on("error", (error) => reject(new Error(formatError(error, credentials ?? {}))));
      });
    } else {
      // Docker execution. The archive reaches pg_restore over stdin; the
      // password reaches it through a 0600 env file, never argv.
      if (verbose) console.log(`[restore] Using Docker container '${runner.container}' for pg_restore`);
      await new Promise((resolve, reject) => {
        const args = ["exec", "-i"];
        if (credentials) args.push("--env-file", credentials.dockerEnvPath);
        args.push(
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
        );
        const child = spawnImpl("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
        const inStream = createReadStream(archivePath);
        let stderr = "";

        inStream.pipe(child.stdin);
        child.stderr.on("data", (d) => { stderr += d.toString(); });

        child.on("close", (code) => {
          if (code === 0) resolve();
          else reject(subprocessError("Docker pg_restore", code, stderr, credentials));
        });
        child.on("error", (error) => {
          inStream.destroy();
          reject(new Error(formatError(error, credentials)));
        });
        inStream.on("error", (error) => reject(new Error(formatError(error, credentials))));
      });
    }
  } finally {
    await credentials?.cleanup();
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
 * Load the tracked migration checksums exactly as scripts/migrate.mjs records
 * them (LF-normalised SHA-256 over each SQL file).
 */
export async function loadMigrationChecksums(directory = MIGRATION_DIRECTORY) {
  const names = (await readdir(directory))
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();
  return Promise.all(names.map(async (name) => {
    const raw = await readFile(new URL(name, directory), "utf8");
    return {
      name,
      checksum: createHash("sha256").update(raw.replace(/\r\n/g, "\n")).digest("hex"),
    };
  }));
}

/**
 * Report the age of a supplied archive against the documented recovery-point
 * expectation. A maxAgeHours of 0 disables the check for deliberate historical
 * drills.
 */
export function evaluateArchiveStaleness({ mtimeMs, nowMs = Date.now(), maxAgeHours = 26 }) {
  if (maxAgeHours != null && (!Number.isFinite(maxAgeHours) || maxAgeHours < 0)) {
    throw new Error("--max-age-hours must be a non-negative number.");
  }
  if (!Number.isFinite(mtimeMs)) {
    throw new Error("Archive modification time could not be read.");
  }
  const ageHours = Math.max(0, (nowMs - mtimeMs) / 3_600_000);
  const limit = Number(maxAgeHours ?? 0);
  return {
    ageHours,
    maxAgeHours: limit,
    stale: limit > 0 && ageHours > limit,
  };
}

function quoteIdentifier(identifier) {
  if (!/^[a-z_][a-z0-9_]*$/.test(identifier)) {
    throw new Error("Unsafe SQL identifier in recovery verification.");
  }
  return `"${identifier}"`;
}

function quotedTable(identifier) {
  return `"${String(identifier).replaceAll('"', '""')}"`;
}

async function listTables(client, schema) {
  const result = await client.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name`,
    [schema],
  );
  return result.rows.map((row) => row.table_name);
}

async function countRows(client, schema, table) {
  const result = await client.query(
    `SELECT count(*)::bigint AS count FROM ${quotedTable(schema)}.${quotedTable(table)}`,
  );
  return Number(result.rows[0]?.count ?? 0);
}

async function readMigrations(client, schema, tables) {
  if (!tables.has("schema_migrations")) return { available: false, rows: [] };
  const result = await client.query(
    `SELECT name, checksum FROM ${quotedTable(schema)}.schema_migrations ORDER BY name`,
  );
  return { available: true, rows: result.rows };
}

async function readLedgerEvidence(client, schema, tables) {
  if (!tables.has("journals") || !tables.has("journal_lines")) {
    return { available: false };
  }
  const result = await client.query(`
    SELECT
      (SELECT count(*) FROM ${quotedTable(schema)}.journals)::text AS journal_count,
      (SELECT count(*) FROM ${quotedTable(schema)}.journal_lines)::text AS line_count,
      (SELECT count(*) FROM ${quotedTable(schema)}.journals j
        WHERE NOT EXISTS (SELECT 1 FROM ${quotedTable(schema)}.journal_lines l
          WHERE l.business_id = j.business_id AND l.journal_id = j.id))::text AS empty_journal_count,
      (SELECT count(*) FROM (
        SELECT business_id, journal_id
        FROM ${quotedTable(schema)}.journal_lines
        GROUP BY business_id, journal_id
        HAVING sum(debit_paise) <> sum(credit_paise)
      ) unbalanced)::text AS unbalanced_journal_count,
      (SELECT count(*) FROM ${quotedTable(schema)}.journal_lines
        WHERE (debit_paise = 0 AND credit_paise = 0)
           OR (debit_paise <> 0 AND credit_paise <> 0))::text AS invalid_line_count,
      (SELECT coalesce(sum(debit_paise), 0) FROM ${quotedTable(schema)}.journal_lines)::text AS total_debit_paise,
      (SELECT coalesce(sum(credit_paise), 0) FROM ${quotedTable(schema)}.journal_lines)::text AS total_credit_paise
  `);
  const row = result.rows[0] ?? {};
  return {
    available: true,
    journalCount: String(row.journal_count ?? "0"),
    lineCount: String(row.line_count ?? "0"),
    emptyJournalCount: String(row.empty_journal_count ?? "0"),
    unbalancedJournalCount: String(row.unbalanced_journal_count ?? "0"),
    invalidLineCount: String(row.invalid_line_count ?? "0"),
    totalDebitPaise: String(row.total_debit_paise ?? "0"),
    totalCreditPaise: String(row.total_credit_paise ?? "0"),
  };
}

async function readInvoiceEvidence(client, schema, tables) {
  if (!tables.has("invoices")) return { available: false };
  const hasLines = tables.has("invoice_lines");
  const lineCount = hasLines
    ? `(SELECT count(*) FROM ${quotedTable(schema)}.invoice_lines)::text`
    : `'0'`;
  const lineTotals = hasLines
    ? `(SELECT count(*) FROM (
         SELECT i.business_id, i.id
         FROM ${quotedTable(schema)}.invoices i
         JOIN ${quotedTable(schema)}.invoice_lines l
           ON l.business_id = i.business_id AND l.invoice_id = i.id
         GROUP BY i.business_id, i.id, i.total_paise
         HAVING sum(l.total_paise) <> i.total_paise
       ) mismatched_lines)::text`
    : `'0'`;
  const result = await client.query(`
    SELECT
      (SELECT count(*) FROM ${quotedTable(schema)}.invoices)::text AS invoice_count,
      ${lineCount} AS line_count,
      (SELECT coalesce(sum(taxable_paise), 0) FROM ${quotedTable(schema)}.invoices)::text AS total_taxable_paise,
      (SELECT coalesce(sum(tax_paise), 0) FROM ${quotedTable(schema)}.invoices)::text AS total_tax_paise,
      (SELECT coalesce(sum(total_paise), 0) FROM ${quotedTable(schema)}.invoices)::text AS total_paise,
      (SELECT count(*) FROM ${quotedTable(schema)}.invoices
        WHERE total_paise <> taxable_paise + tax_paise)::text AS header_total_mismatch_count,
      ${lineTotals} AS line_total_mismatch_count
  `);
  const row = result.rows[0] ?? {};
  return {
    available: true,
    invoiceCount: String(row.invoice_count ?? "0"),
    lineCount: String(row.line_count ?? "0"),
    totalTaxablePaise: String(row.total_taxable_paise ?? "0"),
    totalTaxPaise: String(row.total_tax_paise ?? "0"),
    totalPaise: String(row.total_paise ?? "0"),
    headerTotalMismatchCount: String(row.header_total_mismatch_count ?? "0"),
    lineTotalMismatchCount: String(row.line_total_mismatch_count ?? "0"),
  };
}

function digestRows(rows) {
  const hash = createHash("sha256");
  for (const row of rows) {
    hash.update(row);
    hash.update("\n");
  }
  return hash.digest("hex");
}

async function readJournalContent(client, schema, tables, sampleSize) {
  if (!tables.has("journals")) return { available: false };
  const headers = await client.query(
    `SELECT row_to_json(sampled)::text AS row FROM (
       SELECT * FROM ${quotedTable(schema)}.journals
       ORDER BY effective_date DESC, id DESC
       LIMIT $1
     ) sampled`,
    [sampleSize],
  );
  let lines = [];
  if (tables.has("journal_lines")) {
    const lineRes = await client.query(
      `WITH sampled AS (
         SELECT business_id, id FROM ${quotedTable(schema)}.journals
         ORDER BY effective_date DESC, id DESC
         LIMIT $1
       )
       SELECT row_to_json(l)::text AS row
       FROM ${quotedTable(schema)}.journal_lines l
       JOIN sampled s ON s.business_id = l.business_id AND s.id = l.journal_id
       ORDER BY l.business_id::text, l.journal_id::text, l.seq`,
      [sampleSize],
    );
    lines = lineRes.rows.map((row) => row.row);
  }
  const headerRows = headers.rows.map((row) => row.row);
  return {
    available: true,
    journalsSampled: headerRows.length,
    linesSampled: lines.length,
    journalsDigest: digestRows(headerRows),
    linesDigest: digestRows(lines),
  };
}

async function readInvoiceContent(client, schema, tables, sampleSize) {
  if (!tables.has("invoices")) return { available: false };
  const headers = await client.query(
    `SELECT row_to_json(sampled)::text AS row FROM (
       SELECT * FROM ${quotedTable(schema)}.invoices
       ORDER BY invoice_date DESC, id DESC
       LIMIT $1
     ) sampled`,
    [sampleSize],
  );
  let lines = [];
  if (tables.has("invoice_lines")) {
    const lineRes = await client.query(
      `WITH sampled AS (
         SELECT business_id, id FROM ${quotedTable(schema)}.invoices
         ORDER BY invoice_date DESC, id DESC
         LIMIT $1
       )
       SELECT row_to_json(l)::text AS row
       FROM ${quotedTable(schema)}.invoice_lines l
       JOIN sampled s ON s.business_id = l.business_id AND s.id = l.invoice_id
       ORDER BY l.business_id::text, l.invoice_id::text, l.line_order, l.id`,
      [sampleSize],
    );
    lines = lineRes.rows.map((row) => row.row);
  }
  const headerRows = headers.rows.map((row) => row.row);
  return {
    available: true,
    invoicesSampled: headerRows.length,
    linesSampled: lines.length,
    invoicesDigest: digestRows(headerRows),
    linesDigest: digestRows(lines),
  };
}

/**
 * Read exact recovery evidence from one database: table inventory, row counts,
 * migration checksums, ledger invariants and representative document content.
 */
export async function inspectDatabase(client, { schema = "finos", sampleSize = 100 } = {}) {
  quoteIdentifier(schema);
  const tables = await listTables(client, schema);
  const tableSet = new Set(tables);
  const rowCounts = {};
  for (const table of tables) rowCounts[table] = await countRows(client, schema, table);

  const rlsRes = await client.query(
    `SELECT count(*)::int AS count
     FROM pg_policy pol
     JOIN pg_class cls ON pol.polrelid = cls.oid
     JOIN pg_namespace nsp ON cls.relnamespace = nsp.oid
     WHERE nsp.nspname = $1`,
    [schema],
  );
  const constraintsRes = await client.query(
    `SELECT count(*)::int AS count
     FROM information_schema.table_constraints
     WHERE table_schema = $1`,
    [schema],
  );

  const migrations = await readMigrations(client, schema, tableSet);
  const ledger = await readLedgerEvidence(client, schema, tableSet);
  const invoices = await readInvoiceEvidence(client, schema, tableSet);
  const journalContent = await readJournalContent(client, schema, tableSet, sampleSize);
  const invoiceContent = await readInvoiceContent(client, schema, tableSet, sampleSize);

  return {
    schema,
    tables,
    rowCounts,
    rlsCount: rlsRes.rows[0]?.count ?? 0,
    constraintCount: constraintsRes.rows[0]?.count ?? 0,
    migrations,
    ledger,
    invoices,
    content: { journals: journalContent, invoices: invoiceContent },
  };
}

/**
 * Compare two inspectDatabase() results without touching the databases.
 */
export function compareRecoveryEvidence(source, target, expectedMigrations = []) {
  const discrepancies = [];
  const add = (kind, message, extra = {}) => {
    discrepancies.push({ kind, message, ...extra });
  };

  const sourceTables = new Set(source.tables);
  const targetTables = new Set(target.tables);
  for (const table of sourceTables) {
    if (!targetTables.has(table)) {
      add("table_list", `finos.${table} is present in source but missing from the restored target.`, {
        table,
        sourceCount: "present",
        targetCount: "missing",
      });
    }
  }
  for (const table of targetTables) {
    if (!sourceTables.has(table)) {
      add("table_list", `finos.${table} is present in the restored target but not source.`, {
        table,
        sourceCount: "missing",
        targetCount: "present",
      });
    }
  }

  for (const table of sourceTables) {
    if (!targetTables.has(table)) continue;
    const sourceCount = source.rowCounts[table] ?? 0;
    const targetCount = target.rowCounts[table] ?? 0;
    if (sourceCount !== targetCount) {
      add(
        "row_count",
        `finos.${table}: source has ${sourceCount} rows, restored target has ${targetCount}.`,
        { table, sourceCount, targetCount },
      );
    }
  }

  if (source.rlsCount !== target.rlsCount) {
    add("rls", `RLS policy count differs: source=${source.rlsCount}, target=${target.rlsCount}.`);
  }
  if (source.constraintCount !== target.constraintCount) {
    add(
      "constraints",
      `Constraint count differs: source=${source.constraintCount}, target=${target.constraintCount}.`,
    );
  }

  const sourceMigrations = new Map(source.migrations.rows.map((row) => [row.name, row.checksum]));
  const targetMigrations = new Map(target.migrations.rows.map((row) => [row.name, row.checksum]));
  if (!source.migrations.available) add("migrations", "Source finos.schema_migrations is unavailable.");
  if (!target.migrations.available) add("migrations", "Restored finos.schema_migrations is unavailable.");

  const expectedNames = new Set(expectedMigrations.map((entry) => entry.name));
  for (const { name, checksum } of expectedMigrations) {
    if (sourceMigrations.get(name) !== checksum) {
      add("migrations", `Source migration checksum for ${name} does not match the tracked file.`);
    }
    if (targetMigrations.get(name) !== checksum) {
      add("migrations", `Restored migration checksum for ${name} does not match the tracked file.`);
    }
  }
  for (const name of new Set([...sourceMigrations.keys(), ...targetMigrations.keys()])) {
    if (!expectedNames.has(name)) {
      add("migrations", `Migration ${name} is applied but is not present in the tracked checkout.`);
    }
    if (sourceMigrations.get(name) !== targetMigrations.get(name)) {
      add("migrations", `Migration checksum differs between source and restored target for ${name}.`);
    }
  }

  if (source.ledger.available && target.ledger.available) {
    const s = source.ledger;
    const t = target.ledger;
    if (Number(t.unbalancedJournalCount) !== 0) {
      add("ledger", `Restored ledger has ${t.unbalancedJournalCount} unbalanced journals.`);
    }
    if (Number(t.emptyJournalCount) !== 0) {
      add("ledger", `Restored ledger has ${t.emptyJournalCount} journals with no lines.`);
    }
    if (Number(t.invalidLineCount) !== 0) {
      add("ledger", `Restored ledger has ${t.invalidLineCount} malformed journal lines.`);
    }
    if (t.totalDebitPaise !== t.totalCreditPaise) {
      add("ledger", `Restored ledger debits ${t.totalDebitPaise} do not equal credits ${t.totalCreditPaise}.`);
    }
    if (s.totalDebitPaise !== s.totalCreditPaise) {
      add("ledger", `Source ledger debits ${s.totalDebitPaise} do not equal credits ${s.totalCreditPaise}.`);
    }
    if (s.journalCount !== t.journalCount || s.lineCount !== t.lineCount) {
      add(
        "ledger",
        `Ledger row totals differ: source journals=${s.journalCount} lines=${s.lineCount}, target journals=${t.journalCount} lines=${t.lineCount}.`,
      );
    }
    if (s.totalDebitPaise !== t.totalDebitPaise || s.totalCreditPaise !== t.totalCreditPaise) {
      add("ledger", "Ledger debit/credit totals differ between source and restored target.");
    }
  } else {
    add("ledger", "Ledger tables are unavailable for invariant verification.");
  }

  if (source.invoices.available && target.invoices.available) {
    const s = source.invoices;
    const t = target.invoices;
    for (const field of [
      "invoiceCount",
      "lineCount",
      "totalTaxablePaise",
      "totalTaxPaise",
      "totalPaise",
    ]) {
      if (s[field] !== t[field]) {
        add("invoices", `Invoice ${field} differs: source=${s[field]}, target=${t[field]}.`);
      }
    }
    if (Number(t.headerTotalMismatchCount) !== 0) {
      add(
        "invoices",
        `Restored invoices have ${t.headerTotalMismatchCount} headers where total_paise != taxable_paise + tax_paise.`,
      );
    }
    if (Number(t.lineTotalMismatchCount) !== 0) {
      add(
        "invoices",
        `Restored invoices have ${t.lineTotalMismatchCount} documents whose line totals differ from the header total.`,
      );
    }
    if (Number(t.invoiceCount) === 0) {
      add("invoices", "Restored database contains no invoices; content parity cannot be demonstrated.");
    }
  } else {
    add("invoices", "Invoice tables are unavailable for content verification.");
  }

  const contentPairs = [
    ["journal", source.content.journals, target.content.journals, "journalsSampled", "journalsDigest"],
    ["invoice", source.content.invoices, target.content.invoices, "invoicesSampled", "invoicesDigest"],
  ];
  for (const [label, s, t, countField, digestField] of contentPairs) {
    if (!s.available || !t.available) {
      add("content", `${label} content sample is unavailable on one side.`);
      continue;
    }
    if (s[countField] !== t[countField] || s[digestField] !== t[digestField]) {
      add(
        "content",
        `Representative ${label} headers differ (${s[countField]} vs ${t[countField]} sampled).`,
      );
    }
    if (s.linesSampled !== t.linesSampled || s.linesDigest !== t.linesDigest) {
      add(
        "content",
        `Representative ${label} lines differ (${s.linesSampled} vs ${t.linesSampled} sampled).`,
      );
    }
  }

  return { discrepancies, matched: discrepancies.length === 0 };
}

/**
 * Connect to source and restored target and compare recovery evidence.
 */
export async function compareDatabaseIntegrity({
  sourceUrl,
  targetUrl,
  schema = "finos",
  sampleSize = 100,
  expectedMigrations,
  clientFactory = (config) => new pg.Client(config),
}) {
  const sourceClient = clientFactory({ connectionString: sourceUrl });
  const targetClient = clientFactory({ connectionString: targetUrl });

  await sourceClient.connect();
  await targetClient.connect();

  try {
    await Promise.all([
      sourceClient.query("SET TIME ZONE 'UTC'"),
      targetClient.query("SET TIME ZONE 'UTC'"),
    ]);
    const [sourceEvidence, targetEvidence, migrations] = await Promise.all([
      inspectDatabase(sourceClient, { schema, sampleSize }),
      inspectDatabase(targetClient, { schema, sampleSize }),
      expectedMigrations === undefined
        ? loadMigrationChecksums()
        : Promise.resolve(expectedMigrations),
    ]);
    const { discrepancies, matched } = compareRecoveryEvidence(
      sourceEvidence,
      targetEvidence,
      migrations,
    );
    return {
      tableCount: targetEvidence.tables.length,
      totalRows: Object.values(targetEvidence.rowCounts).reduce((sum, count) => sum + count, 0),
      tables: targetEvidence.tables,
      sourceCounts: sourceEvidence.rowCounts,
      targetCounts: targetEvidence.rowCounts,
      discrepancies,
      rlsCount: targetEvidence.rlsCount,
      sourceRlsCount: sourceEvidence.rlsCount,
      constraintCount: targetEvidence.constraintCount,
      sourceConstraintCount: sourceEvidence.constraintCount,
      migrations: {
        checked: migrations.length,
        source: sourceEvidence.migrations.rows.length,
        target: targetEvidence.migrations.rows.length,
      },
      ledger: targetEvidence.ledger,
      invoices: targetEvidence.invoices,
      content: targetEvidence.content,
      expectedMigrations: migrations,
      sourceEvidence,
      targetEvidence,
      matched,
    };
  } finally {
    await sourceClient.end().catch(() => {});
    await targetClient.end().catch(() => {});
  }
}
