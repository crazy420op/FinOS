import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { NIL, v5 as uuidV5 } from "uuid";
import pg from "pg";

const scrypt = promisify(scryptCallback);
// Must mirror the current format in src/lib/server/auth.ts:
// `scrypt$N$r$p$salt$hash` with N=2^16, r=8, p=1 (OWASP above interactive
// minimum; cost is self-describing in the stored hash).
const SCRYPT_N = 2 ** 16;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 32;
// 128 * N * r ≈ 64 MiB — above Node's 32 MiB default maxmem.
const SCRYPT_MAXMEM = 80 * 1024 * 1024;

const url = process.env.FINOS_ADMIN_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url || url.startsWith("file:")) throw new Error("Set FINOS_ADMIN_DATABASE_URL or DATABASE_URL to a Postgres admin connection before seeding auth.");
const email = (process.env.FINOS_OWNER_EMAIL ?? "owner@finos.local").toLowerCase();
const password = process.env.FINOS_OWNER_PASSWORD;
if (!password || password.length < 12) throw new Error("Set FINOS_OWNER_PASSWORD to at least 12 characters before seeding the owner.");
const businessId = uuidV5("finos:anand-traders", NIL);
const userId = uuidV5(`finos:user:${email}`, NIL);
const salt = randomBytes(16).toString("hex");
const derived = await scrypt(password, salt, SCRYPT_KEY_LENGTH, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM });
const passwordHash = `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString("hex")}`;
const pool = new pg.Pool({ connectionString: url });
try {
  await pool.query(`INSERT INTO finos.users (id, email, display_name, password_hash, active) VALUES ($1,$2,$3,$4,true)
    ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name, password_hash = EXCLUDED.password_hash, active = true`, [userId, email, process.env.FINOS_OWNER_NAME ?? "FinOS Owner", passwordHash]);
  await pool.query(`INSERT INTO finos.memberships (business_id, user_id, role, status) VALUES ($1,$2,'OWNER','ACTIVE') ON CONFLICT (business_id,user_id) DO UPDATE SET role='OWNER', status='ACTIVE'`, [businessId, userId]);
  console.log(`Auth owner ready: ${email}`);
  console.log(`business_id: ${businessId}`);
} finally { await pool.end(); }
