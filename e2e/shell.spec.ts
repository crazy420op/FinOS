import { test, expect } from "@playwright/test";
import { BUSINESS, SEED } from "../src/lib/seed";

// Test the rendered shell against deterministic API boundaries. These tests
// do not authenticate against or mutate a real financial workspace.
test.beforeEach(async ({ context, page, baseURL }) => {
  await page.clock.setFixedTime(new Date("2026-10-15T12:00:00Z"));
  await context.addCookies([{ name: "finos_session", value: "ui-test-only", url: baseURL! }]);
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") return route.abort();
    const data = path === "/api/v1/state" ? { ...SEED, business: BUSINESS, locations: [] }
      : path === "/api/auth/session" ? { user: { name: "Test Owner", email: "test@example.invalid" }, role: "OWNER" }
      : path === "/api/v1/periods" ? [{ periodKey: BUSINESS.period, status: "OPEN" }]
      : [];
    await route.fulfill({ json: { data, meta: { version: "1" } } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
});

test("mobile drawer traps focus and returns it to the launcher on Escape", async ({ page }) => {
  const menu = page.getByRole("button", { name: "Toggle menu" });
  await menu.click();
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(drawer).toBeVisible();
  for (let i = 0; i < 16; i++) {
    await page.keyboard.press("Tab");
    expect(await drawer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(menu).toBeFocused();
});

test("an accountant's theme stays local without a settings write", async ({ page }) => {
  let writes = 0;
  await page.route("**/api/auth/session", route => route.fulfill({ json: { data: { user: { name: "Test Accountant", email: "accountant@example.invalid" }, role: "ACCOUNTANT", permissions: ["dashboard.view"] } } }));
  await page.route("**/api/v1/settings", route => { writes++; return route.fulfill({ status: 403, json: { error: { message: "Owner permission required" } } }); });
  await page.reload();
  await page.getByRole("button", { name: "Change color theme" }).click();
  await page.getByRole("menuitem", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  // Exercise the 400 ms autosave debounce; changing a personal theme must not enqueue it.
  await page.waitForTimeout(600);
  expect(writes).toBe(0);
  await expect(page.getByText("Owner permission required")).toHaveCount(0);
});

test("local assistant fails closed when session access is unavailable", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.route("**/api/auth/session", route => route.fulfill({ status: 502, contentType: "text/html", body: "<html>Bad Gateway</html>" }));
  await page.reload();
  await page.getByRole("button", { name: "AI assistant", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "AI assistant", exact: true });
  await expect(dialog.getByRole("alert")).toContainText("Assistant permissions are unavailable");
  await expect(dialog.getByLabel("Ask your assistant")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
});

test("sign out sends CSRF and stays in the workspace when the server rejects it", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "finos_csrf", value: "ui-csrf-token", url: baseURL! }]);
  let token: string | undefined;
  await page.route("**/api/auth/logout", route => {
    token = route.request().headers()["x-csrf-token"];
    return route.fulfill({ status: 403, json: { error: { message: "Sign out rejected for test" } } });
  });
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expect(page.getByText("Sign out rejected for test", { exact: true })).toBeVisible();
  expect(token).toBe("ui-csrf-token");
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
});

test("cross-module invoice capture returns focus to main when its menu item unmounts", async ({ page }) => {
  await page.getByRole("button", { name: "New record" }).click();
  await page.getByRole("menuitem", { name: "New invoice" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("#main-content")).toBeFocused();
  await expect(page.getByRole("heading", { name: "Sales", exact: true })).toBeVisible();
});

test("a confirmed invoice save closes its form even when refresh fails, then recovers without reposting", async ({ page }) => {
  let posts = 0;
  await page.route("**/api/v1/invoices", async route => {
    posts++;
    await route.fulfill({ json: { data: { invoice: { number: "TEST-001", partySnapshot: { name: "Test customer" }, total: 10000 } }, meta: { version: "2" } } });
  });
  await page.route("**/api/v1/state", route => route.fulfill({ status: 503, json: { error: { message: "Read unavailable" } } }));
  await page.getByRole("button", { name: "New record" }).click();
  await page.getByRole("menuitem", { name: "New invoice" }).click();
  const dialog = page.getByRole("dialog", { name: "New invoice", exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Post invoice", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("alert").filter({ hasText: "workspace could not refresh" })).toBeVisible();
  expect(posts).toBe(1);
  await page.route("**/api/v1/state", route => route.fulfill({ json: { data: { ...SEED, business: BUSINESS, locations: [] }, meta: { version: "2" } } }));
  await page.getByRole("button", { name: "Refresh workspace", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh workspace", exact: true })).toBeHidden();
  expect(posts).toBe(1);
});

test("failed period lookup describes the error and retains the selected period", async ({ page }) => {
  await page.route("**/api/v1/periods", route => route.fulfill({ status: 503, json: { error: { message: "Period service unavailable" } } }));
  await page.reload();
  const period = page.getByRole("combobox", { name: "Accounting period" });
  await expect(period).toHaveAttribute("aria-describedby", "period-load-error");
  await expect(page.locator("#period-load-error")).toContainText("Period service unavailable");
  await period.click();
  await expect(page.getByRole("option", { name: "October 2026" })).toBeVisible();
});

test("Accounting tabs stay inside the mobile document and remain keyboard reachable", async ({ page }) => {
  await page.getByRole("button", { name: "Toggle menu" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Accounting", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Accounting", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const tabs = page.getByRole("tablist");
  await tabs.getByRole("tab").first().focus();
  await page.keyboard.press("End");
  await expect(tabs.getByRole("tab").last()).toBeFocused();
});

test("chart and attention colors exclude yellow and stay readable in both themes", async ({ page }) => {
  // A populated series is required: empty dashboards now show an empty state.
  await page.route("**/api/v1/state", route => route.fulfill({ json: { data: {
    ...SEED, business: BUSINESS, locations: [], receipts: [{
      id: "palette-receipt", number: "UI-COLOR-001", partyId: "palette-party",
      invoiceIds: [], date: `${BUSINESS.period}-08`, amount: 10000,
      method: "bank", status: "verified", allocated: 0,
      createdAt: `${BUSINESS.period}-08T12:00:00Z`,
    }],
  }, meta: { version: "1" } } }));
  await page.reload();
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
  for (const theme of ["light", "dark"]) {
    await page.getByRole("button", { name: "Change color theme" }).click();
    await page.getByRole("menuitem", { name: theme === "light" ? "Light" : "Dark", exact: true }).click();
    await expect(page.locator(".recharts-legend-item-text").first()).toBeVisible();
    const { colors, legends } = await page.evaluate(() => {
      const styles = getComputedStyle(document.documentElement);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d")!;
      const rgb = (color: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color.startsWith("--") ? styles.getPropertyValue(color).trim() : color;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255);
      };
      const luminance = (color: number[]) => color.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const backgrounds = ["--background", "--card"].map(token => luminance(rgb(token)));
      const colors = ["--warning", ...Array.from({ length: 5 }, (_, i) => `--chart-${i + 1}`)].map(token => {
        const color = rgb(token);
        const max = Math.max(...color), min = Math.min(...color), delta = max - min;
        const hue = delta === 0 ? 0 : ((max === color[0] ? (color[1] - color[2]) / delta
          : max === color[1] ? (color[2] - color[0]) / delta + 2 : (color[0] - color[1]) / delta + 4) * 60 + 360) % 360;
        const foreground = luminance(color);
        return { token, hue, contrast: Math.min(...backgrounds.map(background => ratio(foreground, background))) };
      });
      const legends = [...document.querySelectorAll(".recharts-legend-item-text")].map(el => ({
        label: el.textContent,
        contrast: ratio(luminance(rgb(getComputedStyle(el).color)), backgrounds[1]),
      }));
      return { colors, legends };
    });
    for (const color of colors) {
      expect(color.hue < 30 || color.hue > 80, `${theme} ${color.token} must not be yellow/amber`).toBe(true);
      expect(color.contrast, `${theme} ${color.token} contrast`).toBeGreaterThanOrEqual(color.token === "--warning" ? 4.5 : 3);
    }
    expect(legends.length).toBeGreaterThanOrEqual(2);
    for (const legend of legends) {
      expect(legend.contrast, `${theme} ${legend.label} legend text on card`).toBeGreaterThanOrEqual(4.5);
    }
  }
});
