import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Db } from "../../src/pool.js";

const DISPOSABLE_DATABASE_NAME = /^finos_test(?:_[a-z0-9][a-z0-9_-]*)?$/;
const POSTGRES_IMAGE = process.env.FINOS_TEST_POSTGRES_IMAGE ?? "postgres:16-alpine";

export interface IsolatedPostgresTestDatabase {
  admin: Db;
  runtime: Db;
  adminConnectionString: string;
  runtimeConnectionString: string;
  runtimeRoleName: string;
  databaseName: string;
  containerName: string;
  cleanup: () => Promise<void>;
}

export interface PreparePostgresTestDatabaseOptions {
  migrate?: boolean;
  seed?: boolean;
}

/**
 * Reject every URL except an explicitly disposable FinOS test database.
 * Error messages intentionally omit the URL so rejected credentials cannot leak.
 */
export function assertDisposableTestDatabaseUrl(connectionString: string): URL {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("PostgreSQL connection string must be valid.");
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("PostgreSQL connection string must use the postgres or postgresql protocol.");
  }
  if (!url.hostname) {
    throw new Error("PostgreSQL connection string must include a host.");
  }

  const pathSegments = url.pathname.split("/").filter(Boolean);
  const databaseName = pathSegments.length === 1 ? decodeURIComponent(pathSegments[0]!) : "";
  if (!DISPOSABLE_DATABASE_NAME.test(databaseName)) {
    throw new Error(
      "PostgreSQL test connection must name a disposable test database such as finos_test or finos_test_<run>.",
    );
  }
  return url;
}

function docker(args: readonly string[], allowFailure = false): string | undefined {
  try {
    return execFileSync("docker", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 60_000,
    }).trim();
  } catch (error) {
    if (allowFailure) return undefined;
    throw new Error("Unable to run the disposable PostgreSQL Docker test cluster.");
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function connectWhenReady(connectionString: string): Promise<Db> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const candidate = new Db({ connectionString });
    try {
      await candidate.pool.query("SELECT 1");
      return candidate;
    } catch (error) {
      lastError = error;
      await candidate.end().catch(() => undefined);
      await delay(250);
    }
  }
  throw new Error(
    `Disposable PostgreSQL did not become ready${lastError instanceof Error ? ` (${lastError.name})` : ""}.`,
  );
}

function runRepositoryScript(scriptName: "migrate.mjs" | "seed.mjs", connectionString: string): void {
  const scriptUrl = new URL(`../../../../scripts/${scriptName}`, import.meta.url);
  try {
    execFileSync(process.execPath, [fileURLToPath(scriptUrl)], {
      env: {
        ...process.env,
        FINOS_DATABASE_URL: connectionString,
        DATABASE_URL: connectionString,
      },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 90_000,
    });
  } catch {
    throw new Error(`Repository ${scriptName} failed in the disposable PostgreSQL cluster.`);
  }
}

async function createRuntimeRole(
  admin: Db,
  connectionString: string,
): Promise<{ runtime: Db; runtimeConnectionString: string; runtimeRoleName: string }> {
  const runtimeRoleName = `finos_test_${randomUUID().replaceAll("-", "")}`;
  const password = randomBytes(24).toString("base64url");
  const create = await admin.pool.query<{ sql: string }>(
    `SELECT format(
       'CREATE ROLE %I LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L',
       $1::text,
       $2::text
     ) AS sql`,
    [runtimeRoleName, password],
  );
  await admin.pool.query(create.rows[0]!.sql);

  const grant = await admin.pool.query<{ sql: string }>(
    "SELECT format('GRANT finos_app TO %I', $1::text) AS sql",
    [runtimeRoleName],
  );
  await admin.pool.query(grant.rows[0]!.sql);

  const attributes = await admin.pool.query<{
    rolcanlogin: boolean;
    rolsuper: boolean;
    rolcreatedb: boolean;
    rolcreaterole: boolean;
    rolbypassrls: boolean;
    rolinherit: boolean;
  }>(
    `SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls, rolinherit
       FROM pg_roles
      WHERE rolname = $1`,
    [runtimeRoleName],
  );
  const role = attributes.rows[0];
  if (!role?.rolcanlogin || !role.rolinherit || role.rolsuper || role.rolcreatedb
    || role.rolcreaterole || role.rolbypassrls) {
    throw new Error("The disposable PostgreSQL runtime role failed its least-privilege checks.");
  }

  const membership = await admin.pool.query<{ member: boolean }>(
    "SELECT pg_has_role($1, 'finos_app', 'MEMBER') AS member",
    [runtimeRoleName],
  );
  if (!membership.rows[0]?.member) {
    throw new Error("The disposable PostgreSQL runtime role is not a member of finos_app.");
  }

  const runtimeUrl = new URL(connectionString);
  runtimeUrl.username = runtimeRoleName;
  runtimeUrl.password = password;
  const runtimeConnectionString = runtimeUrl.toString();
  const runtime = new Db({ connectionString: runtimeConnectionString });
  await runtime.pool.query("SELECT current_user");
  return { runtime, runtimeConnectionString, runtimeRoleName };
}

/**
 * Start a genuinely isolated, disposable PostgreSQL cluster for integration tests.
 *
 * Migration 002 resets the passwords of the cluster-global finos_app and
 * finos_migrator roles. It is therefore safe only inside this per-test Docker
 * cluster. The application connection always uses a newly created, uniquely
 * named runtime role; the shared finos_app role is never password-mutated by a
 * test and the configured development database is never contacted.
 */
export async function prepareIsolatedPostgresTestDatabase(
  options: PreparePostgresTestDatabaseOptions = {},
): Promise<IsolatedPostgresTestDatabase> {
  const runId = randomUUID().replaceAll("-", "");
  const containerName = `finos-test-postgres-${process.pid}-${runId.slice(0, 12)}`;
  const databaseName = `finos_test_${runId}`;
  const adminPassword = randomBytes(24).toString("base64url");

  docker([
    "run",
    "--detach",
    "--rm",
    "--name",
    containerName,
    "--publish",
    "127.0.0.1::5432",
    "--env",
    "POSTGRES_USER=postgres",
    "--env",
    `POSTGRES_PASSWORD=${adminPassword}`,
    "--env",
    `POSTGRES_DB=${databaseName}`,
    POSTGRES_IMAGE,
  ]);

  let admin: Db | undefined;
  let runtime: Db | undefined;
  let runtimeRoleName: string | undefined;
  let cleaned = false;

  const removeContainer = (): void => {
    docker(["rm", "--force", containerName], true);
  };

  try {
    const portOutput = docker(["port", containerName, "5432/tcp"]);
    const portMatch = portOutput?.match(/:(\d+)\s*$/);
    if (!portMatch) {
      throw new Error("Unable to determine the disposable PostgreSQL host port.");
    }

    const adminConnectionString = `postgresql://postgres:${adminPassword}@127.0.0.1:${portMatch[1]}/${databaseName}`;
    assertDisposableTestDatabaseUrl(adminConnectionString);
    admin = await connectWhenReady(adminConnectionString);

    if (options.migrate !== false) runRepositoryScript("migrate.mjs", adminConnectionString);
    if (options.seed) runRepositoryScript("seed.mjs", adminConnectionString);

    const created = await createRuntimeRole(admin, adminConnectionString);
    runtime = created.runtime;
    runtimeRoleName = created.runtimeRoleName;

    return {
      admin,
      runtime,
      adminConnectionString,
      runtimeConnectionString: created.runtimeConnectionString,
      runtimeRoleName,
      databaseName,
      containerName,
      cleanup: async () => {
        if (cleaned) return;
        cleaned = true;
        await runtime?.end().catch(() => undefined);
        if (admin && runtimeRoleName) {
          const drop = await admin.pool.query<{ sql: string }>(
            "SELECT format('DROP ROLE IF EXISTS %I', $1::text) AS sql",
            [runtimeRoleName],
          ).catch(() => undefined);
          if (drop?.rows[0]?.sql) {
            await admin.pool.query(drop.rows[0].sql).catch(() => undefined);
          }
        }
        await admin?.end().catch(() => undefined);
        removeContainer();
      },
    };
  } catch (error) {
    await runtime?.end().catch(() => undefined);
    if (admin && runtimeRoleName) {
      const drop = await admin.pool.query<{ sql: string }>(
        "SELECT format('DROP ROLE IF EXISTS %I', $1::text) AS sql",
        [runtimeRoleName],
      ).catch(() => undefined);
      if (drop?.rows[0]?.sql) {
        await admin.pool.query(drop.rows[0].sql).catch(() => undefined);
      }
    }
    await admin?.end().catch(() => undefined);
    removeContainer();
    throw error;
  }
}
