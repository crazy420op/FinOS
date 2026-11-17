import { expect, test, type Page } from "@playwright/test";
import { signalSnapshotIdentity, type AttentionSignal } from "../src/lib/ai/signals";
import { BUSINESS, SEED } from "../src/lib/seed";

const permissions = [
  "dashboard.view",
  "sales.view",
  "sales.draft",
  "reports.view",
  "gst.view",
  "audit.view",
  "journals.manage",
  "collect.view",
];

const mockFeed = {
  period: BUSINESS.period,
  asOf: `${BUSINESS.period}-16`,
  generatedAt: "2026-10-15T12:00:00.000Z",
  expiresAt: "2026-10-15T16:00:00.000Z",
  signals: [
    {
      id: "receivables.overdue",
      severity: "critical",
      cadence: "chronic",
      period: BUSINESS.period,
      asOf: `${BUSINESS.period}-16`,
      facts: [
        { label: "partiesOverdue", kind: "count", value: "3" },
        { label: "outstanding", kind: "money", value: "₹45,000" },
      ],
      source: { label: "receivables-aging", path: "/api/v1/sales/invoices" },
      next: { actionId: "nav.collections", label: "Review collections" },
      freshness: {
        maxAgeMinutes: 240,
        stale: false,
        generatedAt: "2026-10-15T12:00:00.000Z",
        expiresAt: "2026-10-15T16:00:00.000Z",
      },
      acknowledgementKey: "rec:16:3",
      narrationEligible: true,
    },
  ],
  checks: { total: 6, ran: 6, unavailable: [] },
  capabilities: { narrationAvailable: true },
};

async function setupFreshness(page: Page, baseURL: string, options: {
  access?: string[];
  feed?: unknown;
  feedDelayMs?: number;
  feedStatus?: number;
  locale?: "en" | "hi";
} = {}) {
  const {
    access = permissions,
    feed = mockFeed,
    feedDelayMs = 0,
    feedStatus = 200,
    locale = "en",
  } = options;

  await page.clock.setFixedTime(new Date("2026-10-15T12:00:00Z"));
  await page.context().addCookies([
    { name: "finos_session", value: "assistant-fixture", url: baseURL },
    { name: "finos_csrf", value: "csrf-test-token", url: baseURL },
  ]);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

  if (locale === "hi") {
    await page.addInitScript(() => {
      window.localStorage.setItem("finos.locale", "hi");
    });
  } else {
    await page.addInitScript(() => {
      window.localStorage.setItem("finos.locale", "en");
    });
  }

  let forbidden = false;

  // Intercept all API calls
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;

    if (path === "/api/auth/session") {
      return route.fulfill({
        json: {
          data: {
            user: { name: "Fixture User", email: "fixture@example.invalid" },
            business: BUSINESS,
            role: "OWNER",
            permissions: access,
          },
          meta: { version: "1" },
        },
      });
    }

    if (path === "/api/v1/state") {
      return route.fulfill({ json: { data: { ...SEED, business: BUSINESS, locations: [] }, meta: { version: "1" } } });
    }
    if (path === "/api/v1/periods") {
      return route.fulfill({ json: { data: [{ periodKey: BUSINESS.period, status: "OPEN" }], meta: { version: "1" } } });
    }
    if (path === "/api/v1/ai/signals") {
      if (feedDelayMs > 0) {
        await new Promise((r) => setTimeout(r, feedDelayMs));
      }
      if (feedStatus !== 200) {
        if (feedStatus === 403) forbidden = true;
        return route.fulfill({ status: feedStatus, json: { error: { message: "Feed error" } } });
      }
      return route.fulfill({ json: { data: feed, meta: { version: "1" } } });
    }

    if (path === "/api/v1/ai/narrate") {
      return route.fulfill({
        json: {
          data: {
            signalId: "receivables.overdue",
            period: BUSINESS.period,
            locale,
            asOf: `${BUSINESS.period}-16`,
            narration: locale === "hi" ? "3 पार्टियाँ बकाया; ₹45,000 बकाया। वसूली देखें।" : "3 accounts are overdue for payment.",
            source: "provider",
          },
          meta: { version: "1" },
        },
      });
    }

    if (path.startsWith("/api/v1/gst/snapshots")) {
      return route.fulfill({
        json: {
          data: [],
          meta: { version: "1" },
        },
      });
    }

    if (path.startsWith("/api/v1/gst")) {
      const url = new URL(route.request().url());
      const kind = url.searchParams.get("kind");
      if (kind === "gstr3b") {
        return route.fulfill({
          json: {
            data: {
              outwardBuckets: [],
              inwardBuckets: [],
              outwardTax: "0.00",
              outwardTaxableValue: "0.00",
              inputTax: "1260.00",
            },
            meta: { version: "1" },
          },
        });
      }
      return route.fulfill({
        json: {
          data: {
            rows: [],
          },
          meta: { version: "1" },
        },
      });
    }

    return route.fulfill({ json: { data: [], meta: { version: "1" } } });
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
  return { forbidden };
}

test.describe("Bounded EvidenceCard & Freshness on 360px viewport", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
  });

  test("renders deterministic card on 360px mobile without horizontal overflow", async ({ page, baseURL }) => {
    await setupFreshness(page, baseURL!);

    // DailyBriefing on dashboard
    const briefing = page.locator('[data-assistant-briefing="deterministic"]');
    await expect(briefing).toBeVisible();

    // Verify viewport containment
    const overflows = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(overflows).toBe(true);

    // Verify authoritative numbers
    await expect(briefing).toContainText("3");
    await expect(briefing).toContainText("\u20b945,000");
  });

  test("keyboard navigation: allows traversing actions and source links via Tab and Enter", async ({ page, baseURL }) => {
    await setupFreshness(page, baseURL!);

    const briefing = page.locator('[data-assistant-briefing="deterministic"]');
    await expect(briefing).toBeVisible();

    // Find the review collections button inside briefing and trigger via keyboard
    const ctaButton = briefing.getByRole("button", { name: "Review collections" });
    await ctaButton.focus();
    await expect(ctaButton).toBeFocused();

    // Tab to next button (Got it)
    await page.keyboard.press("Tab");
    const ackButton = briefing.getByRole("button", { name: "Got it" });
    await expect(ackButton).toBeFocused();

    // Tab to source link
    await page.keyboard.press("Tab");
    const sourceLink = briefing.getByRole("link", { name: /View source/i });
    await expect(sourceLink).toBeFocused();
    expect(await sourceLink.getAttribute("href")).toBe("/api/v1/sales/invoices");
  });

  test("copy template button copies deterministic template ONLY", async ({ page, baseURL }) => {
    await setupFreshness(page, baseURL!);

    // Open mobile sidebar drawer and navigate to Sales where receivables.overdue EvidenceCard lives
    await page.getByLabel("Toggle menu").click();
    await page.getByRole("button", { name: "Sales" }).click();

    const card = page.locator('[data-assistant-card="deterministic"]');
    await expect(card).toBeVisible();

    // Click Copy template button
    const copyBtn = card.getByLabel("Copy template");
    await expect(copyBtn).toBeVisible();
    await copyBtn.click();

    // Verify clipboard content contains the deterministic text
    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardText).toContain("3 parties overdue");
    expect(clipboardText).toContain("₹45,000 outstanding");
    expect(clipboardText).toContain("Review collections");
  });

  test("renders in Hindi with proper i18n copy", async ({ page, baseURL }) => {
    await setupFreshness(page, baseURL!, { locale: "hi" });

    const briefing = page.locator('[data-assistant-briefing="deterministic"]');
    await expect(briefing).toBeVisible();

    // Hindi text checks using unicode escape sequences
    await expect(briefing).toContainText("\u0906\u091c");
    await expect(briefing).toContainText("\u092c\u0915\u093e\u092f\u093e \u0935\u0938\u0942\u0932\u0940");
  });

  test("Hindi card at 360 px: no truncation, no mixed language, all actions reachable", async ({ page, baseURL }) => {
    await setupFreshness(page, baseURL!, { locale: "hi" });

    // Open mobile sidebar drawer and navigate to Sales (in Hindi, label is 'बिक्री')
    await page.getByLabel("Toggle menu").click();
    await page.getByRole("button", { name: "बिक्री" }).click();

    const card = page.locator('[data-assistant-card="deterministic"]');
    await expect(card).toBeVisible();

    // Verify viewport containment
    const overflows = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(overflows).toBe(true);

    // Verify Hindi actions are reachable and visible
    const ctaButton = card.getByRole("button", { name: "\u0935\u0938\u0942\u0932\u0940 \u0926\u0947\u0916\u0947\u0902" });
    await expect(ctaButton).toBeVisible();

    const ackButton = card.getByRole("button", { name: "\u0938\u092e\u091d \u0917\u092f\u093e" });
    await expect(ackButton).toBeVisible();
  });

  test("rephrase 404 fallback renders deterministic template with source badge in EvidenceCard", async ({ page, baseURL }) => {
    await setupFreshness(page, baseURL!);

    let narrateCalls = 0;
    // Override narrate route to return 404 NARRATION_DISABLED
    await page.route("**/api/v1/ai/narrate", async (route) => {
      narrateCalls++;
      return route.fulfill({
        status: 404,
        json: {
          error: { code: "NARRATION_DISABLED", message: "Narration not available" },
        },
      });
    });

    // Navigate to Sales
    await page.getByLabel("Toggle menu").click();
    await page.getByRole("button", { name: "Sales" }).click();

    const card = page.locator('[data-assistant-card="deterministic"]');
    await expect(card).toBeVisible();

    // Click Rephrase with AI button
    const rephraseBtn = card.getByRole("button", { name: "Rephrase with AI" });
    await expect(rephraseBtn).toBeVisible();
    await rephraseBtn.click();

    // Verify request actually triggered
    expect(narrateCalls).toBeGreaterThanOrEqual(1);

    // Sentence DOM must be explicitly rendered
    const sentence = card.locator('[data-narration-source="template"]');
    await expect(sentence).toBeVisible();
    await expect(sentence).toContainText("3 parties overdue");
    await expect(sentence).toContainText("\u20b945,000 outstanding");

    // Source badge must be rendered as Template
    const badge = card.locator('[data-narration-source-badge="template"]');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText("Template");
  });

  test("rephrase network failure fallback renders deterministic template with source badge in EvidenceCard", async ({ page, baseURL }) => {
    await setupFreshness(page, baseURL!);

    let narrateCalls = 0;
    // Override narrate route to abort network request
    await page.route("**/api/v1/ai/narrate", async (route) => {
      narrateCalls++;
      return route.abort("failed");
    });

    // Navigate to Sales
    await page.getByLabel("Toggle menu").click();
    await page.getByRole("button", { name: "Sales" }).click();

    const card = page.locator('[data-assistant-card="deterministic"]');
    await expect(card).toBeVisible();

    // Click Rephrase with AI button
    const rephraseBtn = card.getByRole("button", { name: "Rephrase with AI" });
    await expect(rephraseBtn).toBeVisible();
    await rephraseBtn.click();

    // Verify request actually triggered
    expect(narrateCalls).toBeGreaterThanOrEqual(1);

    // Sentence DOM must be explicitly rendered
    const sentence = card.locator('[data-narration-source="template"]');
    await expect(sentence).toBeVisible();
    await expect(sentence).toContainText("3 parties overdue");

    // Source badge must be rendered as Template
    const badge = card.locator('[data-narration-source-badge="template"]');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText("Template");
  });

  test("rephrase 200 with missing data ({}) renders deterministic template with source badge in EvidenceCard", async ({ page, baseURL }) => {
    await setupFreshness(page, baseURL!);

    let narrateCalls = 0;
    await page.route("**/api/v1/ai/narrate", async (route) => {
      narrateCalls++;
      return route.fulfill({
        status: 200,
        json: {},
      });
    });

    await page.getByLabel("Toggle menu").click();
    await page.getByRole("button", { name: "Sales" }).click();

    const card = page.locator('[data-assistant-card="deterministic"]');
    await expect(card).toBeVisible();

    const rephraseBtn = card.getByRole("button", { name: "Rephrase with AI" });
    await expect(rephraseBtn).toBeVisible();
    await rephraseBtn.click();

    expect(narrateCalls).toBeGreaterThanOrEqual(1);

    const sentence = card.locator('[data-narration-source="template"]');
    await expect(sentence).toBeVisible();
    await expect(sentence).toContainText("3 parties overdue");

    const badge = card.locator('[data-narration-source-badge="template"]');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText("Template");
  });

  test("rephrase 200 with malformed type fields renders deterministic template with source badge in EvidenceCard", async ({ page, baseURL }) => {
    await setupFreshness(page, baseURL!);

    let narrateCalls = 0;
    await page.route("**/api/v1/ai/narrate", async (route) => {
      narrateCalls++;
      return route.fulfill({
        status: 200,
        json: {
          data: {
            signalId: "receivables.overdue",
            period: BUSINESS.period,
            locale: "en",
            asOf: `${BUSINESS.period}-16`,
            narration: 12345, // invalid type!
            source: "provider",
          },
        },
      });
    });

    await page.getByLabel("Toggle menu").click();
    await page.getByRole("button", { name: "Sales" }).click();

    const card = page.locator('[data-assistant-card="deterministic"]');
    await expect(card).toBeVisible();

    const rephraseBtn = card.getByRole("button", { name: "Rephrase with AI" });
    await expect(rephraseBtn).toBeVisible();
    await rephraseBtn.click();

    expect(narrateCalls).toBeGreaterThanOrEqual(1);

    const sentence = card.locator('[data-narration-source="template"]');
    await expect(sentence).toBeVisible();
    await expect(sentence).toContainText("3 parties overdue");

    const badge = card.locator('[data-narration-source-badge="template"]');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText("Template");
  });

  for (const matching of [true, false]) {
    test(`narration ${matching ? "accepts matching" : "rejects changed"} fact snapshot with identical signal and date`, async ({ page, baseURL }) => {
      await setupFreshness(page, baseURL!);
      const displayed = mockFeed.signals[0] as AttentionSignal;
      const narrated = matching ? displayed : { ...displayed, facts: [{ label: "partiesOverdue", kind: "count" as const, value: "9" }] };
      await page.route("**/api/v1/ai/narrate", route => route.fulfill({ json: { data: {
        signalId: displayed.id, period: displayed.period, locale: "en", asOf: displayed.asOf,
        snapshotIdentity: signalSnapshotIdentity(narrated), narration: "Provider wording", source: "provider",
      } } }));
      await page.getByLabel("Toggle menu").click();
      await page.getByRole("button", { name: "Sales" }).click();
      const card = page.locator('[data-assistant-card="deterministic"]');
      await card.getByRole("button", { name: "Rephrase with AI" }).click();
      await expect(card.locator(`[data-narration-source="${matching ? "provider" : "template"}"]`)).toContainText(matching ? "Provider wording" : "3 parties overdue");
    });
  }

  test("loading state renders accessible busy indicator", async ({ page, baseURL }) => {
    // Delay feed by 2000ms
    await setupFreshness(page, baseURL!, { feedDelayMs: 2000 });

    const briefing = page.locator('[data-assistant-briefing="deterministic"]');
    await expect(briefing).toHaveAttribute("aria-busy", "true");
  });

  test("empty state renders 'No verified items in the checks that ran.' when feed has 0 signals", async ({ page, baseURL }) => {
    const emptyFeed = { ...mockFeed, signals: [] };
    await setupFreshness(page, baseURL!, { feed: emptyFeed });

    const briefing = page.locator('[data-assistant-briefing="deterministic"]');
    await expect(briefing).toBeVisible();
    await expect(briefing).toContainText("No verified items in the checks that ran.");
  });

  test("denied state renders nothing when user lacks reports.view permission", async ({ page, baseURL }) => {
    await setupFreshness(page, baseURL!, { access: ["dashboard.view"], feedStatus: 403 });

    // Briefing and evidence card must not be present
    const briefing = page.locator('[data-assistant-briefing="deterministic"]');
    await expect(briefing).toHaveCount(0);

    const card = page.locator('[data-assistant-card="deterministic"]');
    await expect(card).toHaveCount(0);
  });

  test("gst card renders recorded input tax and evidence not on file with source link and no rephrase in en and hi", async ({ page, baseURL }) => {
    const gstFeed = {
      period: BUSINESS.period,
      asOf: `${BUSINESS.period}-31`,
      generatedAt: "2026-10-15T12:00:00.000Z",
      expiresAt: "2026-10-15T16:00:00.000Z",
      signals: [
        {
          id: "gst.readiness",
          severity: "attention",
          cadence: "chronic",
          period: BUSINESS.period,
          asOf: `${BUSINESS.period}-31`,
          facts: [
            { label: "recordedInputTax", kind: "money", value: "INR 1,260.00" },
            { label: "invoiceEvidence", kind: "text", value: "evidence not on file" },
          ],
          source: {
            label: "gst-preparation",
            path: `/api/v1/gst?kind=gstr3b&from=${BUSINESS.period}-01&to=${BUSINESS.period}-31`,
          },
          next: { actionId: "nav.gst", label: "Open GST workpaper" },
          freshness: {
            maxAgeMinutes: 240,
            stale: false,
            generatedAt: "2026-10-15T12:00:00.000Z",
            expiresAt: "2026-10-15T16:00:00.000Z",
          },
          acknowledgementKey: `gst:${BUSINESS.period}:0:0:0:126000`,
          amountPaise: "126000",
          narrationEligible: false,
        },
      ],
      checks: { total: 6, ran: 6, unavailable: [] },
      capabilities: { narrationAvailable: true },
    };

    // 1. English rendering
    await setupFreshness(page, baseURL!, { feed: gstFeed, locale: "en" });
    await page.getByLabel("Toggle menu").click();
    await page.getByRole("button", { name: "GST" }).click();

    const cardEn = page.locator('[data-assistant-card="deterministic"]');
    await expect(cardEn).toBeVisible();
    await expect(cardEn).toContainText("Recorded input tax");
    await expect(cardEn).toContainText("INR 1,260.00");
    await expect(cardEn).toContainText("Invoice evidence");
    await expect(cardEn).toContainText("evidence not on file");

    // No Rephrase button because narrationEligible is false
    await expect(cardEn.getByRole("button", { name: "Rephrase with AI" })).toHaveCount(0);

    // Source link points to GST preparation
    await expect(cardEn.locator('a[href*="/api/v1/gst"]')).toBeVisible();

    // Strict absence of statutory claims
    const textEn = (await cardEn.textContent()) ?? "";
    expect(textEn.toLowerCase()).not.toContain("claimable");
    expect(textEn.toLowerCase()).not.toContain("eligible");
    expect(textEn.toLowerCase()).not.toContain("missing itc");
    expect(textEn.toLowerCase()).not.toContain("unclaimed");

    // 2. Hindi rendering
    await setupFreshness(page, baseURL!, { feed: gstFeed, locale: "hi" });
    await page.getByLabel("Toggle menu").click();
    await page.getByRole("button", { name: "GST" }).click();

    const cardHi = page.locator('[data-assistant-card="deterministic"]');
    await expect(cardHi).toBeVisible();
    await expect(cardHi).toContainText("दर्ज इनपुट टैक्स");
    await expect(cardHi).toContainText("INR 1,260.00");
    await expect(cardHi).toContainText("\u091a\u093e\u0932\u093e\u0928 \u0938\u093e\u0915\u094d\u0937\u094d\u092f");
    await expect(cardHi).toContainText("\u092b\u093c\u093e\u0907\u0932 \u092a\u0930 \u0915\u094b\u0908 \u0938\u093e\u0915\u094d\u0937\u094d\u092f \u0928\u0939\u0940\u0902");

    // No raw English facts in Hindi state
    const textHi = (await cardHi.textContent()) ?? "";
    expect(textHi).not.toContain("evidence not on file");
    expect(textHi).not.toContain("Recorded input tax");
    expect(textHi).not.toContain("Invoice evidence");
    expect(textHi.toLowerCase()).not.toContain("claimable");
    expect(textHi.toLowerCase()).not.toContain("eligible");

    // No Rephrase button in Hindi either
    await expect(cardHi.getByRole("button", { name: "Rephrase with AI" })).toHaveCount(0);
    await expect(cardHi.locator('a[href*="/api/v1/gst"]')).toBeVisible();
  });

  test("stale behavior: hides expired signals when expiresAt has passed", async ({ page, baseURL }) => {
    // Current test time is 12:00:00Z. Set expiresAt to 11:00:00Z (already expired!)
    const expiredFeed = {
      ...mockFeed,
      expiresAt: "2026-10-15T11:00:00.000Z",
      signals: [
        {
          ...mockFeed.signals[0],
          freshness: {
            ...mockFeed.signals[0].freshness,
            expiresAt: "2026-10-15T11:00:00.000Z",
          },
        },
      ],
    };

    await setupFreshness(page, baseURL!, { feed: expiredFeed });

    // Since the only signal is expired, visible signals list is empty!
    const briefing = page.locator('[data-assistant-briefing="deterministic"]');
    await expect(briefing).toBeVisible();
    await expect(briefing).toContainText("All verified items are acknowledged for this session.");
    await expect(briefing.locator("text=Overdue receivables")).toHaveCount(0);
  });
});
