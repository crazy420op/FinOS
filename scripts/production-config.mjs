import { assertDatabaseTransport } from "@finos/database/transportPolicy";

export function productionConfig(env) {
  let origin;
  try { origin = new URL(env.FINOS_PUBLIC_ORIGIN); } catch { throw new Error("FINOS_PUBLIC_ORIGIN must be the public HTTPS origin."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  if ((origin.protocol !== "https:" && !(local && origin.protocol === "http:")) || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("FINOS_PUBLIC_ORIGIN must be an HTTPS origin without credentials or a path (HTTP allowed on loopback only).");
  }
  const parsed = {};
  for (const name of ["FINOS_DATABASE_URL", "FINOS_AUTH_DATABASE_URL"]) {
    let url;
    try { url = new URL(env[name]); } catch { throw new Error(`${name} must be an explicit PostgreSQL URL.`); }
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.username || !url.password || url.pathname.length < 2) {
      throw new Error(`${name} must specify PostgreSQL host, database and credentials.`);
    }
    if (["finos", "postgres"].includes(decodeURIComponent(url.username)) || ["finos", "password", "change-this-password", "REPLACE"].includes(decodeURIComponent(url.password))) {
      throw new Error(`${name} uses development credentials or an administrator role.`);
    }
    // Enforce the documented transport policy before any connection is opened.
    assertDatabaseTransport(url, env);
    parsed[name] = url;
  }
  const app = parsed.FINOS_DATABASE_URL;
  const auth = parsed.FINOS_AUTH_DATABASE_URL;
  if (app.hostname !== auth.hostname || (app.port || "5432") !== (auth.port || "5432") || app.pathname !== auth.pathname || app.username === auth.username) {
    throw new Error("Workspace and identity connections must use separate roles in the same database.");
  }
  if (env.FINOS_ADMIN_DATABASE_URL || env.FINOS_OWNER_PASSWORD) {
    throw new Error("Remove administrative credentials from the production web environment.");
  }
  return { workspace: app.toString(), identity: auth.toString() };
}
