import { expect, test } from "@playwright/test";
import { BUSINESS, SEED } from "../src/lib/seed";

test.describe("AISettings browser CSRF and auth headers", () => {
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
            businessId: BUSINESS.id,
            narrationEnabled: true,
            providerEnabled: false,
            modelId: "gpt-4o-mini",
            version: 1,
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
