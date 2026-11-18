import { expect, test, type Page } from "@playwright/test";
import { BUSINESS, SEED } from "../src/lib/seed";
import type { Invoice } from "../src/lib/types";

const invoice: Invoice = {
  id: "ui-invoice", number: "TEST-PDF-001", partyId: SEED.parties[0].id,
  partySnapshot: { name: SEED.parties[0].name, placeOfSupply: "27-Maharashtra" },
  date: "2026-10-10", dueDate: "2026-10-20", status: "posted", lines: [{
    itemId: SEED.items[0].id, description: "UI fixture item", hsn: "9999", qty: 1,
    rate: 10000, taxRate: 18, taxable: 10000, cgst: 900, sgst: 900, igst: 0, total: 11800,
  }],
  taxable: 10000, cgst: 900, sgst: 900, igst: 0, total: 11800, allocated: 0,
  cogs: 5000, isInterState: false, createdAt: "2026-10-10T12:00:00Z",
};

// UI boundary tests only: no real authentication, posting or provider calls.
async function setup(page: Page, baseURL: string, permissions: string[], invoices: Invoice[] = [invoice]) {
  await page.clock.setFixedTime(new Date("2026-10-15T12:00:00Z"));
  await page.context().addCookies([{ name: "finos_session", value: "job-ui-test", url: baseURL }]);
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    if (route.request().method() !== "GET") return route.abort();
    let data: unknown;
    if (url.pathname === "/api/v1/state") data = { ...SEED, invoices, business: BUSINESS, locations: [] };
    else if (url.pathname === "/api/auth/session") data = { user: { name: "Test User" }, business: BUSINESS, role: permissions.length === 1 ? "SUPPORT" : "OWNER", permissions };
    else if (url.pathname === "/api/v1/periods") data = [{ periodKey: BUSINESS.period, status: "OPEN" }];
    else if (url.pathname === "/api/v1/gst/snapshots") data = [];
    else if (url.pathname === "/api/v1/gst") data = {
      businessId: BUSINESS.id, from: "2026-10-01", to: "2026-10-31", rows: [], buckets: [],
      taxableValue: "0.00", taxAmount: "0.00", outwardTaxableValue: "0.00", outwardTax: "0.00",
      inputTaxableValue: "0.00", inputTax: "0.00", netTaxPayable: "0.00", outwardBuckets: [], inputBuckets: [], netBuckets: [],
      reconciliation: { balanced: true, outputTaxWorkpaper: "0.00", outputTaxLedger: "0.00", outputVariance: "0.00", inputTaxWorkpaper: "0.00", inputTaxLedger: "0.00", inputVariance: "0.00" }, limitations: [],
    };
    else return route.fulfill({ status: 404, json: { error: { message: "Unmocked UI test endpoint" } } });
    return route.fulfill({ json: { data, meta: { version: "1" } } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
}

async function navigate(page: Page, name: string) {
  await page.getByRole("button", { name: "Toggle menu" }).click();
  await page.getByRole("dialog", { name: "Workspace navigation" }).getByRole("button", { name, exact: true }).click();
}

test("PDF queue shows a private download without mobile document overflow", async ({ page, baseURL }) => {
  await setup(page, baseURL!, ["sales.draft", "sales.view"]);
  let queued = 0;
  const jobId = "8d36742e-37a6-472d-a34a-ac803f3285cf";
  await page.route("**/api/v1/jobs", async route => {
    expect(route.request().postDataJSON().kind).toBe("INVOICE_PDF"); queued++;
    return route.fulfill({ status: 202, json: { data: { jobId, kind: "INVOICE_PDF", status: "queued" }, meta: { version: "2" } } });
  });
  await page.route(`**/api/v1/jobs/${jobId}`, route => route.fulfill({ json: { data: { id: jobId, businessId: BUSINESS.id, kind: "INVOICE_PDF", status: "completed", attempts: 1, maxAttempts: 5, artifactAvailable: true } } }));
  await navigate(page, "Sales");
  await page.getByText(invoice.number, { exact: true }).click();
  await page.getByRole("button", { name: "Prepare PDF in background", exact: true }).click();
  await expect(page.locator(`a[href="/api/v1/jobs/${jobId}/artifact"]`)).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Download generated PDF" })).toHaveAttribute("href", `/api/v1/jobs/${jobId}/artifact`);
  expect(queued).toBe(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Refresh job status" }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("read-only users do not see PDF mutation controls", async ({ page, baseURL }) => {
  await setup(page, baseURL!, ["sales.view"]);
  await navigate(page, "Sales");
  await page.getByText(invoice.number, { exact: true }).click();
  await expect(page.getByText("An owner, accountant or staff member can prepare invoice PDFs.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Prepare PDF in background", exact: true })).toHaveCount(0);
});

test("test IRNs stay unavailable in production and never become legal invoice artifacts", async ({ page, baseURL }) => {
  await setup(page, baseURL!, ["sales.view", "sales.post"]);
  await page.route("**/api/v1/einvoice", route => route.fulfill({ json: {
    data: { ok: true, environment: "SIMULATION", irn: "a".repeat(64), ackNo: 123456, ackDt: "2026-10-15T12:00:00Z" },
    meta: { version: "1" },
  } }));
  await navigate(page, "Sales");
  await page.getByText(invoice.number, { exact: true }).click();
  if (process.env.FINOS_TEST_PRODUCTION === "1") {
    await expect(page.getByRole("button", { name: "Generate test IRN", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "E-invoice PDF", exact: true })).toHaveCount(0);
    return;
  }
  await page.getByRole("button", { name: "Generate test IRN", exact: true }).click();
  await expect(page.getByText("Test IRN generated", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Notifications (F8)").getByText(/Simulation only\. This is not a legal e-invoice/)).toBeVisible();
  await expect(page.getByRole("button", { name: "E-invoice PDF", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Generate test IRN", exact: true })).toBeVisible();
});

test("GST queue sends the calendar period without automatic review or filing", async ({ page, baseURL }) => {
  await setup(page, baseURL!, ["gst.prepare", "gst.view"]);
  const jobId = "52b1477f-8fac-4b69-92e7-9648862a8325";
  await page.route("**/api/v1/jobs", async route => {
    expect(route.request().postDataJSON()).toEqual({ kind: "GST_SNAPSHOT", snapshotKind: "GSTR3B", from: "2026-10-01", to: "2026-10-31" });
    return route.fulfill({ status: 202, json: { data: { jobId, kind: "GST_SNAPSHOT", status: "queued" }, meta: { version: "2" } } });
  });
  await page.route(`**/api/v1/jobs/${jobId}`, route => route.fulfill({ json: { data: { id: jobId, businessId: BUSINESS.id, kind: "GST_SNAPSHOT", status: "completed", attempts: 1, maxAttempts: 5, artifactAvailable: true } } }));
  await navigate(page, "GST");
  await page.getByRole("tab", { name: "Snapshots", exact: true }).click();
  await page.getByRole("button", { name: "Queue snapshot", exact: true }).click();
  await expect(page.locator(`a[href="/api/v1/jobs/${jobId}/artifact"]`)).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Download snapshot JSON" })).toHaveAttribute("href", `/api/v1/jobs/${jobId}/artifact`);
  await expect(page.getByText("Prepared workpaper; not reviewed or filed.").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const canPrepare of [false, true]) {
  test(`GST snapshot review ${canPrepare ? "is available to preparers" : "is read-only for support"}`, async ({ page, baseURL }) => {
    await setup(page, baseURL!, canPrepare ? ["gst.view", "gst.prepare"] : ["gst.view"]);
    await page.route("**/api/v1/gst/snapshots**", route => route.fulfill({ json: { data: [{
      id: "gst-ui-prepared", kind: "GSTR3B", periodKey: BUSINESS.period,
      from: "2026-10-01", to: "2026-10-31", status: "PREPARED", generatedAt: "2026-10-15T12:00:00Z",
      taxableValue: "100.00", taxAmount: "18.00", netTaxPayable: "18.00", buckets: [], documentIds: [],
    }] } }));
    let reviewRequests = 0;
    page.on("request", request => { if (request.method() === "POST" && request.url().includes("/review")) reviewRequests++; });
    await navigate(page, "GST");
    await page.getByRole("tab", { name: "Snapshots", exact: true }).click();
    await expect(page.getByText("gst-ui-prepared", { exact: true })).toBeVisible();
    const review = page.getByRole("button", { name: "Review", exact: true });
    if (canPrepare) await expect(review).toBeEnabled();
    else {
      await expect(review).toHaveCount(0);
      await expect(page.getByText("An owner or accountant can review GST workpapers.", { exact: true })).toBeVisible();
    }
    expect(reviewRequests).toBe(0);
  });
}

test("job polling binds its tenant and rejects another business's status", async ({ page, baseURL }) => {
  await setup(page, baseURL!, ["sales.view"]);
  const jobId = "6a8f927e-82ab-49e5-9428-b505a4bc111b";
  await page.evaluate(({ businessId, jobId }) => sessionStorage.setItem(`finos_last_job:${businessId}:INVOICE_PDF`, jobId), { businessId: BUSINESS.id, jobId });
  await page.route(`**/api/v1/jobs/${jobId}`, route => {
    expect(route.request().headers()["x-business-id"]).toBe(BUSINESS.id);
    return route.fulfill({ json: { data: { id: jobId, businessId: "other-business", kind: "INVOICE_PDF", status: "completed", attempts: 1, maxAttempts: 5, artifactAvailable: true } } });
  });
  await navigate(page, "Sales");
  await expect(page.getByText("The returned job does not belong to this business.", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Download generated PDF" })).toHaveCount(0);
});

test("Collections offers reminders only for posted outstanding invoices", async ({ page, baseURL }) => {
  const unposted = (["draft", "validated", "cancelled"] as const).map(status => ({ ...invoice, id: `ui-${status}`, number: `UNPOSTED-${status}`, status }));
  await setup(page, baseURL!, ["collect.view", "collect.record"], [invoice, ...unposted]);
  await navigate(page, "Collections");
  await expect(page.getByText(invoice.number, { exact: true })).toBeVisible();
  for (const inv of unposted) await expect(page.getByText(inv.number, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Queue reminder", exact: true })).toHaveCount(1);
});
