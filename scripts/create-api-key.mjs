import { createHash, randomBytes } from "node:crypto";
import { NIL, v5 as uuidV5 } from "uuid";
import pg from "pg";

const url = process.env.FINOS_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url || url.startsWith("file:")) throw new Error("Set DATABASE_URL to Postgres before creating an API key.");
const businessId = process.argv[2] ?? uuidV5("finos:anand-traders", NIL);
const name = process.argv[3] ?? "local-integration";
const raw = `finos_${randomBytes(24).toString("base64url")}`;
const hash = createHash("sha256").update(raw).digest("hex");
const pool = new pg.Pool({ connectionString: url });
try {
  await pool.query(`INSERT INTO finos.api_keys (business_id, name, key_prefix, key_hash) VALUES ($1,$2,$3,$4)`, [businessId, name, raw.slice(0, 16), hash]);
  console.log(raw);
} finally { await pool.end(); }
