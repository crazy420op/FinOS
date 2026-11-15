import { test, expect, type Page, type BrowserContext, type Locator } from "@playwright/test";
import { BUSINESS, SEED, ACCOUNTS, PARTIES, ITEMS } from "../src/lib/seed";
import type { Invoice, Bill, Receipt, Journal, StockMovement } from "../src/lib/types";
import type { PersistedPayload } from "../src/lib/store";
import path from "node:path";
import fs from "node:fs";

const EVIDENCE_DIR = path.resolve(process.cwd(), "docs/review/evidence");

fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Synthetic workspaces. Routes below replace every API read; nothing is posted
// to the developer database and no real financial mutation is performed.
// Amounts are integer paise. Chart data is rupees (paise / 100), including
// fractions, so the tax fixture deliberately keeps a half-rupee CGST.
// ---------------------------------------------------------------------------

const PARTY = PARTIES[0];
const ITEM = ITEMS[0];

function makeInvoice(
  overrides: Partial<Invoice> & Pick<Invoice, "id" | "number" | "date">,
): Invoice {
  return {
    partyId: PARTY.id,
    partySnapshot: {
      name: PARTY.name,
      gstin: PARTY.gstin,
      placeOfSupply: PARTY.placeOfSupply,
    },
    status: "posted",
    lines: [],
    taxable: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    total: 0,
    allocated: 0,
    credited: 0,
    cogs: 0,
    isInterState: false,
    createdAt: `${overrides.date}T09:00:00Z`,
    ...overrides,
  };
}

const INVOICES: Invoice[] = [
  makeInvoice({
    id: "inv-001",
    number: "INV-2026-001",
    date: "2026-10-05",
    dueDate: "2026-10-25",
    lines: [
      {
        itemId: ITEM.id,
        description: "Chakki Atta 10kg",
        hsn: "1101",
        qty: 100,
        rate: 42_000,
        taxRate: 5,
        taxable: 42_000_00,
        cgst: 1_050_00,
        sgst: 1_050_00,
        igst: 0,
        total: 44_100_00,
      },
    ],
    taxable: 42_000_00,
    cgst: 1_050_00,
    sgst: 1_050_00,
    total: 44_100_00,
    allocated: 20_000_00,
    cogs: 35_000_00,
  }),
  makeInvoice({
    id: "inv-002",
    number: "INV-2026-002",
    date: "2026-10-10",
    dueDate: "2026-10-20",
    lines: [
      {
        itemId: ITEM.id,
        description: "Chakki Atta 10kg",
        hsn: "1101",
        qty: 40,
        rate: 1_980_00,
        taxRate: 5,
        taxable: 79_200_00,
        cgst: 0,
        sgst: 0,
        igst: 3_960_00,
        total: 83_160_00,
      },
    ],
    taxable: 79_200_00,
    igst: 3_960_00,
    total: 83_160_00,
    cogs: 70_000_00,
    isInterState: true,
  }),
  makeInvoice({
    id: "inv-003",
    number: "INV-2026-003",
    date: "2026-10-12",
    dueDate: "2026-11-12",
    lines: [
      {
        itemId: ITEM.id,
        description: "Chakki Atta 10kg",
        hsn: "1101",
        qty: 30,
        rate: 2_350_00,
        taxRate: 5,
        taxable: 70_500_00,
        cgst: 1_762_50,
        sgst: 1_762_50,
        igst: 0,
        total: 74_025_00,
      },
    ],
    taxable: 70_500_00,
    cgst: 1_762_50,
    sgst: 1_762_50,
    total: 74_025_00,
    cogs: 65_400_00,
  }),
  makeInvoice({
    id: "inv-004",
    number: "INV-2026-004",
    date: "2026-07-01",
    dueDate: "2026-07-31",
    taxable: 31_500_00,
    total: 31_500_00,
    cogs: 25_000_00,
  }),
  makeInvoice({
    id: "inv-005",
    number: "INV-2026-005",
    date: "2026-05-01",
    dueDate: "2026-05-31",
    taxable: 15_750_00,
    total: 15_750_00,
    cogs: 12_000_00,
    isInterState: true,
  }),
];

const BILLS: Bill[] = [
  {
    id: "bill-001",
    number: "BILL-2026-001",
    partyId: PARTIES[2].id,
    partySnapshot: { name: PARTIES[2].name, placeOfSupply: PARTIES[2].placeOfSupply },
    date: "2026-10-04",
    status: "posted",
    lines: [],
    taxable: 35_000_00,
    cgst: 875_00,
    sgst: 875_00,
    igst: 0,
    total: 36_750_00,
    allocated: 36_750_00,
    createdAt: "2026-10-04T10:00:00Z",
  },
];

const RECEIPTS: Receipt[] = [
  {
    id: "rct-001",
    number: "RCT-2026-001",
    partyId: PARTY.id,
    invoiceIds: ["inv-001"],
    date: "2026-10-08",
    amount: 20_000_00,
    method: "bank",
    status: "verified",
    allocated: 20_000_00,
    createdAt: "2026-10-08T15:00:00Z",
  },
];

const JOURNALS: Journal[] = [
  {
    id: "j-001",
    number: "JRN-2026-001",
    date: "2026-10-05",
    source: "INVOICE.post",
    description: "Post invoice INV-2026-001 to Parekh Distributors",
    lines: [
      { accountCode: "1300", debit: 44_100_00, credit: 0 },
      { accountCode: "4000", debit: 0, credit: 42_000_00 },
      { accountCode: "2200", debit: 0, credit: 1_050_00 },
      { accountCode: "2201", debit: 0, credit: 1_050_00 },
    ],
    postedAt: "2026-10-05T09:00:00Z",
  },
  {
    id: "j-002",
    number: "JRN-2026-002",
    date: "2026-10-08",
    source: "RECEIPT.record",
    description: "Receipt RCT-2026-001 from Parekh Distributors (HDFC)",
    lines: [
      { accountCode: "1100", debit: 20_000_00, credit: 0 },
      { accountCode: "1300", debit: 0, credit: 20_000_00 },
    ],
    postedAt: "2026-10-08T15:00:00Z",
  },
  {
    id: "j-003",
    number: "JRN-2026-003",
    date: "2026-10-10",
    source: "INVOICE.post",
    description: "Post interstate invoice INV-2026-002 to Surat Textiles",
    lines: [
      { accountCode: "1300", debit: 83_160_00, credit: 0 },
      { accountCode: "4000", debit: 0, credit: 79_200_00 },
      { accountCode: "2202", debit: 0, credit: 3_960_00 },
    ],
    postedAt: "2026-10-10T11:00:00Z",
  },
];

const STOCK_MOVEMENTS: StockMovement[] = [
  {
    id: "sm-001",
    itemId: ITEM.id,
    date: "2026-10-05",
    type: "sale",
    qty: -20,
    rate: 350_00,
    value: 7_000_00,
    refType: "invoice",
    refId: "inv-001",
    runningQty: 50,
    runningValue: 180_000_00,
  },
];

function workspace(overrides: Partial<PersistedPayload>): PersistedPayload {
  return {
    ...SEED,
    business: BUSINESS,
    accounts: ACCOUNTS,
    parties: PARTIES,
    items: ITEMS,
    locations: [],
    invoices: [],
    bills: [],
    receipts: [],
    payments: [],
    journals: [],
    stockMovements: [],
    ...overrides,
  };
}

const POPULATED_WORKSPACE = workspace({
  invoices: INVOICES,
  bills: BILLS,
  receipts: RECEIPTS,
  journals: JOURNALS,
  stockMovements: STOCK_MOVEMENTS,
});

const EMPTY_WORKSPACE = workspace({});

// A single sub-rupee invoice proves chart inputs keep paise fractions instead of
// rounding to zero and incorrectly rendering every empty state.
const TINY_WORKSPACE = workspace({
  invoices: [
    makeInvoice({
      id: "inv-tiny",
      number: "INV-2026-900",
      date: "2026-10-05",
      dueDate: "2026-10-25",
      lines: [
        {
          itemId: ITEM.id,
          description: "Sample sachet",
          hsn: "9999",
          qty: 1,
          rate: 49,
          taxRate: 5,
          taxable: 49,
          cgst: 1,
          sgst: 1,
          igst: 0,
          total: 51,
        },
      ],
      taxable: 49,
      cgst: 1,
      sgst: 1,
      total: 51,
    }),
  ],
});

async function setupWorkspace(
  context: BrowserContext,
  page: Page,
  baseURL: string,
  payload: PersistedPayload,
): Promise<void> {
  await page.clock.setFixedTime(new Date("2026-10-15T12:00:00Z"));
  await context.addCookies([{ name: "finos_session", value: "ui-test-only", url: baseURL }]);
  await page.route("**/api/**", async (route) => {
    if (route.request().method() !== "GET") return route.abort();
    const pathname = new URL(route.request().url()).pathname;
    const data =
      pathname === "/api/v1/state"
        ? payload
        : pathname === "/api/auth/session"
          ? { user: { name: "Test Owner", email: "test@example.invalid" }, role: "OWNER" }
          : pathname === "/api/v1/periods"
            ? [{ periodKey: BUSINESS.period, status: "OPEN" }]
            : [];
    await route.fulfill({ json: { data, meta: { version: "1" } } });
  });
}

async function openPopulatedDashboard(
  context: BrowserContext,
  page: Page,
  baseURL: string,
  payload = POPULATED_WORKSPACE,
): Promise<void> {
  await setupWorkspace(context, page, baseURL, payload);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
  const period = page.getByRole("combobox", { name: "Accounting period" });
  await period.click();
  await page.getByRole("option", { name: "October 2026", exact: true }).click();
  await expect(page.getByText("Sales (Oct)", { exact: true })).toBeVisible();
}

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.getByRole("button", { name: "Change color theme" }).click();
  await page
    .getByRole("menuitem", { name: theme === "light" ? "Light" : "Dark", exact: true })
    .click();
  await expect(page.locator("html")).toHaveClass(new RegExp(`(^|\\s)${theme}(\\s|$)`));
}

function card(page: Page, title: string): Locator {
  return page
    .getByRole("heading", { name: title, exact: true })
    .locator("xpath=ancestor::div[contains(@class, 'rounded-lg')][1]");
}

async function readOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const widest = Math.max(root.scrollWidth, document.body.scrollWidth);
    return widest - root.clientWidth;
  });
}

/**
 * A resize can briefly leave the old grid width behind for one frame. Wait for
 * the new window width, record that first observation, then poll until the
 * document settles. A stable overflow still fails after the poll timeout.
 */
async function expectSettledWidth(page: Page, width: number, label: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.innerWidth), {
      message: `${label}: browser viewport width did not settle at ${width}px`,
      timeout: 5_000,
    })
    .toBe(width);

  const firstObservation = await readOverflow(page);
  await expect
    .poll(readOverflow.bind(null, page), {
      message: `${label}: document still overflows after layout settled (first observation ${firstObservation}px)`,
      timeout: 5_000,
      intervals: [100, 250, 500, 1000],
    })
    .toBeLessThanOrEqual(0);

  expect(await readOverflow(page), `${label}: stable document overflow`).toBeLessThanOrEqual(0);
}

async function openDataTable(page: Page, chartCard: Locator): Promise<Locator> {
  const details = chartCard.locator("details").first();
  await expect(details).not.toHaveAttribute("open", "");
  const summary = details.locator("summary");
  await expect(summary).toContainText("View data table");
  await summary.focus();
  await expect(summary).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(details).toHaveAttribute("open", "");
  const table = details.locator("table");
  await expect(table).toBeVisible();
  return table;
}

async function hoverXTick(page: Page, chartCard: Locator, label: string): Promise<void> {
  await chartCard.locator(".recharts-surface").first().scrollIntoViewIfNeeded();
  // The data point remains present even when Recharts omits its axis tick.
  const point = chartCard.locator(".recharts-area-dot").nth(Number(label) - 1);
  await expect(point).toBeVisible();
  const pointBox = await point.boundingBox();
  if (!pointBox) throw new Error(`No chart geometry for day ${label}`);
  const surface = await chartCard.locator(".recharts-surface").first().boundingBox();
  if (!surface) throw new Error("Missing plot surface");
  await page.mouse.move(pointBox.x + pointBox.width / 2, surface.y + 40);
  await expect(chartCard.locator(".recharts-default-tooltip")).toBeVisible();
}

async function hoverFirstBar(page: Page, chartCard: Locator): Promise<void> {
  await chartCard.scrollIntoViewIfNeeded();
  const bar = chartCard.locator(".recharts-bar-rectangle").first();
  await expect(bar).toBeVisible();
  const box = await bar.boundingBox();
  if (!box) throw new Error("No bar geometry");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(chartCard.locator(".recharts-default-tooltip")).toBeVisible();
}

test.describe("Dashboard UX readability", () => {
  test("1. populated dashboard settles without horizontal overflow at 1440, 390 and 320 in both themes", async ({
    context,
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPopulatedDashboard(context, page, baseURL!);

    await setTheme(page, "light");
    await expectSettledWidth(page, 1440, "dashboard 1440 light");
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-dashboard-1440-light.png"),
      fullPage: true,
    });

    await setTheme(page, "dark");
    await expectSettledWidth(page, 1440, "dashboard 1440 dark");
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-dashboard-1440-dark.png"),
      fullPage: true,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await expectSettledWidth(page, 390, "dashboard 390 dark");
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-dashboard-390-dark.png"),
      fullPage: true,
    });

    await setTheme(page, "light");
    await expectSettledWidth(page, 390, "dashboard 390 light");
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-dashboard-390-light.png"),
      fullPage: true,
    });

    await page.setViewportSize({ width: 320, height: 800 });
    await expectSettledWidth(page, 320, "dashboard 320 light");
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-dashboard-320-light.png"),
      fullPage: true,
    });

    await setTheme(page, "dark");
    await expectSettledWidth(page, 320, "dashboard 320 dark");
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-dashboard-320-dark.png"),
      fullPage: true,
    });
  });

  test("2. charts show rupee axes, exact synthetic tooltips and keyboard-opened data tables", async ({
    context,
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPopulatedDashboard(context, page, baseURL!);

    const salesCard = card(page, "Sales vs collections");
    const taxCard = card(page, "Tax composition");
    const agingCard = card(page, "Receivables aging");

    await expect(salesCard.locator(".recharts-responsive-container")).toBeVisible();
    await expect(taxCard.locator(".recharts-responsive-container")).toBeVisible();
    await expect(agingCard.locator(".recharts-responsive-container")).toBeVisible();

    const salesTable = await openDataTable(page, salesCard);
    await expect(salesTable.locator("caption")).toHaveText(
      "Daily sales and collections for October 2026",
    );
    await expect(salesTable.locator("tbody tr").filter({ hasText: "Day 5" }).locator("td")).toHaveText([
      "Day 5",
      "₹42,000.00",
      "₹0.00",
    ]);
    await expect(salesTable.locator("tbody tr").filter({ hasText: "Day 8" }).locator("td")).toHaveText([
      "Day 8",
      "₹0.00",
      "₹20,000.00",
    ]);
    await expect(salesTable.locator("tbody tr").filter({ hasText: "Day 10" }).locator("td")).toHaveText([
      "Day 10",
      "₹79,200.00",
      "₹0.00",
    ]);
    await expect(salesTable.locator("tbody tr").filter({ hasText: "Day 12" }).locator("td")).toHaveText([
      "Day 12",
      "₹70,500.00",
      "₹0.00",
    ]);

    // The fractional component is rendered twice in the visible summary.
    await expect(taxCard.getByText("₹2,812.50", { exact: true }).filter({ visible: true })).toHaveCount(2);
    await expect(taxCard.getByText("₹3,960.00", { exact: true }).filter({ visible: true })).toHaveCount(1);
    const taxTable = await openDataTable(page, taxCard);
    await expect(taxTable.locator("caption")).toHaveText("Tax composition for October 2026");
    await expect(taxTable.locator("tbody tr").filter({ hasText: "Output CGST" }).locator("td")).toHaveText([
      "Output CGST",
      "₹2,812.50",
    ]);
    await expect(taxTable.locator("tbody tr").filter({ hasText: "Output SGST" }).locator("td")).toHaveText([
      "Output SGST",
      "₹2,812.50",
    ]);
    await expect(taxTable.locator("tbody tr").filter({ hasText: "Output IGST" }).locator("td")).toHaveText([
      "Output IGST",
      "₹3,960.00",
    ]);

    const agingTable = await openDataTable(page, agingCard);
    await expect(agingTable.locator("caption")).toHaveText("Receivables aging by bucket");
    await expect(agingTable.locator("tbody tr").filter({ hasText: "Current" }).locator("td")).toHaveText([
      "Current",
      "₹1,81,285.00",
    ]);
    await expect(agingTable.locator("tbody tr").filter({ hasText: "61-90" }).locator("td")).toHaveText([
      "61-90",
      "₹31,500.00",
    ]);
    await expect(agingTable.locator("tbody tr").filter({ hasText: "90+" }).locator("td")).toHaveText([
      "90+",
      "₹15,750.00",
    ]);

    for (const theme of ["light", "dark"] as const) {
      await setTheme(page, theme);

      await expect
        .poll(() =>
          salesCard
            .locator(".recharts-yAxis .recharts-cartesian-axis-tick-value")
            .allTextContents(),
        )
        .toEqual(["₹0", "₹20.0K", "₹40.0K", "₹60.0K", "₹80.0K"]);
      await expect
        .poll(() =>
          agingCard
            .locator(".recharts-yAxis .recharts-cartesian-axis-tick-value")
            .allTextContents(),
        )
        .toEqual(["₹0", "₹50.0K", "₹1.00 L", "₹1.50 L", "₹2.00 L"]);

      await hoverXTick(page, salesCard, "10");
      await expect(salesCard.locator(".recharts-default-tooltip")).toContainText("Day 10, Oct");
      await expect(salesCard.locator(".recharts-default-tooltip")).toContainText("₹79,200.00");
      await expect(salesCard.locator(".recharts-default-tooltip")).toContainText("₹0.00");

      await hoverFirstBar(page, agingCard);
      await expect(agingCard.locator(".recharts-default-tooltip")).toContainText("Current");
      await expect(agingCard.locator(".recharts-default-tooltip")).toContainText(
        "₹1,81,285.00",
      );

      await taxCard.scrollIntoViewIfNeeded();
      const sector = taxCard.locator(".recharts-pie-sector").first();
      await expect(sector).toBeVisible();
      await sector.hover();
      await expect(taxCard.locator(".recharts-default-tooltip")).toContainText("Output CGST");
      await expect(taxCard.locator(".recharts-default-tooltip")).toContainText("₹2,812.50");
    }

    await setTheme(page, "light");
    await salesCard.scrollIntoViewIfNeeded();
    await salesCard.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-chart-sales-collections-light.png"),
    });
    await taxCard.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-chart-tax-composition-light.png"),
    });
    await agingCard.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-chart-receivables-aging-light.png"),
    });
  });

  test("3. empty dashboard replaces sales, tax, aging and activity charts with explicit empty states", async ({
    context,
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPopulatedDashboard(context, page, baseURL!, EMPTY_WORKSPACE);

    const salesCard = card(page, "Sales vs collections");
    const taxCard = card(page, "Tax composition");
    const agingCard = card(page, "Receivables aging");
    const activityCard = card(page, "Recent activity");
    const topItemsCard = card(page, "Top items by sales");

    await expect(salesCard.getByText("No activity this period", { exact: true })).toBeVisible();
    await expect(salesCard.getByText("No sales or collections recorded for October 2026.")).toBeVisible();
    await expect(salesCard.locator(".recharts-responsive-container")).toHaveCount(0);

    await expect(taxCard.getByText("No output tax this period", { exact: true })).toBeVisible();
    await expect(taxCard.getByText("No output tax recorded in October 2026.")).toBeVisible();
    await expect(taxCard.locator(".recharts-responsive-container")).toHaveCount(0);

    await expect(agingCard.getByText("No outstanding receivables", { exact: true })).toBeVisible();
    await expect(agingCard.getByText("All posted sales invoices are fully settled.")).toBeVisible();
    await expect(agingCard.locator(".recharts-responsive-container")).toHaveCount(0);

    await expect(activityCard.getByText("No recent activity", { exact: true })).toBeVisible();
    await expect(activityCard.getByText("No journals recorded for October 2026.")).toBeVisible();
    await expect(topItemsCard.getByText("No sales yet", { exact: true })).toBeVisible();

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-dashboard-empty-1440-light.png"),
      fullPage: true,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await expectSettledWidth(page, 390, "empty dashboard 390 light");
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-dashboard-empty-390-light.png"),
      fullPage: true,
    });

    await page.setViewportSize({ width: 320, height: 800 });
    await expectSettledWidth(page, 320, "empty dashboard 320 light");
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-dashboard-empty-320-light.png"),
      fullPage: true,
    });
  });

  test("4. sub-rupee amounts stay in charts instead of rendering false empty states", async ({
    context,
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPopulatedDashboard(context, page, baseURL!, TINY_WORKSPACE);

    const salesCard = card(page, "Sales vs collections");
    const taxCard = card(page, "Tax composition");
    const agingCard = card(page, "Receivables aging");

    await expect(salesCard.locator(".recharts-responsive-container")).toBeVisible();
    await expect(salesCard.getByText("No activity this period", { exact: true })).toHaveCount(0);
    await expect(salesCard.locator(".recharts-xAxis .recharts-cartesian-axis-tick-value").filter({ hasText: /^5$/ })).toBeVisible();
    const salesTable = await openDataTable(page, salesCard);
    await expect(salesTable.locator("tbody tr").filter({ hasText: "Day 5" }).locator("td")).toHaveText([
      "Day 5",
      "₹0.49",
      "₹0.00",
    ]);

    await expect(taxCard.locator(".recharts-responsive-container")).toBeVisible();
    await expect(taxCard.getByText("No output tax this period", { exact: true })).toHaveCount(0);
    await expect(taxCard.getByText("₹0.01", { exact: true }).filter({ visible: true })).toHaveCount(2);
    const taxTable = await openDataTable(page, taxCard);
    await expect(taxTable.locator("tbody tr").filter({ hasText: "Output CGST" }).locator("td")).toHaveText([
      "Output CGST",
      "₹0.01",
    ]);
    await expect(taxTable.locator("tbody tr").filter({ hasText: "Output SGST" }).locator("td")).toHaveText([
      "Output SGST",
      "₹0.01",
    ]);

    await expect(agingCard.locator(".recharts-responsive-container")).toBeVisible();
    await expect(agingCard.getByText("No outstanding receivables", { exact: true })).toHaveCount(0);
    const agingTable = await openDataTable(page, agingCard);
    await expect(agingTable.locator("tbody tr").filter({ hasText: "Current" }).locator("td")).toHaveText([
      "Current",
      "₹0.51",
    ]);

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-dashboard-tiny-amounts-1440-light.png"),
      fullPage: true,
    });
  });

  test("5. reports show loading then empty state through a controlled AR aging route", async ({
    context,
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPopulatedDashboard(context, page, baseURL!);

    let requests = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/reports/ar-aging**", async (route) => {
      requests += 1;
      await gate;
      await route.fulfill({ json: { data: [] } });
    });

    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Reports", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: "Reports", exact: true })).toBeVisible();
    await expect.poll(() => requests).toBe(1);

    const chartCard = card(page, "Receivables aging chart");
    const loading = page.getByRole("status", { name: "Loading chart data" });
    await expect(loading).toBeVisible();
    await expect(chartCard.locator(".recharts-responsive-container")).toHaveCount(0);
    await expect(page.getByText("No outstanding receivables", { exact: true })).toHaveCount(0);
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-report-loading-1440-light.png"),
      fullPage: true,
    });

    release();
    await expect(page.getByText("No outstanding receivables", { exact: true })).toBeVisible();
    await expect(page.getByText("Nothing outstanding in this period.")).toBeVisible();
    await expect(loading).toHaveCount(0);
    await expect(page.getByText(/Report failed to load/)).toHaveCount(0);
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-report-empty-1440-light.png"),
      fullPage: true,
    });
  });

  test("6. reports distinguish a controlled error and recover to the empty state on retry", async ({
    context,
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPopulatedDashboard(context, page, baseURL!);

    let requests = 0;
    await page.route("**/api/v1/reports/ar-aging**", async (route) => {
      requests += 1;
      if (requests === 1) {
        await route.fulfill({
          status: 503,
          json: { error: { message: "Period service unavailable" } },
        });
        return;
      }
      await route.fulfill({ json: { data: [] } });
    });

    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Reports", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: "Reports", exact: true })).toBeVisible();

    await expect(page.getByText("Report failed to load: Period service unavailable")).toBeVisible();
    await expect(page.getByText("Nothing outstanding in this period.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "ux-after-report-error-1440-light.png"),
      fullPage: true,
    });

    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.getByText("No outstanding receivables", { exact: true })).toBeVisible();
    await expect(page.getByText("Nothing outstanding in this period.")).toBeVisible();
    await expect(page.getByText(/Report failed to load/)).toHaveCount(0);
    expect(requests).toBe(2);
  });
});
