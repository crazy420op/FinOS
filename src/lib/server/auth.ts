import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { authPool } from "./authDb";

export type Role = "OWNER" | "ACCOUNTANT" | "STAFF" | "SUPPORT";
export type Permission =
  | "dashboard.view" | "sales.view" | "sales.draft" | "sales.post" | "sales.credit"
  | "purchases.view" | "purchases.post" | "purchases.pay" | "purchases.return"
  | "collect.view" | "collect.record" | "collect.allocate" | "collect.settle"
  | "bank.view" | "bank.reconcile" | "reports.view" | "gst.view" | "gst.prepare"
  | "imports.view" | "imports.commit" | "parties.manage" | "items.manage"
  | "journals.manage" | "periods.manage" | "settings.view" | "settings.manage" | "audit.view";

const allPermissions: Permission[] = [
  "dashboard.view", "sales.view", "sales.draft", "sales.post", "sales.credit",
  "purchases.view", "purchases.post", "purchases.pay", "purchases.return",
  "collect.view", "collect.record", "collect.allocate", "collect.settle",
  "bank.view", "bank.reconcile", "reports.view", "gst.view", "gst.prepare",
  "imports.view", "imports.commit", "parties.manage", "items.manage",
  "journals.manage", "periods.manage", "settings.view", "settings.manage", "audit.view",
];
const accountantDenied = new Set<Permission>(["settings.manage", "periods.manage"]);
const staffPermissions = new Set<Permission>([
  "dashboard.view", "sales.view", "sales.draft", "collect.view", "collect.record",
  "collect.allocate", "parties.manage", "settings.view",
]);
const supportPermissions = new Set<Permission>([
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

interface Failure { count: number; firstAt: number; blockedUntil?: number }
const globalAuth = globalThis as unknown as { finosLoginFailures?: Map<string, Failure> };
const loginFailures = globalAuth.finosLoginFailures ??= new Map();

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

function hashPassword(password: string, salt = randomBytes(16).toString("hex")): string {
  return `scrypt$${salt}$${scryptSync(password, salt, 32).toString("hex")}`;
}

export function passwordHash(password: string): string { return hashPassword(password); }

function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, expected] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !expected) return false;
  const actual = scryptSync(password, salt, 32);
  const expectedBytes = Buffer.from(expected, "hex");
  return expectedBytes.length === actual.length && timingSafeEqual(actual, expectedBytes);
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
    if (name === key) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}
export function sessionTokenFromRequest(request: Request): string | undefined { return parseCookie(request.headers.get("cookie"), SESSION_COOKIE); }
export function csrfTokenFromRequest(request: Request): string | undefined { return request.headers.get(CSRF_HEADER) ?? undefined; }
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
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

export async function login(email: string, password: string, requestedBusinessId?: string, meta: { ip?: string; userAgent?: string } = {}) {
  const normalized = email.trim().toLowerCase();
  const failureKey = `${meta.ip ?? "unknown"}:${normalized}`;
  const now = Date.now();
  const failure = loginFailures.get(failureKey);
  if (failure?.blockedUntil && failure.blockedUntil > now) throw new AuthError(429, "RATE_LIMITED", "Too many sign-in attempts. Try again later.", Math.ceil((failure.blockedUntil - now) / 1000));
  const client = authPool();
  const userResult = await client.query(`SELECT id, email, display_name, password_hash, active FROM finos.users WHERE lower(email) = $1`, [normalized]);
  const user = userResult.rows[0];
  if (!user || !user.active || !user.password_hash || !verifyPassword(password, user.password_hash)) {
    recordFailure(failureKey, now);
    throw new AuthError(401, "UNAUTHENTICATED", "Email or password is incorrect.");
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
  const row = (await authPool().query(`SELECT id, business_id, key_hash, permissions FROM finos.api_keys WHERE active`, [])).rows.find((r) => {
    const a = Buffer.from(r.key_hash, "hex"); const b = Buffer.from(apiKeyHash(raw), "hex");
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (!row) throw new AuthError(401, "UNAUTHENTICATED", "Invalid API key.");
  if (permission && !(row.permissions as string[] | null)?.includes(permission)) throw new AuthError(403, "FORBIDDEN", `API key lacks ${permission} permission.`);
  await authPool().query(`UPDATE finos.api_keys SET last_used_at = now() WHERE id = $1`, [row.id]);
  return { businessId: row.business_id, keyId: row.id };
}

export function sessionCookie(token: string): string { return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`; }
export function csrfCookie(token: string): string { return `${CSRF_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`; }
export function clearSessionCookie(): string { return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`; }
export function clearCsrfCookie(): string { return `${CSRF_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`; }
