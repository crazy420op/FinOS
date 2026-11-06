import { randomBytes, scryptSync } from "node:crypto";
import { NIL, v5 as uuidV5 } from "uuid";
import pg from "pg";

const url = process.env.FINOS_ADMIN_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url || url.startsWith("file:")) throw new Error("Set FINOS_ADMIN_DATABASE_URL or DATABASE_URL to a Postgres admin connection before seeding auth.");
const email = (process.env.FINOS_OWNER_EMAIL ?? "owner@finos.local").toLowerCase();
const password = process.env.FINOS_OWNER_PASSWORD;
if (!password || password.length < 12) throw new Error("Set FINOS_OWNER_PASSWORD to at least 12 characters before seeding the owner.");
const businessId = uuidV5("finos:anand-traders", NIL);
const userId = uuidV5(`finos:user:${email}`, NIL);
const salt = randomBytes(16).toString("hex");
const passwordHash = `scrypt$${salt}$${scryptSync(password, salt, 32).toString("hex")}`;
const pool = new pg.Pool({ connectionString: url });
try {
  await pool.query(`INSERT INTO finos.users (id, email, display_name, password_hash, active) VALUES ($1,$2,$3,$4,true)
    ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name, password_hash = EXCLUDED.password_hash, active = true`, [userId, email, process.env.FINOS_OWNER_NAME ?? "FinOS Owner", passwordHash]);
  await pool.query(`INSERT INTO finos.memberships (business_id, user_id, role, status) VALUES ($1,$2,'OWNER','ACTIVE') ON CONFLICT (business_id,user_id) DO UPDATE SET role='OWNER', status='ACTIVE'`, [businessId, userId]);
  console.log(`Auth owner ready: ${email}`);
  console.log(`business_id: ${businessId}`);
} finally { await pool.end(); }
