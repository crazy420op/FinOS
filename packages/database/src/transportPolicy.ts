/**
 * Production database transport policy.
 *
 * The pilot deployment requires certificate-verified TLS across untrusted
 * networks. Startup paths must enforce that policy instead of relying on an
 * operator to remember a connection-string option. A single narrow exception
 * exists for the disposable release network: it needs an explicit opt-in, a
 * disposable test database name and the generated disposable container host.
 * The exception can never authorize a production-looking host or database.
 */

export const DISPOSABLE_RELEASE_TRANSPORT_EXCEPTION = "finos-disposable-release";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const DISPOSABLE_DATABASE = /^finos_test(?:_[a-z0-9][a-z0-9_-]*)?$/;
const DISPOSABLE_CONTAINER = /^finos-test-postgres-[a-z0-9-]+$/;

/** Loopback transport is trusted local transport; it needs no TLS. */
export function isLoopbackDatabaseHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/**
 * Reject a remote database connection unless it uses certificate-verified TLS.
 * Error messages never include the connection string or its credentials.
 */
export function assertDatabaseTransport(
  url: URL,
  env: Record<string, string | undefined> = process.env,
): void {
  if (url.searchParams.has("host") || url.searchParams.has("hostaddr") || url.searchParams.has("port")) {
    throw new Error("Specify the database host and port in the URL authority.");
  }
  const modes = url.searchParams.getAll("sslmode");
  if (modes.length > 1) {
    throw new Error("Database transport must specify a single sslmode.");
  }
  if (isLoopbackDatabaseHost(url.hostname) || modes[0] === "verify-full") return;

  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const authorized = env.FINOS_DB_TRANSPORT_EXCEPTION === DISPOSABLE_RELEASE_TRANSPORT_EXCEPTION
    && DISPOSABLE_CONTAINER.test(url.hostname)
    && DISPOSABLE_DATABASE.test(database);
  if (authorized) return;

  throw new Error("Remote production databases require certificate-verified TLS (sslmode=verify-full).");
}
