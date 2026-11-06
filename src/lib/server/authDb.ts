import { Pool } from "pg";

const globalForAuth = globalThis as unknown as { finosAuthPool?: Pool };

export function authPool(): Pool {
  const connectionString = process.env.FINOS_AUTH_DATABASE_URL ?? process.env.FINOS_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set FINOS_AUTH_DATABASE_URL for identity and application metadata queries.");
  globalForAuth.finosAuthPool ??= new Pool({ connectionString, max: 5 });
  return globalForAuth.finosAuthPool;
}
