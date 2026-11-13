import { test,expect } from "@playwright/test";
import { BUSINESS,SEED } from "../src/lib/seed";

for (const width of [320,1440]) {
  test(`godown creation and transfer lifecycle work at ${width}px`,async ({ page,context,baseURL }) => {
    await page.setViewportSize({ width,height: 1000 });
    await context.addCookies([{ name: "finos_session",value: "inventory-ui-only",url: baseURL! }]);
    const locations = [{ id: "main",name: "Main godown",active: true,isDefault: true },{ id: "east",name: "East godown",active: true,isDefault: false }];
    let transferStatus = "DRAFT";
    const calls: string[] = [];
    await page.route("**/api/**",async route => {
      const request = route.request(),path = new URL(request.url()).pathname;
      const resources: Record<string,unknown> = {
        "/api/v1/state": { ...SEED,business: BUSINESS,locations },
        "/api/auth/session": { user: { name: "Inventory Owner",email: "owner@example.invalid" },role: "OWNER",permissions: ["inventory.view","inventory.manage"] },
        "/api/v1/inventory/locations": locations,
        "/api/v1/inventory/batches": [],"/api/v1/inventory/reservations": [],
        "/api/v1/inventory/stock": [{ itemId: SEED.items[0].id,locationId: "main",quantity: "10",available: "10",valuePaise: 100000 }],
        "/api/v1/inventory/transfers": [{ id: "transfer-1",transferNumber: "TRF-UI",sourceLocationId: "main",targetLocationId: "east",transferDate: "2026-01-01",status: transferStatus,lines: [{ itemId: SEED.items[0].id,quantity: "4" }] }],
      };
      if (request.method() !== "GET") {
        calls.push(path);
        expect(request.headers()["idempotency-key"]).toBeTruthy();
        expect(request.headers()["x-workspace-version"]).toBe("1");
        if (path === "/api/v1/inventory/locations") locations.push({ id: "north",...request.postDataJSON(),active: true,isDefault: false });
        if (path.endsWith("/ship")) transferStatus = "IN_TRANSIT";
        if (path.endsWith("/receive")) transferStatus = "RECEIVED";
        return route.fulfill({ json: { data: { result: {},replayed: false },meta: { version: "1" } } });
      }
      return route.fulfill({ json: { data: resources[path] ?? [],meta: { version: "1" } } });
    });
    await page.goto("/");
    if (width < 1024) await page.getByRole("button",{ name: "Toggle menu" }).click();
    await page.getByRole("navigation",{ name: "Main navigation" }).getByRole("button",{ name: "Inventory",exact: true }).click();
    await page.getByRole("tab",{ name: "Godowns, batches & transfers" }).click();
    await expect(page.getByRole("heading",{ name: "Stock by godown",exact: true })).toBeVisible();
    await page.getByRole("button",{ name: "Godowns",exact: true }).click();
    await page.getByRole("button",{ name: "New godown",exact: true }).click();
    const dialog = page.getByRole("dialog",{ name: "New godown",exact: true });
    await dialog.getByLabel("Godown name",{ exact: true }).fill("North godown");
    await dialog.getByRole("button",{ name: "Save",exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("cell",{ name: "North godown",exact: true })).toBeVisible();
    await page.getByRole("button",{ name: "Transfers",exact: true }).click();
    await page.getByRole("button",{ name: "Dispatch",exact: true }).click();
    await page.getByRole("dialog",{ name: "Dispatch",exact: true }).getByRole("button",{ name: "Confirm",exact: true }).click();
    await expect(page.getByRole("cell",{ name: "IN_TRANSIT",exact: true })).toBeVisible();
    await page.getByRole("button",{ name: "Receive",exact: true }).click();
    await page.getByRole("dialog",{ name: "Receive",exact: true }).getByRole("button",{ name: "Confirm",exact: true }).click();
    await expect(page.getByRole("cell",{ name: "RECEIVED",exact: true })).toBeVisible();
    expect(calls).toEqual(["/api/v1/inventory/locations","/api/v1/inventory/transfers/transfer-1/ship","/api/v1/inventory/transfers/transfer-1/receive"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
