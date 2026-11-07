import { Pool } from "pg";

const globalForAuth = globalThis as unknown as { finosAuthPool?: Pool; finosAuthRoleCheck?: Promise<void> };

/**
 * Production boot guard, run lazily on the first auth-pool use (no separate
 * bootstrap process). In production the auth connection string must be pinned
 * via FINOS_AUTH_DATABASE_URL — fail closed rather than silently falling back
 * to the shared application DATABASE_URL for identity queries.
 */
function assertProductionAuthConfig(): void {
  if (process.env.NODE_ENV !== "production") return;
  if (!process.env.FINOS_AUTH_DATABASE_URL) {
    throw new Error("FINOS_AUTH_DATABASE_URL must be set in production; refusing to serve auth from the shared DATABASE_URL fallback.");
  }
}

/**
 * Warn loudly (never fatal) when the runtime database role holds rolsuper or
 * rolbypassrls: such a role bypasses row-level security, so a bug in the
 * app-side filtering assumptions would be invisible to Postgres.
 */
async function checkRuntimeDatabaseRole(pool: Pool): Promise<void> {
  try {
    const row = await pool.query<{ privileged: boolean }>("SELECT rolsuper OR rolbypassrls AS privileged FROM pg_roles WHERE rolname = current_user");
    if (row.rows[0]?.privileged) {
      console.warn("[finos:auth] WARNING: the database role for FINOS_AUTH_DATABASE_URL has rolsuper or rolbypassrls; row-level security can be bypassed. Use a constrained runtime role.");
    }
  } catch (error) {
    console.warn("[finos:auth] WARNING: could not check the runtime database role for rolsuper/rolbypassrls:", error instanceof Error ? error.message : error);
  }
}

export function authPool(): Pool {
  const connectionString = process.env.FINOS_AUTH_DATABASE_URL ?? process.env.FINOS_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set FINOS_AUTH_DATABASE_URL for identity and application metadata queries.");
  assertProductionAuthConfig();
  globalForAuth.finosAuthPool ??= new Pool({ connectionString, max: 5 });
  // One-shot role check per process, kicked off with the pool (fire-and-forget;
  // the warning never blocks or fails a request).
  globalForAuth.finosAuthRoleCheck ??= checkRuntimeDatabaseRole(globalForAuth.finosAuthPool);
  return globalForAuth.finosAuthPool;
}
