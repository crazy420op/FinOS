import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { authPool } from "./authDb";

export type Role = "OWNER" | "ACCOUNTANT" | "STAFF" | "SUPPORT";
export type Permission =
  | "inventory.view" | "inventory.manage"
  | "dashboard.view" | "sales.view" | "sales.draft" | "sales.post" | "sales.credit"
  | "purchases.view" | "purchases.post" | "purchases.pay" | "purchases.return"
  | "collect.view" | "collect.record" | "collect.allocate" | "collect.settle"
  | "bank.view" | "bank.reconcile" | "reports.view" | "gst.view" | "gst.prepare"
  | "imports.view" | "imports.commit" | "parties.manage" | "items.manage"
  | "jobs.process" | "journals.manage" | "periods.manage" | "settings.view" | "settings.manage" | "audit.view";

const allPermissions: Permission[] = [
  "inventory.view", "inventory.manage",
  "dashboard.view", "sales.view", "sales.draft", "sales.post", "sales.credit",
  "purchases.view", "purchases.post", "purchases.pay", "purchases.return",
  "collect.view", "collect.record", "collect.allocate", "collect.settle",
  "bank.view", "bank.reconcile", "reports.view", "gst.view", "gst.prepare",
  "imports.view", "imports.commit", "parties.manage", "items.manage",
  "jobs.process", "journals.manage", "periods.manage", "settings.view", "settings.manage", "audit.view",
];
const accountantDenied = new Set<Permission>(["settings.manage", "periods.manage"]);
const staffPermissions = new Set<Permission>([
  "dashboard.view", "sales.view", "sales.draft", "collect.view", "collect.record",
  "collect.allocate", "parties.manage", "settings.view",
]);
const supportPermissions = new Set<Permission>([
  "inventory.view",
  "dashboard.view", "sales.view", "purchases.view", "collect.view", "bank.view",
  "reports.view", "gst.view", "imports.view", "settings.view", "audit.view",
]);

export const SESSION_COOKIE = "finos_session";
export const CSRF_COOKIE = "finos_csrf";
export const CSRF_HEADER = "x-csrf-token";
export const BUSINESS_HEADER = "x-business-id";
export const SESSION_TTL_SECONDS = 8 * 60 * 60;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const LOGIN_MAX_CONCURRENT = 2;
const LOGIN_MAX_TRACKED_FAILURES = 5000;

interface Failure { count: number; firstAt: number; blockedUntil?: number }
// In-memory (single-instance prototype) failure lockout keyed by normalized
// email — IP-independent, so distributed or header-spoofed guessing still
// locks the account after LOGIN_MAX_FAILURES within LOGIN_WINDOW_MS.
const globalAuth = globalThis as unknown as { finosLoginFailures?: Map<string, Failure>; finosActiveLogins?: number };
const loginFailures = globalAuth.finosLoginFailures ??= new Map();
globalAuth.finosActiveLogins ??= 0;

export interface BusinessView {
  id: string; name: string; legalName: string; gstin?: string; stateCode?: string;
  address?: string; city?: string; state?: string; placeOfSupply?: string; upiId?: string; invoicePrefix?: string; financialYearStartMonth?: number;
}
export interface SessionView {
  user: { id: string; name: string; email: string };
  business: BusinessView;
  role: Role;
  permissions: Permission[];
  memberships: Array<{ businessId: string; businessName: string; role: Role }>;
  csrfToken: string;
  expiresAt: string;
}
export interface RequestAuth { sessionId: string; userId: string; businessId: string; role: Role; view: SessionView }

export class AuthError extends Error {
  constructor(readonly status: number, readonly code: "UNAUTHENTICATED" | "FORBIDDEN" | "RATE_LIMITED" | "BAD_REQUEST", message: string, readonly retryAfterSeconds?: number) {
    super(message);
    this.name = "AuthError";
  }
}

// scrypt parameters for stored passwords. N=2^16 with r=8, p=1 sits above
// OWASP's interactive minimum (N=2^14, which is also Node's default). The
// parameters are written into the hash (`scrypt$N$r$p$salt$hash`) so a future
// cost raise needs no out-of-band migration.
const SCRYPT_N = 2 ** 16;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 32;
// 128 * N * r ≈ 64 MiB of working memory — above Node's 32 MiB default maxmem.
const SCRYPT_MAXMEM = 80 * 1024 * 1024;
// Hashes written before the self-describing format used Node's default cost.
const LEGACY_SCRYPT_N = 2 ** 14;
// Fixed salt for the dummy derivation burned when no user row matches, so the
// response time for an unknown email matches a real verification and sign-in
// timing cannot enumerate valid emails.
const TIMING_EQUALIZER_SALT = "finos-login-timing-equalizer";

function scryptDerive(password: string, salt: string, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, SCRYPT_KEY_LENGTH, { N: n, r, p, maxmem: SCRYPT_MAXMEM }, (error, derivedKey) => {
      if (error) reject(error); else resolve(derivedKey);
    });
  });
}

async function hashPassword(password: string, salt = randomBytes(16).toString("hex")): Promise<string> {
  const derived = await scryptDerive(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString("hex")}`;
}

export async function passwordHash(password: string): Promise<string> { return hashPassword(password); }

async function verifyWithParameters(password: string, salt: string, expected: string, n: number, r: number, p: number, upgrade: boolean): Promise<{ valid: boolean; upgradedHash?: string }> {
  let actual: Buffer;
  try { actual = await scryptDerive(password, salt, n, r, p); } catch { return { valid: false }; }
  const expectedBytes = Buffer.from(expected, "hex");
  if (expectedBytes.length !== actual.length || !timingSafeEqual(actual, expectedBytes)) return { valid: false };
  if (!upgrade) return { valid: true };
  return { valid: true, upgradedHash: await hashPassword(password) };
}

/**
 * Verify a password against a stored hash in either format:
 * `scrypt$N$r$p$salt$hash` (current, self-describing cost) or `scrypt$salt$hash`
 * (legacy, Node default cost). For a legacy row that verifies, the returned
 * `upgradedHash` re-hashes the password in the current format so callers can
 * transparently rewrite it after a successful sign-in.
 */
export async function verifyStoredPassword(password: string, stored: string): Promise<{ valid: boolean; upgradedHash?: string }> {
  const parts = stored.split("$");
  if (parts[0] !== "scrypt") return { valid: false };
  if (parts.length === 3) {
    const [scheme, salt, expected] = parts;
    if (scheme !== "scrypt" || !salt || !expected) return { valid: false };
    return verifyWithParameters(password, salt, expected, LEGACY_SCRYPT_N, SCRYPT_R, SCRYPT_P, true);
  }
  if (parts.length === 6) {
    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = parts[4];
    const expected = parts[5];
    if (!salt || !expected || !Number.isSafeInteger(n) || n <= 0 || !Number.isSafeInteger(r) || r <= 0 || !Number.isSafeInteger(p) || p <= 0) return { valid: false };
    return verifyWithParameters(password, salt, expected, n, r, p, false);
  }
  return { valid: false };
}

/**
 * Burn one scrypt derivation at the current cost and discard the result. Used
 * when no user row matches so unknown-email responses take roughly the same
 * time as a real verification.
 */
async function timingEqualizer(password: string): Promise<void> {
  // The result is deliberately discarded; a derivation failure (only possible
  // under resource exhaustion) still falls through to the generic 401 below.
  await scryptDerive(password, TIMING_EQUALIZER_SALT, SCRYPT_N, SCRYPT_R, SCRYPT_P).catch(() => undefined);
}

function tokenHash(token: string): string { return createHash("sha256").update(token).digest("hex"); }
function apiKeyHash(key: string): string { return createHash("sha256").update(key).digest("hex"); }
function permissionsFor(role: Role): Permission[] {
  if (role === "OWNER") return [...allPermissions];
  if (role === "SUPPORT") return allPermissions.filter((permission) => supportPermissions.has(permission));
  if (role === "ACCOUNTANT") return allPermissions.filter((p) => !accountantDenied.has(p));
  return allPermissions.filter((p) => staffPermissions.has(p));
}
export function roleHasPermission(role: Role, permission: Permission): boolean { return permissionsFor(role).includes(permission); }

function parseCookie(header: string | null, key: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === key) {
      try { return decodeURIComponent(rest.join("=")); } catch { return undefined; }
    }
  }
  return undefined;
}
export function cookieFromRequest(request: Request, key: string): string | undefined { return parseCookie(request.headers.get("cookie"), key); }
export function sessionTokenFromRequest(request: Request): string | undefined { return cookieFromRequest(request, SESSION_COOKIE); }
export function csrfTokenFromRequest(request: Request): string | undefined { return request.headers.get(CSRF_HEADER) ?? undefined; }
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  // Use deployment configuration behind TLS termination, never untrusted forwarded headers.
  try { return new URL(origin).origin === new URL(process.env.FINOS_PUBLIC_ORIGIN || request.url).origin; } catch { return false; }
}

function pruneFailures(now: number): void {
  if (loginFailures.size < 500) return;
  for (const [key, failure] of loginFailures) {
    const windowExpired = now - failure.firstAt > LOGIN_WINDOW_MS;
    const notBlocked = !failure.blockedUntil || failure.blockedUntil <= now;
    if (windowExpired && notBlocked) loginFailures.delete(key);
  }
}

function recordFailure(email: string, now: number): void {
  pruneFailures(now);
  const old = loginFailures.get(email);
  if (!old || now - old.firstAt > LOGIN_WINDOW_MS) { loginFailures.set(email, { count: 1, firstAt: now }); return; }
  const count = old.count + 1;
  loginFailures.set(email, { count, firstAt: old.firstAt, blockedUntil: count >= LOGIN_MAX_FAILURES ? now + LOGIN_WINDOW_MS : undefined });
}

/** Per-process backpressure: no waiting queue or attacker-controlled IP trust. */
export async function login(email: string, password: string, requestedBusinessId?: string, meta: { ip?: string; userAgent?: string } = {}) {
  const key = email.trim().toLowerCase();
  const now = Date.now();
  pruneFailures(now);
  if (globalAuth.finosActiveLogins! >= LOGIN_MAX_CONCURRENT) {
    throw new AuthError(429, "RATE_LIMITED", "Sign-in is busy. Try again shortly.", 2);
  }
  if (!loginFailures.has(key)) {
    // Do not evict active lockouts to admit a rotating-email attack.
    if (loginFailures.size >= LOGIN_MAX_TRACKED_FAILURES) {
      throw new AuthError(429, "RATE_LIMITED", "Sign-in is busy. Try again later.", 60);
    }
    loginFailures.set(key, { count: 0, firstAt: now });
  }
  globalAuth.finosActiveLogins!++;
  try {
    return await performLogin(email, password, requestedBusinessId, meta);
  } finally {
    globalAuth.finosActiveLogins!--;
    // Database failures and membership denials are not failed password attempts.
    if (loginFailures.get(key)?.count === 0) loginFailures.delete(key);
  }
}

async function performLogin(email: string, password: string, requestedBusinessId?: string, meta: { ip?: string; userAgent?: string } = {}) {
  const normalized = email.trim().toLowerCase();
  // Lockout is keyed by the normalized email alone, never by the client IP:
  // an IP-derived key would let a spoofed x-forwarded-for header rotate the
  // key between attempts and defeat the limit with distributed guessing.
  // meta.ip is kept for the session audit row only.
  const failureKey = normalized;
  const now = Date.now();
  const failure = loginFailures.get(failureKey);
  if (failure?.blockedUntil && failure.blockedUntil > now) throw new AuthError(429, "RATE_LIMITED", "Too many sign-in attempts. Try again later.", Math.ceil((failure.blockedUntil - now) / 1000));
  const client = authPool();
  const userResult = await client.query(`SELECT id, email, display_name, password_hash, active FROM finos.users WHERE lower(email) = $1`, [normalized]);
  const user = userResult.rows[0];
  if (!user || !user.active || !user.password_hash) {
    await timingEqualizer(password);
    recordFailure(failureKey, now);
    throw new AuthError(401, "UNAUTHENTICATED", "Email or password is incorrect.");
  }
  const verified = await verifyStoredPassword(password, user.password_hash);
  if (!verified.valid) {
    recordFailure(failureKey, now);
    throw new AuthError(401, "UNAUTHENTICATED", "Email or password is incorrect.");
  }
  if (verified.upgradedHash) {
    // Transparent credential upgrade: a legacy-cost hash that verified is
    // rewritten in the current self-describing format. Opportunistic by
    // design — the restricted runtime role (finos_identity) has no UPDATE on
    // finos.users, and sign-in must not fail on an optional hardening write;
    // the row simply stays legacy until a role that can write it re-hashes.
    try {
      await client.query(`UPDATE finos.users SET password_hash = $2 WHERE id = $1`, [user.id, verified.upgradedHash]);
    } catch (error) {
      console.warn(`[finos:auth] Could not upgrade legacy password hash (role may lack UPDATE on finos.users): ${error instanceof Error ? error.message : error}`);
    }
  }
  const memberships = await client.query(
    `SELECT m.business_id, m.role, b.name AS business_name
       FROM finos.memberships m JOIN finos.businesses b ON b.id = m.business_id
      WHERE m.user_id = $1 AND m.status = 'ACTIVE'
      ORDER BY b.name`, [user.id],
  );
  const membership = memberships.rows.find((r) => !requestedBusinessId || r.business_id === requestedBusinessId);
  if (!membership) throw new AuthError(403, "FORBIDDEN", requestedBusinessId ? "You do not have access to that business." : "This account has no active business membership.");
  const token = randomBytes(32).toString("base64url");
  const csrf = randomBytes(24).toString("base64url");
  const expires = new Date(now + SESSION_TTL_SECONDS * 1000);
  await client.query(
    `INSERT INTO finos.sessions (user_id, business_id, token_hash, csrf_token, expires_at, ip, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`, [user.id, membership.business_id, tokenHash(token), csrf, expires, meta.ip ?? null, meta.userAgent ?? null],
  );
  loginFailures.delete(failureKey);
  return { token, csrfToken: csrf, expiresAt: expires, userId: user.id as string, businessId: membership.business_id as string };
}

export async function revokeSession(token: string | undefined): Promise<void> {
  if (token) await authPool().query(`UPDATE finos.sessions SET revoked_at = now() WHERE token_hash = $1`, [tokenHash(token)]);
}

function businessViewFromRow(business: any): BusinessView {
  return { id: business.id, name: business.name ?? business.legal_name, legalName: business.legal_name, gstin: business.gstin ?? undefined, stateCode: business.state_code ?? undefined, address: business.address ?? undefined, city: business.city ?? undefined, state: business.state ?? undefined, placeOfSupply: business.place_of_supply ?? undefined, upiId: business.upi_id ?? undefined, invoicePrefix: business.invoice_prefix ?? undefined, financialYearStartMonth: business.financial_year_start_month ?? 4 };
}

async function viewFor(userId: string, businessId: string, csrfToken: string, expiresAt: Date): Promise<SessionView> {
  const client = authPool();
  const user = (await client.query(`SELECT id, email, display_name FROM finos.users WHERE id = $1 AND active`, [userId])).rows[0];
  const memberships = (await client.query(
    `SELECT m.business_id, m.role, b.name AS business_name FROM finos.memberships m JOIN finos.businesses b ON b.id = m.business_id WHERE m.user_id = $1 AND m.status = 'ACTIVE' ORDER BY b.name`, [userId],
  )).rows;
  const business = (await client.query(`SELECT id, name, legal_name, gstin, state_code, address, city, state, place_of_supply, upi_id, invoice_prefix, financial_year_start_month FROM finos.businesses WHERE id = $1`, [businessId])).rows[0];
  const membership = memberships.find((r) => r.business_id === businessId);
  if (!user || !business || !membership) throw new AuthError(401, "UNAUTHENTICATED", "Session is invalid or expired.");
  return {
    user: { id: user.id, name: user.display_name ?? user.email, email: user.email },
    business: businessViewFromRow(business),
    role: membership.role as Role,
    permissions: permissionsFor(membership.role as Role),
    memberships: memberships.map((r) => ({ businessId: r.business_id, businessName: r.business_name, role: r.role as Role })),
    csrfToken,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function authenticateRequest(request: Request, permission?: Permission, options: { mutation?: boolean } = {}): Promise<RequestAuth> {
  const token = sessionTokenFromRequest(request);
  if (!token) throw new AuthError(401, "UNAUTHENTICATED", "Sign in to continue.");
  const row = (await authPool().query(
    `SELECT s.id, s.user_id, s.business_id, s.csrf_token, s.expires_at
       FROM finos.sessions s JOIN finos.users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.active`, [tokenHash(token)],
  )).rows[0];
  if (!row) throw new AuthError(401, "UNAUTHENTICATED", "Session is invalid or expired.");
  const mutation = options.mutation ?? !["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase());
  if (mutation && (!sameOrigin(request) || csrfTokenFromRequest(request) !== row.csrf_token)) throw new AuthError(403, "FORBIDDEN", "CSRF validation failed. Refresh the page and try again.");
  const requestedBusiness = request.headers.get(BUSINESS_HEADER)?.trim();
  let businessId = row.business_id as string;
  if (requestedBusiness && requestedBusiness !== businessId) {
    const allowed = await authPool().query(`SELECT 1 FROM finos.memberships WHERE user_id = $1 AND business_id = $2 AND status = 'ACTIVE'`, [row.user_id, requestedBusiness]);
    if (!allowed.rowCount) throw new AuthError(403, "FORBIDDEN", "You do not have access to that business.");
    businessId = requestedBusiness;
  }
  await authPool().query(`UPDATE finos.sessions SET last_seen_at = now() WHERE id = $1`, [row.id]);
  const view = await viewFor(row.user_id, businessId, row.csrf_token, new Date(row.expires_at));
  if (permission && !view.permissions.includes(permission)) throw new AuthError(403, "FORBIDDEN", `Your ${view.role.toLowerCase()} role cannot perform this action.`);
  return { sessionId: row.id, userId: row.user_id, businessId, role: view.role, view };
}

export async function loadBusinessView(businessId: string): Promise<BusinessView> {
  const row = (await authPool().query(`SELECT id, name, legal_name, gstin, state_code, address, city, state, place_of_supply, upi_id, invoice_prefix, financial_year_start_month FROM finos.businesses WHERE id = $1`, [businessId])).rows[0];
  if (!row) throw new AuthError(401, "UNAUTHENTICATED", "Business not found.");
  return businessViewFromRow(row);
}

export async function authenticateApiKey(request: Request, permission?: Permission): Promise<{ businessId: string; keyId: string }> {
  const raw = request.headers.get("x-api-key") ?? request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!raw) throw new AuthError(401, "UNAUTHENTICATED", "Missing API key.");
  const digest = apiKeyHash(raw);
  const row = (await authPool().query(
    `SELECT id, business_id, key_hash, permissions FROM finos.api_keys WHERE key_hash = $1 AND active`,
    [digest],
  )).rows[0];
  if (!row) throw new AuthError(401, "UNAUTHENTICATED", "Invalid API key.");
  const a = Buffer.from(String(row.key_hash ?? ""), "hex");
  const b = Buffer.from(digest, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new AuthError(401, "UNAUTHENTICATED", "Invalid API key.");
  const requestedBusinessId = request.headers.get(BUSINESS_HEADER);
  if (requestedBusinessId && requestedBusinessId.toLowerCase() !== String(row.business_id).toLowerCase()) throw new AuthError(403, "FORBIDDEN", "API key cannot access the requested business.");
  if (permission && !(row.permissions as string[] | null)?.includes(permission)) throw new AuthError(403, "FORBIDDEN", `API key lacks ${permission} permission.`);
  await authPool().query(`UPDATE finos.api_keys SET last_used_at = now() WHERE id = $1`, [row.id]);
  return { businessId: row.business_id, keyId: row.id };
}

export function sessionCookie(token: string): string { return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`; }
export function csrfCookie(token: string): string { return `${CSRF_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`; }
export function clearSessionCookie(): string { return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`; }
export function clearCsrfCookie(): string { return `${CSRF_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`; }
