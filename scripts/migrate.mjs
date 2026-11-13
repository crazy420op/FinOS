import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const url = process.env.FINOS_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url || url.startsWith("file:")) throw new Error("Set FINOS_DATABASE_URL or DATABASE_URL to Postgres.");
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("SELECT pg_advisory_lock(6280411)");
  await client.query("CREATE SCHEMA IF NOT EXISTS finos");
  await client.query("CREATE TABLE IF NOT EXISTS finos.schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
  const directory = new URL("../packages/database/migrations/", import.meta.url);
  const files = (await readdir(directory)).filter((name) => /^\d+_.*\.sql$/.test(name)).sort();
  for (const name of files) {
    const rawSql = await readFile(new URL(name, directory), "utf8");
    const sql = rawSql.replace(/\r\n/g, "\n");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const rawChecksum = createHash("sha256").update(rawSql).digest("hex");
    const prior = (await client.query("SELECT checksum FROM finos.schema_migrations WHERE name = $1", [name])).rows[0];
    if (prior) {
      if (prior.checksum !== checksum && prior.checksum !== rawChecksum) throw new Error(`Migration ${name} changed after application`);
      continue;
    }
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO finos.schema_migrations (name, checksum) VALUES ($1,$2)", [name, checksum]);
      await client.query("COMMIT");
      console.log(`Applied ${name}`);
    } catch (error) { await client.query("ROLLBACK"); throw error; }
  }
} finally {
  await client.query("SELECT pg_advisory_unlock(6280411)").catch(() => {});
  await client.end();
}
