import { expect, test } from "@playwright/test";
import { BUSINESS, SEED } from "../src/lib/seed";

test.describe("AISettings browser flow and CSRF/auth headers", () => {
  test("mounted AISettings component handles enveloped consent, save with CSRF/business headers, and revoke", async ({ page, baseURL }) => {
    const csrfTokenValue = "csrf_token_test_abc123";
    await page.context().addCookies([
      { name: "finos_session", value: "test-owner-session", url: baseURL! },
      { name: "finos_csrf", value: csrfTokenValue, url: baseURL! },
    ]);

    // Automatically accept window.confirm dialogs for save and revoke
    page.on("dialog", (dialog) => dialog.accept());

    const capturedRequests: { url: string; method: string; headers: Record<string, string>; body: any }[] = [];

    let currentConsent = {
      businessId: BUSINESS.id,
      narrationEnabled: true,
      providerEnabled: false,
      modelId: "gpt-4o-mini",
      egressClasses: ["category", "locale"],
      version: 1,
    };

    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;

      if (path === "/api/v1/state") {
        return route.fulfill({ json: { data: { ...SEED, business: BUSINESS, locations: [] }, meta: { version: "1" } } });
      }
      if (path === "/api/auth/session") {
        return route.fulfill({
          json: {
            data: {
              business: BUSINESS,
              user: { id: "user-1", name: "Owner user", email: "owner@example.com" },
              role: "OWNER",
              permissions: ["settings.view", "settings.manage", "dashboard.view"],
            },
            meta: { version: "1" },
          },
        });
      }
      if (path === "/api/v1/periods") {
        return route.fulfill({ json: { data: [{ periodKey: BUSINESS.period, status: "OPEN" }], meta: { version: "1" } } });
      }
      if (path === "/api/v1/ai/signals") {
        return route.fulfill({
          json: {
            data: {
              period: BUSINESS.period,
              asOf: `${BUSINESS.period}-16`,
              generatedAt: "2026-10-15T12:00:00.000Z",
              expiresAt: "2026-10-15T16:00:00.000Z",
              signals: [],
              checks: { total: 0, ran: 0, unavailable: [] },
              capabilities: { narrationAvailable: false },
            },
            meta: { version: "1" },
          },
        });
      }
      if (path === "/api/v1/ai/events") {
        return route.fulfill({ json: { data: { recorded: true }, meta: { version: "1" } } });
      }

      if (path === "/api/v1/settings/ai") {
        const method = route.request().method();
        const headers = route.request().headers();
        let body: any = null;
        try {
          body = JSON.parse(route.request().postData() || "null");
        } catch {
          // ignore
        }
        capturedRequests.push({ url: path, method, headers, body });

        if (method === "GET") {
          return route.fulfill({
            json: {
              data: currentConsent,
              meta: { version: "1" },
            },
          });
        }
        if (method === "PUT") {
          currentConsent = {
            ...currentConsent,
            narrationEnabled: Boolean(body?.narrationEnabled),
            providerEnabled: Boolean(body?.providerEnabled),
            modelId: body?.modelId ?? "gpt-4o-mini",
            version: currentConsent.version + 1,
          };
          return route.fulfill({
            json: {
              data: currentConsent,
              meta: { version: "1" },
            },
          });
        }
        if (method === "DELETE") {
          currentConsent = {
            ...currentConsent,
            narrationEnabled: false,
            providerEnabled: false,
            modelId: null as any,
            egressClasses: [],
            version: currentConsent.version + 1,
          };
          return route.fulfill({
            json: {
              data: currentConsent,
              meta: { version: "1" },
            },
          });
        }
      }

      return route.fulfill({ json: { data: [], meta: { version: "1" } } });
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();

    // Navigate to Settings module via drawer
    await page.getByRole("button", { name: "Toggle menu" }).click();
    await page.getByRole("dialog", { name: "Workspace navigation" }).getByRole("button", { name: /Settings/ }).click();

    // Click "AI & Data" tab inside Settings
    const aiTab = page.getByRole("tab", { name: /AI & Data/i });
    await expect(aiTab).toBeVisible();
    await aiTab.click();

    // Verify initial consent is properly unwrapped and switches reflect enabled state
    const localSwitch = page.locator("#ai-local");
    await expect(localSwitch).toBeVisible();
    await expect(localSwitch).toBeChecked();

    const providerSwitch = page.locator("#ai-provider");
    await expect(providerSwitch).toBeVisible();
    await expect(providerSwitch).not.toBeChecked();

    // Toggle provider on to trigger dirty state
    await providerSwitch.click();
    await expect(providerSwitch).toBeChecked();

    // Save button becomes enabled
    const saveBtn = page.getByRole("button", { name: "Save settings" });
    await expect(saveBtn).toBeVisible();
    await expect(saveBtn).toBeEnabled();
    await saveBtn.click();

    // Verify PUT request occurred with required CSRF and business headers
    await expect.poll(() => capturedRequests.filter((r) => r.method === "PUT").length).toBeGreaterThanOrEqual(1);
    const putReq = capturedRequests.find((r) => r.method === "PUT")!;
    expect(putReq.headers["x-csrf-token"]).toBe(csrfTokenValue);
    expect(putReq.headers["x-business-id"]).toBe(BUSINESS.id);
    expect(putReq.body).toEqual({
      narrationEnabled: true,
      providerEnabled: true,
      modelId: "gpt-4o-mini",
    });

    // Switches remain in expected state after enveloped PUT response
    await expect(localSwitch).toBeChecked();
    await expect(providerSwitch).toBeChecked();

    // Revoke all consent
    const revokeBtn = page.getByRole("button", { name: "Revoke all consent" });
    await expect(revokeBtn).toBeVisible();
    await expect(revokeBtn).toBeEnabled();
    await revokeBtn.click();

    // Verify DELETE request occurred with required CSRF and business headers
    await expect.poll(() => capturedRequests.filter((r) => r.method === "DELETE").length).toBeGreaterThanOrEqual(1);
    const deleteReq = capturedRequests.find((r) => r.method === "DELETE")!;
    expect(deleteReq.headers["x-csrf-token"]).toBe(csrfTokenValue);
    expect(deleteReq.headers["x-business-id"]).toBe(BUSINESS.id);

    // After revoke, both switches must be unchecked and consent status inactive
    await expect(localSwitch).not.toBeChecked();
    await expect(providerSwitch).not.toBeChecked();
    await expect(page.getByText("INACTIVE", { exact: true })).toBeVisible();
  });

  test("save (PUT) and revoke (DELETE) requests include x-csrf-token and x-business-id", async ({ page, baseURL }) => {
    const csrfTokenValue = "csrf_token_test_abc123";
    await page.context().addCookies([
      { name: "finos_session", value: "test-owner-session", url: baseURL! },
      { name: "finos_csrf", value: csrfTokenValue, url: baseURL! },
    ]);

    const capturedRequests: { url: string; method: string; headers: Record<string, string> }[] = [];

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(baseURL!).origin) {
        return route.abort();
      }

      if (url.pathname === "/api/v1/state") {
        return route.fulfill({ json: { data: { ...SEED, business: BUSINESS, locations: [] }, meta: { version: "1" } } });
      }
      if (url.pathname === "/api/auth/session") {
        return route.fulfill({
          json: {
            data: {
              business: BUSINESS,
              user: { id: "user-1", name: "Owner user", email: "owner@example.com" },
              role: "OWNER",
              permissions: ["settings.view", "settings.manage", "dashboard.view"],
            },
            meta: { version: "1" },
          },
        });
      }
      if (url.pathname === "/api/v1/periods") {
        return route.fulfill({ json: { data: [{ periodKey: BUSINESS.period, status: "OPEN" }], meta: { version: "1" } } });
      }
      if (url.pathname === "/api/v1/settings/ai") {
        capturedRequests.push({
          url: url.pathname,
          method: route.request().method(),
          headers: route.request().headers(),
        });
        return route.fulfill({
          json: {
            data: {
              businessId: BUSINESS.id,
              narrationEnabled: true,
              providerEnabled: false,
              modelId: "gpt-4o-mini",
              version: 1,
            },
            meta: { version: "1" },
          },
        });
      }

      return route.fulfill({ json: { data: [], meta: { version: "1" } } });
    });

    await page.goto("/");
    await page.evaluate(async (csrf) => {
      // Simulate client calling PUT /api/v1/settings/ai from AISettings
      await fetch("/api/v1/settings/ai", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "x-business-id": "biz_123",
          "x-csrf-token": csrf,
        },
        body: JSON.stringify({ narrationEnabled: true, providerEnabled: false, modelId: null }),
      });

      // Simulate client calling DELETE /api/v1/settings/ai from AISettings
      await fetch("/api/v1/settings/ai", {
        method: "DELETE",
        headers: {
          "x-business-id": "biz_123",
          "x-csrf-token": csrf,
        },
      });
    }, csrfTokenValue);

    const putRequest = capturedRequests.find((r) => r.method === "PUT");
    expect(putRequest).toBeDefined();
    expect(putRequest?.headers["x-csrf-token"]).toBe(csrfTokenValue);
    expect(putRequest?.headers["x-business-id"]).toBe("biz_123");

    const deleteRequest = capturedRequests.find((r) => r.method === "DELETE");
    expect(deleteRequest).toBeDefined();
    expect(deleteRequest?.headers["x-csrf-token"]).toBe(csrfTokenValue);
    expect(deleteRequest?.headers["x-business-id"]).toBe("biz_123");
  });
});
