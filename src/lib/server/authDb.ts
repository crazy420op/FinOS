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
 * Development warning. Production startup and readiness verify both roles.
 * Identity intentionally has BYPASSRLS, but must not be a superuser.
 */
async function checkRuntimeDatabaseRole(pool: Pool): Promise<void> {
  try {
    const row = await pool.query<{ privileged: boolean }>("SELECT rolsuper AS privileged FROM pg_roles WHERE rolname = current_user");
    if (row.rows[0]?.privileged) {
      console.warn("[finos:auth] Identity connection uses a superuser. Use finos_identity in production.");
    }
  } catch {
    console.warn("[finos:auth] Could not check the identity database role.");
  }
}

export function authPool(): Pool {
  const connectionString = process.env.FINOS_AUTH_DATABASE_URL ?? process.env.FINOS_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set FINOS_AUTH_DATABASE_URL for identity and application metadata queries.");
  assertProductionAuthConfig();
  if (!globalForAuth.finosAuthPool) {
    globalForAuth.finosAuthPool = new Pool({ connectionString, max: 5,
      connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000,
      statement_timeout: 30000, idle_in_transaction_session_timeout: 30000 });
    globalForAuth.finosAuthPool.on("error", () => console.error(JSON.stringify({ event: "database_pool_error", pool: "identity" })));
  }
  // One-shot role check per process, kicked off with the pool (fire-and-forget;
  // the warning never blocks or fails a request).
  globalForAuth.finosAuthRoleCheck ??= checkRuntimeDatabaseRole(globalForAuth.finosAuthPool);
  return globalForAuth.finosAuthPool;
}
