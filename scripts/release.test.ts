import { afterAll, beforeAll, expect, it } from "vitest";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { administerPilot } from "./pilot-admin.mjs";
import { chromium, expect as browserExpect } from "@playwright/test";
import { prepareIsolatedPostgresTestDatabase } from "../packages/database/test/support/postgresRuntime";

const exec = promisify(execFile);
let isolated: Awaited<ReturnType<typeof prepareIsolatedPostgresTestDatabase>>;
let server: ChildProcess;
let base: string;
let output = "";
const releaseImage = process.env.FINOS_RELEASE_IMAGE;
const releaseNetwork = `finos-release-${randomUUID()}`;
const releaseContainer = `${releaseNetwork}-web`;
const password = randomBytes(24).toString("base64url");
const email = "release@finos.test";

beforeAll(async () => {
  isolated = await prepareIsolatedPostgresTestDatabase({ seed: true });
  const identityPassword = randomBytes(24).toString("base64url");
  const sql = await isolated.admin.pool.query("SELECT format('ALTER ROLE finos_identity PASSWORD %L', $1::text) AS sql", [identityPassword]);
  await isolated.admin.pool.query(sql.rows[0].sql);
  const identity = new URL(isolated.adminConnectionString);
  identity.username = "finos_identity"; identity.password = identityPassword;
  await exec(process.execPath, ["scripts/seed-auth.mjs"], { env: {
    ...process.env, FINOS_ADMIN_DATABASE_URL: isolated.adminConnectionString,
    FINOS_OWNER_EMAIL: email, FINOS_OWNER_PASSWORD: password,
  } });
  const port = await new Promise<number>((resolve, reject) => {
    const socket = createServer();
    socket.on("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const address = socket.address();
      if (!address || typeof address === "string") return reject(new Error("No test port"));
      socket.close(() => resolve(address.port));
    });
  });
  base = `http://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production", PORT: String(port), HOSTNAME: "127.0.0.1",
    FINOS_PUBLIC_ORIGIN: base, FINOS_DATABASE_URL: isolated.runtimeConnectionString, FINOS_AUTH_DATABASE_URL: identity.toString(),
    // Narrow opt-in for the disposable release network; never used in production.
    FINOS_DB_TRANSPORT_EXCEPTION: "finos-disposable-release" };
  for (const key of ["DATABASE_URL", "FINOS_ADMIN_DATABASE_URL", "FINOS_OWNER_PASSWORD", "COPILOT_API_KEY", "WHATSAPP_API_TOKEN", "MSG91_AUTH_KEY"]) delete env[key];
  if (releaseImage) {
    await exec("docker", ["network", "create", releaseNetwork]);
    await exec("docker", ["network", "connect", releaseNetwork, isolated.containerName]);
    for (const key of ["FINOS_DATABASE_URL", "FINOS_AUTH_DATABASE_URL"]) {
      const url = new URL(env[key]!); url.hostname = isolated.containerName; url.port = "5432"; env[key] = url.toString();
    }
    env.PORT = "3000"; env.HOSTNAME = "0.0.0.0";
    server = spawn("docker", ["run", "--rm", "--name", releaseContainer, "--network", releaseNetwork,
      "--publish", `127.0.0.1:${port}:3000`,
      ...["FINOS_DATABASE_URL", "FINOS_AUTH_DATABASE_URL", "FINOS_PUBLIC_ORIGIN", "PORT", "HOSTNAME", "FINOS_DB_TRANSPORT_EXCEPTION"].flatMap(key => ["--env", key]),
      releaseImage], { env, stdio: ["ignore", "pipe", "pipe"] });
  } else {
    server = spawn(process.execPath, ["scripts/start-production.mjs"], { env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
  }
  server.stdout?.on("data", chunk => { output = (output + chunk).slice(-16000); });
  server.stderr?.on("data", chunk => { output = (output + chunk).slice(-16000); });
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) throw new Error(`Production server exited: ${output}`);
    const response = await fetch(`${base}/api/v1/health`, { signal: AbortSignal.timeout(2000) }).catch(() => undefined);
    if (response?.ok) return;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`Production readiness timed out: ${output}`);
}, 180000);

afterAll(async () => {
  if (releaseImage) await exec("docker", ["rm", "--force", releaseContainer]).catch(() => {});
  else if (server?.pid && server.exitCode === null) {
    if (process.platform === "win32") await exec("taskkill", ["/PID", String(server.pid), "/T", "/F"]).catch(() => {});
    else { try { process.kill(-server.pid, "SIGTERM"); } catch { /* already exited */ } }
  }
  await isolated?.cleanup();
  if (releaseImage) await exec("docker", ["network", "rm", releaseNetwork]).catch(() => {});
}, 30000);

it("serves production readiness and denies anonymous accounting reads", async () => {
  const health = await fetch(`${base}/api/v1/health`);
  expect(health.status).toBe(200);
  expect(health.headers.get("cache-control")).toBe("no-store");
  expect((await fetch(`${base}/api/v1/state`)).status).toBe(401);
});

it("posts and reloads real financial workflows under restricted roles", async () => {
  const result = await exec(process.execPath, ["scripts/smoke-http.mjs"], {
    env: { ...process.env, FINOS_BASE_URL: base, FINOS_OWNER_EMAIL: email, FINOS_OWNER_PASSWORD: password },
    timeout: 120000, maxBuffer: 1024 * 1024,
  });
  expect(result.stdout).toContain("Workspace conflict guard OK");
  expect(result.stdout).toContain("Purchase return round-trip OK");
  expect(result.stdout).toContain("SKIP IRN flow");
  const balance = await isolated.admin.pool.query(`SELECT journal_id FROM finos.journal_lines
    GROUP BY journal_id HAVING sum(debit_paise) <> sum(credit_paise)`);
  expect(balance.rowCount).toBe(0);
});

it("onboards an empty business, isolates it, revokes sessions and protects its last owner", async () => {
  const businessId = randomUUID();
  const input = { businessId, email: "pilot@finos.test", displayName: "Pilot Owner", name: "Pilot Business",
    stateCode: "27", invoicePrefix: "PILOT", bankName: "Primary bank", reason: "Disposable release acceptance",
    taxCategories: [{ key: "test", name: "Test-only zero rate", rules: [{ supplyType: "INTRASTATE", effectiveFrom: "2026-01-01", components: [{ code: "EXEMPT", rate: "0" }] }] }],
    items: [{ sku: "TEST", name: "Test item", hsn: "0000", baseUnit: "NOS", taxCategoryKey: "test" }] };
  const owner = await administerPilot(isolated.admin, "create-business", input, password);
  expect((await isolated.admin.pool.query("SELECT count(*)::int AS count FROM finos.invoices WHERE business_id=$1", [businessId])).rows[0].count).toBe(0);
  expect((await isolated.admin.pool.query("SELECT count(*)::int AS count FROM finos.accounts WHERE business_id=$1", [businessId])).rows[0].count).toBeGreaterThan(10);
  const signIn = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: input.email, password }) });
  expect(signIn.status).toBe(200);
  expect(signIn.headers.getSetCookie().join(";")).toContain("Secure");
  const cookie = signIn.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const state = await fetch(`${base}/api/v1/state`, { headers: { cookie } });
  expect(state.status).toBe(200);
  expect((await state.json()).data.invoices).toHaveLength(0);
  expect((await isolated.admin.pool.query("SELECT count(*)::int AS count FROM finos.items WHERE business_id=$1", [businessId])).rows[0].count).toBe(1);
  const other = (await isolated.admin.pool.query("SELECT id FROM finos.businesses WHERE id<>$1 LIMIT 1", [businessId])).rows[0].id;
  expect((await fetch(`${base}/api/v1/state`, { headers: { cookie, "x-business-id": other } })).status).toBe(403);
  await expect(administerPilot(isolated.admin, "revoke-member", input)).rejects.toThrow("last active owner");
  const replacement = randomBytes(24).toString("base64url");
  await administerPilot(isolated.admin, "reset-password", input, replacement);
  expect((await fetch(`${base}/api/auth/session`, { headers: { cookie } })).status).toBe(401);
  const staff = await administerPilot(isolated.admin, "invite-user", { ...input, email: "staff@finos.test", role: "STAFF" }, password);
  await administerPilot(isolated.admin, "revoke-member", { ...input, email: "staff@finos.test" });
  expect((await isolated.admin.pool.query("SELECT status FROM finos.memberships WHERE user_id=$1", [staff.userId])).rows[0].status).toBe("REVOKED");
  expect((await isolated.admin.pool.query("SELECT count(*)::int AS count FROM finos.audit_events WHERE business_id=$1 AND target_id=$2", [businessId, owner.userId])).rows[0].count).toBe(2);
});

it("rolls back duplicate invitations without creating a partial business", async () => {
  const businessId = randomUUID();
  await expect(administerPilot(isolated.admin, "create-business", { businessId, email, displayName: "Duplicate",
    name: "Must roll back", stateCode: "27", invoicePrefix: "X", bankName: "Bank", reason: "Atomicity test" }, password)).rejects.toThrow();
  expect((await isolated.admin.pool.query("SELECT 1 FROM finos.businesses WHERE id=$1", [businessId])).rowCount).toBe(0);
});

it("signs in and posts an invoice through the real browser, API and database", async () => {
  const browser = await chromium.launch(process.platform === "win32" ? { channel: "msedge" } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(`${base}/login`);
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await browserExpect(page.getByRole("heading", { name: "Anand Traders", exact: true })).toBeVisible({ timeout: 15000 });
    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Sales", exact: true }).click();
    await page.getByRole("button", { name: "New invoice", exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "New invoice", exact: true });
    await dialog.getByLabel("Invoice date", { exact: true }).fill("2026-11-05");
    await dialog.getByLabel("Line 1 quantity", { exact: true }).fill("1");
    const posted = page.waitForResponse(response => response.url().endsWith("/api/v1/invoices") && response.request().method() === "POST");
    await dialog.getByRole("button", { name: "Post invoice", exact: true }).click();
    const response = await posted;
    expect(response.ok()).toBe(true);
    const invoice = (await response.json()).data.invoice;
    await browserExpect(dialog).toBeHidden();
    const stored = await isolated.admin.pool.query("SELECT status FROM finos.invoices WHERE id=$1", [invoice.id]);
    expect(stored.rowCount).toBe(1);
    expect(stored.rows[0].status).toBe("POSTED");
    await page.reload();
    await browserExpect(page.getByRole("heading", { name: "Anand Traders", exact: true })).toBeVisible();
  } finally { await browser.close(); }
});

it("passes the existing browser regression suite against the release server", async () => {
  const result = await exec(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "--reporter=line"], {
    env: { ...process.env, FINOS_TEST_URL: base, FINOS_TEST_PRODUCTION: "1" }, timeout: 150000, maxBuffer: 4 * 1024 * 1024,
  }).catch(error => { throw new Error(error.stdout || error.message); });
  expect(result.stdout).toMatch(/\d+ passed/);
});

it("exercises the compiled worker under its scoped role in the release gate", async () => {
  const reportPath = "test-results/background-http-stress.release.json";
  const result = await exec(process.execPath, ["scripts/stress-background-jobs.mjs"], {
    env: { ...process.env,
      FINOS_TEST_DATABASE_URL: isolated.adminConnectionString,
      FINOS_TEST_URL: base,
      FINOS_DISPOSABLE_TEST: "confirmed",
      FINOS_STRESS_REPORT_PATH: reportPath,
    },
    timeout: 180000,
    maxBuffer: 1024 * 1024,
  }).catch(error => { throw new Error(error.stdout || error.message); });
  const report = JSON.parse(result.stdout.trim());
  expect(report.passed).toBe(true);
  expect(report.jobs).toBe(10);
  expect(report.consumers).toBe(4);
  expect(report.checks).toContain("compiled consumers use the job-scoped worker database role");
  expect(report.checks).toContain("artifacts are keyed one-to-one to completed jobs");
  expect(report.checks).toContain("four compiled production consumers completed ten HTTP jobs without duplicate claims");
  expect(report.checks).toContain("unconfigured reminder stops after one attempt without dispatch; operator CLI recovery is audited and idempotent");
});
