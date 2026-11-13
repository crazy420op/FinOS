import pg from "pg";

const { Pool } = pg;

/**
 * Connection pool for the finos_app runtime role. The runtime role must not own
 * protected tables nor BYPASSRLS. Row-level security is enforced by setting the
 * tenant context transaction-locally via `setBusiness`.
 */
export interface DbConfig {
  connectionString: string;
}

export class Db {
  readonly pool: pg.Pool;

  constructor(config: DbConfig) {
    this.pool = new Pool({ connectionString: config.connectionString, max: 10,
      connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000,
      statement_timeout: 30000, idle_in_transaction_session_timeout: 30000 });
    // Idle connection failures otherwise become unhandled EventEmitter errors.
    this.pool.on("error", () => console.error(JSON.stringify({ event: "database_pool_error", pool: "workspace" })));
  }

  /** Run `fn` inside a transaction with the tenant context set for RLS. */
  async withBusiness<T>(businessId: string, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [businessId]);
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Run `fn` inside one read-only REPEATABLE READ transaction with the tenant
   * context set for RLS. Every query in `fn` sees the same committed database
   * snapshot, so a concurrent writer cannot make the returned working set mix
   * an old version with newer rows.
   */
  async withReadSnapshot<T>(businessId: string, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [businessId]);
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async end(): Promise<void> {
    await this.pool.end();
  }
}
