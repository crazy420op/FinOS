import { test, expect } from "@playwright/test";
import { BUSINESS, SEED } from "../src/lib/seed";

for (const unavailable of [false, true]) {
  test(`compliance shows ${unavailable ? "an unavailable status" : "the provider activation boundary"}`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "finos_session", value: "status-ui-only", url: baseURL! }]);
    let writes = 0;
    await page.route("**/api/**", async route => {
      const request = route.request(), path = new URL(request.url()).pathname;
      if (request.method() !== "GET") { writes++; return route.abort(); }
      if (path === "/api/v1/integrations/status" && unavailable) return route.fulfill({ status: 503, json: { error: { message: "Unavailable" } } });
      const data = path === "/api/v1/state" ? { ...SEED, business: BUSINESS, locations: [] }
        : path === "/api/auth/session" ? { role: "OWNER", permissions: ["settings.view", "settings.manage"], user: { name: "Owner" } }
          : path === "/api/v1/integrations/status" ? { irn: { liveAvailable: false }, eway: { liveAvailable: false }, assistant: { mode: "LOCAL", connectionVerified: false }, simulationAvailable: false }
            : [];
      return route.fulfill({ json: { data, meta: { version: "1" } } });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Toggle menu" }).click();
    await page.getByRole("dialog", { name: "Workspace navigation" }).getByRole("button", { name: /Settings/ }).click();
    await page.getByRole("tab", { name: "Compliance" }).click();
    if (unavailable) await expect(page.getByRole("alert").filter({ hasText: "Connection status could not be loaded" })).toBeVisible();
    else {
      await expect(page.getByText("Live IRN and e-way bills:")).toBeVisible();
      await expect(page.getByText(/No external AI provider is configured/)).toBeVisible();
      await expect(page.getByText("Test IRN generation is disabled in production.")).toBeVisible();
    }
    expect(writes).toBe(0);
  });
}
