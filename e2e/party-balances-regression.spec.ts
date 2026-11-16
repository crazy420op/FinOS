import { expect, test, type Page } from "@playwright/test";
import { BUSINESS, SEED } from "../src/lib/seed";
import type { Bill, Invoice, Party, Receipt } from "../src/lib/types";

const CUSTOMER: Party = {
  ...SEED.parties[0],
  id: "ui-party-customer",
  name: "UI Balance Customer",
  type: "customer",
  openingReceivable: 10_000,
  openingPayable: 0,
};

const SUPPLIER: Party = {
  ...SEED.parties.find((party) => party.type === "supplier")!,
  id: "ui-party-supplier",
  name: "UI Balance Supplier",
  type: "supplier",
  openingReceivable: 0,
  openingPayable: 6_000,
};

const BOTH: Party = {
  ...SEED.parties.find((party) => party.type === "both")!,
  id: "ui-party-both",
  name: "UI Balance Both",
  type: "both",
  openingReceivable: 4_000,
  openingPayable: 1_000,
};

const CUSTOMER_INVOICE: Invoice = {
  id: "ui-balance-invoice-customer",
  number: "UI-BAL-C-001",
  partyId: CUSTOMER.id,
  partySnapshot: { name: CUSTOMER.name, placeOfSupply: CUSTOMER.placeOfSupply },
  date: "2026-11-01",
  dueDate: "2026-11-30",
  status: "posted",
  lines: [],
  taxable: 20_000,
  cgst: 0,
  sgst: 0,
  igst: 0,
  total: 20_000,
  allocated: 5_000,
  credited: 2_000,
  cogs: 0,
  isInterState: false,
  createdAt: "2026-11-01T00:00:00Z",
};

const BOTH_INVOICE: Invoice = {
  ...CUSTOMER_INVOICE,
  id: "ui-balance-invoice-both",
  number: "UI-BAL-B-001",
  partyId: BOTH.id,
  partySnapshot: { name: BOTH.name, placeOfSupply: BOTH.placeOfSupply },
  total: 10_000,
  allocated: 3_000,
  credited: 0,
};

const SUPPLIER_BILL: Bill = {
  id: "ui-balance-bill-supplier",
  number: "UI-BAL-S-001",
  partyId: SUPPLIER.id,
  partySnapshot: { name: SUPPLIER.name, placeOfSupply: SUPPLIER.placeOfSupply },
  date: "2026-11-01",
  status: "posted",
  lines: [],
  taxable: 30_000,
  cgst: 0,
  sgst: 0,
  igst: 0,
  total: 30_000,
  allocated: 10_000,
  returned: 5_000,
  createdAt: "2026-11-01T00:00:00Z",
};

const BOTH_BILL: Bill = {
  ...SUPPLIER_BILL,
  id: "ui-balance-bill-both",
  number: "UI-BAL-B-002",
  partyId: BOTH.id,
  partySnapshot: { name: BOTH.name, placeOfSupply: BOTH.placeOfSupply },
  total: 9_000,
  allocated: 0,
  returned: 0,
};

const UNALLOCATED_ADVANCE: Receipt = {
  id: "ui-balance-advance",
  number: "UI-ADV-001",
  partyId: CUSTOMER.id,
  invoiceIds: [],
  date: "2026-11-02",
  amount: 3_000,
  method: "bank",
  status: "verified",
  allocated: 0,
  createdAt: "2026-11-02T00:00:00Z",
};

function workspaceSnapshot() {
  return {
    ...SEED,
    business: BUSINESS,
    parties: [CUSTOMER, SUPPLIER, BOTH],
    invoices: [CUSTOMER_INVOICE, BOTH_INVOICE],
    bills: [SUPPLIER_BILL, BOTH_BILL],
    receipts: [UNALLOCATED_ADVANCE],
    payments: [],
    locations: [],
  };
}

/** All APIs are isolated fixtures. POST requests fail closed; no books are changed. */
async function setup(page: Page, baseURL: string) {
  let snapshot = workspaceSnapshot();
  let failNextStateRefresh = false;
  const diagnostics = { pageErrors: [] as string[], consoleErrors: [] as string[] };
  page.on("pageerror", (error) => diagnostics.pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") diagnostics.consoleErrors.push(message.text());
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.context().addCookies([{ name: "finos_session", value: "party-balances-ui-test", url: baseURL }]);
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET") {
      // Intercept the fake command and force the app's existing refresh recovery UI.
      if (request.method() === "POST" && path === "/api/v1/invoices") {
        failNextStateRefresh = true;
        return route.fulfill({ json: { data: { invoice: { number: "UI-FAKE-001", partySnapshot: { name: CUSTOMER.name }, total: 10_000 } }, meta: { version: "2" } } });
      }
      return route.abort();
    }
    if (path === "/api/v1/state") {
      if (failNextStateRefresh) {
        failNextStateRefresh = false;
        // A malformed JSON response exercises the refresh error path without
        // producing a browser-level failed-resource console error.
        return route.fulfill({ contentType: "application/json", body: "not-json" });
      }
      return route.fulfill({
        json: {
          data: snapshot,
          meta: { version: "1" },
        },
      });
    }
    if (path === "/api/auth/session") {
      return route.fulfill({ json: {
        user: { name: "Test Owner", email: "test@example.invalid" },
        business: BUSINESS,
        role: "OWNER",
        permissions: ["dashboard.view", "parties.manage"],
      } });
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
      return route.fulfill({
        json: { data: { recorded: true }, meta: { version: "1" } },
      });
    }
    return route.fulfill({ status: 404, json: { error: { message: "Unmocked party balance UI endpoint" } } });
  });

  await page.goto("/");
  await page.getByRole("heading", { name: BUSINESS.name, exact: true }).waitFor();
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Parties", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Parties", exact: true })).toBeVisible();
  return {
    diagnostics,
    setSnapshot: (next: ReturnType<typeof workspaceSnapshot>) => { snapshot = next; },
  };
}

test("party balances show signed document effects, type tabs, search, and detail rows", async ({ page, baseURL }) => {
  const { diagnostics } = await setup(page, baseURL!);

  // Customer: 10,000 opening + 20,000 invoice - 5,000 allocation - 2,000 credit - 3,000 advance.
  // Both: 4,000 opening + 10,000 invoice - 3,000 allocation.
  // Supplier: 6,000 opening + 30,000 bill - 10,000 allocation - 5,000 return.
  // Both payable: 1,000 opening + 9,000 bill.
  await expect(page.getByText("₹310.00", { exact: true }).first()).toBeVisible(); // total receivable: 31,000 paise
  await expect(page.getByText("₹310.00", { exact: true })).toHaveCount(2); // receivable and payable summaries

  const customerRow = page.getByRole("row", { name: /UI Balance Customer/ });
  await expect(customerRow).toContainText("₹200.00");
  await expect(page.getByRole("row", { name: /UI Balance Supplier/ })).toContainText("₹210.00");
  const bothRow = page.getByRole("row", { name: /UI Balance Both/ });
  await expect(bothRow).toContainText("₹110.00");
  await expect(bothRow).toContainText("₹100.00");

  await page.getByRole("tab", { name: /Customers/ }).click();
  await expect(customerRow).toBeVisible();
  await expect(bothRow).toBeVisible();
  await expect(page.getByRole("row", { name: /UI Balance Supplier/ })).toHaveCount(0);

  await page.getByRole("tab", { name: /Suppliers/ }).click();
  await expect(page.getByRole("row", { name: /UI Balance Supplier/ })).toBeVisible();
  await expect(bothRow).toBeVisible();
  await expect(customerRow).toHaveCount(0);

  const search = page.getByRole("textbox", { name: "Search parties" });
  await search.fill("Balance Both");
  await expect(bothRow).toBeVisible();
  await expect(page.getByRole("row", { name: /UI Balance Supplier/ })).toHaveCount(0);
  await search.fill("");

  await bothRow.click();
  await expect(page.getByRole("heading", { name: "UI Balance Both", exact: true })).toBeVisible();
  await expect(page.getByText("UI-BAL-B-001", { exact: true })).toBeVisible();
  await expect(page.getByText("UI-BAL-B-002", { exact: true })).toBeVisible();
  await expect(page.getByText("₹70.00 due", { exact: true })).toBeVisible();
  await expect(page.getByText("₹90.00 due", { exact: true })).toBeVisible();
  expect(diagnostics.pageErrors).toEqual([]);
  expect(diagnostics.consoleErrors).toEqual([]);
});

test("party balances refresh in place after an intercepted workspace refresh", async ({ page, baseURL }, testInfo) => {
  const { diagnostics, setSnapshot } = await setup(page, baseURL!);
  await expect(page.getByText("₹310.00", { exact: true })).toHaveCount(2);

  // Drive the existing recovery UI. The command and refresh are fixture-only.
  await page.getByRole("button", { name: "New record", exact: true }).click();
  await page.getByRole("menuitem", { name: "New invoice", exact: true }).click();
  await page.getByRole("dialog", { name: "New invoice", exact: true }).getByRole("button", { name: "Post invoice", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh workspace", exact: true })).toBeVisible();

  setSnapshot({
    ...workspaceSnapshot(),
    parties: [{ ...CUSTOMER, openingReceivable: 11_000 }, SUPPLIER, BOTH],
    invoices: [{ ...CUSTOMER_INVOICE, allocated: 7_000, credited: 3_000 }, BOTH_INVOICE],
    bills: [{ ...SUPPLIER_BILL, allocated: 11_000, returned: 6_000 }, BOTH_BILL],
    receipts: [{ ...UNALLOCATED_ADVANCE, amount: 3_500 }],
  });

  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Parties", exact: true }).click();
  // Parties mounts on the old snapshot. Refresh below replaces each changed
  // collection while this component remains mounted.
  await expect(page.getByRole("row", { name: /UI Balance Customer/ })).toContainText("₹200.00");
  await page.getByRole("button", { name: "Refresh workspace", exact: true }).click();

  await expect(page.getByRole("button", { name: "Refresh workspace", exact: true })).toBeHidden();
  await expect(page.getByText("₹285.00", { exact: true })).toBeVisible();
  await expect(page.getByText("₹290.00", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: /UI Balance Customer/ })).toContainText("₹175.00");
  await expect(page.getByRole("row", { name: /UI Balance Supplier/ })).toContainText("₹190.00");

  await page.getByRole("row", { name: /UI Balance Customer/ }).click();
  await expect(page.getByRole("heading", { name: "UI Balance Customer", exact: true })).toBeVisible();
  await expect(page.getByText("₹100.00 due", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("party-balances-mounted-refresh.png"), fullPage: true });
  expect(diagnostics.pageErrors).toEqual([]);
  expect(diagnostics.consoleErrors).toEqual([]);
});
