import { createHash, randomBytes } from "node:crypto";
import { NIL, v5 as uuidV5 } from "uuid";
import pg from "pg";

const url = process.env.FINOS_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url || url.startsWith("file:")) throw new Error("Set DATABASE_URL to Postgres before creating an API key.");
const businessId = process.argv[2] ?? uuidV5("finos:anand-traders", NIL);
const name = process.argv[3] ?? "local-integration";
// Optional explicit scopes, e.g. jobs.process for a consumer-only service key.
const scopes = process.argv[4]?.split(",").map(value => value.trim());
if (scopes && (!scopes.length || scopes.length > 32 || scopes.some(value => !/^[a-z]+\.[a-z]+$/.test(value)))) throw new Error("Permissions must be comma-separated scope names");
const raw = `finos_${randomBytes(24).toString("base64url")}`;
const hash = createHash("sha256").update(raw).digest("hex");
const pool = new pg.Pool({ connectionString: url });
try {
  if (scopes) {
    await pool.query(`INSERT INTO finos.api_keys (business_id, name, key_prefix, key_hash, permissions) VALUES ($1,$2,$3,$4,$5::text[])`, [businessId, name, raw.slice(0, 16), hash, scopes]);
  } else {
    await pool.query(`INSERT INTO finos.api_keys (business_id, name, key_prefix, key_hash) VALUES ($1,$2,$3,$4)`, [businessId, name, raw.slice(0, 16), hash]);
  }
  console.log(raw);
} finally { await pool.end(); }
