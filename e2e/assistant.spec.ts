import { expect, test, type Page } from "@playwright/test";
import { BUSINESS, SEED } from "../src/lib/seed";

const permissions = ["dashboard.view", "sales.view", "sales.draft", "reports.view", "gst.view", "audit.view", "journals.manage"];
const profit = { businessId: BUSINESS.id, totalIncome: "12345678901234567.89", totalExpenses: "0.01", netProfit: "-123.45" };

async function setup(page: Page, baseURL: string, access = permissions) {
  await page.clock.setFixedTime(new Date("2026-10-15T12:00:00Z"));
  await page.context().addCookies([{ name: "finos_session", value: "assistant-fixture", url: baseURL }]);
  const forbidden: string[] = [];
  const reportReads: string[] = [];
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL).origin) {
      // The pre-existing page icon uses an external CDN. Track data egress,
      // while blocking all external resources in these isolated fixtures.
      if (["fetch", "xhr", "ping"].includes(route.request().resourceType())) forbidden.push(url.origin);
      return route.abort();
    }
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (route.request().method() !== "GET" || url.pathname.includes("copilot")) { forbidden.push(url.pathname); return route.abort(); }
    let data: unknown = [];
    if (url.pathname === "/api/v1/state") data = { ...SEED, business: BUSINESS, locations: [] };
    if (url.pathname === "/api/auth/session") data = { business: BUSINESS, user: { name: "Fixture user" }, role: "ACCOUNTANT", permissions: access };
    if (url.pathname === "/api/v1/periods") data = [{ periodKey: BUSINESS.period, status: "OPEN" }, { periodKey: "2026-09", status: "CLOSED" }];
    if (url.pathname.startsWith("/api/v1/reports/")) { reportReads.push(url.pathname); data = profit; }
    return route.fulfill({ json: { data, meta: { version: "1" } } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
  return { forbidden, reportReads };
}

test("briefing uses authoritative strings and no external AI or financial write", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const requests = await setup(page, baseURL!);
  await page.getByRole("button", { name: "AI workspace", exact: true }).click();
  await page.getByRole("button", { name: "Monthly briefing", exact: true }).click();
  const result = page.getByRole("region", { name: "Report explanation" });
  await expect(result).toContainText("12345678901234567.89");
  await expect(result).toContainText("-123.45");
  await expect(result.getByRole("link")).toHaveAttribute("href", `/api/v1/reports/profit-loss?from=${BUSINESS.period}-01&to=${BUSINESS.period}-31`);
  await expect(page.getByRole("heading", { name: "AI workspace", exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("assistant-workspace.png"), fullPage: true });
  await page.getByRole("button", { name: "Close AI workspace" }).click();
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
  expect(requests.forbidden).toEqual([]);
});

test("mobile assistant traps focus, fits the viewport and restores its launcher", async ({ page, baseURL }) => {
  await setup(page, baseURL!);
  const launcher = page.getByRole("button", { name: "AI assistant", exact: true });
  await launcher.click();
  const panel = page.getByRole("dialog", { name: "AI assistant", exact: true });
  await expect(panel.getByLabel("Ask your assistant")).toBeEnabled();
  for (let index = 0; index < 20; index++) {
    await page.keyboard.press("Tab");
    expect(await panel.evaluate(element => element.contains(document.activeElement))).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("assistant-mobile.png") });
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(launcher).toBeFocused();
});

test("report access denial makes no report read and keeps the workspace available", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const requests = await setup(page, baseURL!, ["dashboard.view", "sales.view"]);
  await page.getByRole("button", { name: "AI workspace", exact: true }).click();
  await expect(page.getByRole("region", { name: "AI workspace" })).toContainText("Your current role has no access to these report summaries");
  expect(requests.reportReads).toEqual([]);
  await page.getByRole("button", { name: "Close AI workspace" }).click();
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
  expect(requests.forbidden).toEqual([]);
});

test("report failure does not prevent opening an existing financial form", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const requests = await setup(page, baseURL!);
  await page.route("**/api/v1/reports/profit-loss?*", route => route.fulfill({ status: 503, json: { error: { message: "private provider details" } } }));
  await page.getByRole("button", { name: "AI workspace", exact: true }).click();
  await page.getByRole("button", { name: "Monthly briefing", exact: true }).click();
  await expect(page.getByRole("region", { name: "AI workspace" }).getByRole("alert")).toContainText("The report could not be loaded");
  await expect(page.getByText("private provider details")).toHaveCount(0);
  await page.getByRole("button", { name: "Close AI workspace" }).click();
  await page.getByRole("button", { name: "New record" }).click();
  await page.getByRole("menuitem", { name: "New invoice", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "New invoice", exact: true })).toBeVisible();
  expect(requests.forbidden).toEqual([]);
});

test("a proposed form requires selection and rechecks revoked permissions", async ({ page, baseURL }) => {
  const requests = await setup(page, baseURL!);
  await page.getByRole("button", { name: "AI assistant", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "AI assistant", exact: true });
  await panel.getByLabel("Ask your assistant").fill("Create a new invoice");
  await expect(panel.getByRole("button", { name: "Open form", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "New invoice", exact: true })).toHaveCount(0);
  await page.route("**/api/auth/session", route => route.fulfill({ json: { data: { business: BUSINESS, permissions: ["dashboard.view"] } } }));
  await panel.getByRole("button", { name: "Open form", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("This action is unavailable");
  await expect(page.getByRole("dialog", { name: "New invoice", exact: true })).toHaveCount(0);
  expect(requests.forbidden).toEqual([]);
});

test("period changes cancel and discard a slow explanation", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const requests = await setup(page, baseURL!);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const observed = new Promise<void>(resolve => { started = resolve; });
  await page.route("**/api/v1/reports/profit-loss?*", async route => {
    started(); await gate;
    await route.fulfill({ json: { data: profit } }).catch(() => undefined);
  });
  await page.getByRole("button", { name: "AI assistant", exact: true }).click();
  await page.getByRole("button", { name: "Monthly briefing", exact: true }).click();
  await observed;
  await page.getByRole("combobox", { name: "Accounting period" }).click();
  await page.getByRole("option", { name: /September 2026/ }).click();
  release();
  await expect(page.getByRole("region", { name: "Report explanation" })).toHaveCount(0);
  await expect(page.getByLabel("AI assistant panel")).toContainText("September 2026");
  expect(requests.forbidden).toEqual([]);
});

test("pausing the assistant leaves financial navigation and forms available", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const requests = await setup(page, baseURL!);
  await page.getByRole("button", { name: "AI workspace", exact: true }).click();
  await page.getByRole("button", { name: "Monthly briefing", exact: true }).click();
  await expect(page.getByRole("region", { name: "Report explanation" })).toBeVisible();
  await page.getByRole("button", { name: "Pause assistant for this session" }).click();
  await expect(page.getByRole("button", { name: "AI assistant", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New record" }).click();
  await page.getByRole("menuitem", { name: "New invoice", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "New invoice", exact: true })).toBeVisible();
  expect(requests.forbidden).toEqual([]);
});

test("desktop panel supports keyboard dismissal without trapping financial navigation", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await setup(page, baseURL!);
  const launcher = page.getByRole("button", { name: "AI assistant", exact: true });
  await launcher.click();
  const question = page.getByLabel("Ask your assistant", { exact: true });
  await expect(question).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("AI assistant panel")).toHaveCount(0);
  await expect(launcher).toBeFocused();
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
});
