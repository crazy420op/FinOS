import { test, expect, type Page } from "@playwright/test";
import { BUSINESS, SEED } from "../src/lib/seed";

// Hydration regression checks. These drive the rendered shell against
// deterministic API boundaries (isolated fixtures, no financial writes) and
// fail on a server/client mismatch instead of merely letting React recover by
// re-rendering the tree.
const HYDRATION_SIGNAL = /hydrat|did not match|server rendered|script tag while rendering|text content does not match|minified react error #418/i;

function collectProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (HYDRATION_SIGNAL.test(text)) problems.push(`${message.type()}: ${text}`);
  });
  page.on("pageerror", (error) => {
    if (HYDRATION_SIGNAL.test(error.message)) problems.push(`pageerror: ${error.message}`);
  });
  return problems;
}

async function mockWorkspace(page: Page, baseURL: string | undefined, businessPeriod = BUSINESS.period) {
  await page.context().addCookies([{ name: "finos_session", value: "ui-test-only", url: baseURL! }]);
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") return route.abort();
    const data = path === "/api/v1/state"
      ? { ...SEED, business: { ...BUSINESS, period: businessPeriod }, locations: [] }
      : path === "/api/auth/session" ? { user: { name: "Test Owner", email: "test@example.invalid" }, role: "OWNER" }
      : path === "/api/v1/periods" ? [{ periodKey: businessPeriod, status: "OPEN" }]
      : [];
    await route.fulfill({ json: { data, meta: { version: "1" } } });
  });
}

test("the workspace shell hydrates without a server/client mismatch", async ({ page, baseURL }) => {
  const problems = collectProblems(page);
  await page.clock.setFixedTime(new Date("2026-10-15T12:00:00Z"));
  await mockWorkspace(page, baseURL);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
  // The footer only says "Workspace loaded" after the client effects have run,
  // so reaching it proves hydration finished and any mismatch has been logged.
  await expect(page.getByText("Workspace loaded")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Accounting period" })).toHaveText("October 2026");
  // The server response still carries the executable pre-paint theme script;
  // the client-only data-block type exists to avoid React's dev warning, not
  // to disable theme initialization.
  const html = await (await page.request.get("/")).text();
  expect(html).toContain('<script type="text/javascript">');
  expect(html).toContain("localStorage.getItem");
  // Store the theme preference for the next check: a hard load still applies
  // it to the document.
  await page.evaluate(() => localStorage.setItem("theme", "dark"));
  await page.reload();
  await expect(page.getByText("Workspace loaded")).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(problems, `hydration problems:\n${problems.join("\n")}`).toEqual([]);
});

test("the selected period follows the loaded business, not the browser clock", async ({ page, baseURL }) => {
  const problems = collectProblems(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  // Deliberately outside the tenant's period: a browser clock must never
  // decide which books month the server-rendered shell displays.
  await page.clock.setFixedTime(new Date("2027-02-10T12:00:00Z"));
  // The tenant period differs from the deterministic default the shell starts
  // on, so September can only come from the loaded workspace snapshot.
  await mockWorkspace(page, baseURL, "2026-09");
  await page.route("**/api/v1/periods", (route) => route.fulfill({
    json: { data: [{ periodKey: "2026-10", status: "OPEN" }, { periodKey: "2026-09", status: "CLOSED" }], meta: { version: "1" } },
  }));
  await page.goto("/");
  await expect(page.getByText("Workspace loaded")).toBeVisible();
  const period = page.getByRole("combobox", { name: "Accounting period" });
  await expect(period).toHaveText("September 2026 (closed)");
  await expect(page.getByText("Selected period: September 2026")).toBeVisible();
  // The hydrated selector remains usable: another server-confirmed period can
  // still be chosen and is reflected across the shell.
  await period.click();
  await page.getByRole("option", { name: "October 2026", exact: true }).click();
  await expect(period).toHaveText("October 2026");
  await expect(page.getByText("Selected period: October 2026")).toBeVisible();
  expect(problems, `hydration problems:\n${problems.join("\n")}`).toEqual([]);
});
