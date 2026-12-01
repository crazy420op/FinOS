import { expect, test, type Page } from "@playwright/test";
import { BUSINESS, ITEMS, PARTIES, SEED } from "../src/lib/seed";
import type { Bill, CreditNoteRecord, Invoice, StockMovement } from "../src/lib/types";

const BASE_INVOICE: Invoice = {
  id: "inv-audit-1",
  number: "INV-2026-001",
  partyId: PARTIES[0].id,
  partySnapshot: {
    name: PARTIES[0].name,
    gstin: PARTIES[0].gstin,
    placeOfSupply: PARTIES[0].placeOfSupply,
  },
  date: "2026-10-10",
  dueDate: "2026-11-09",
  status: "posted",
  lines: [
    {
      id: "inv-line-1",
      itemId: ITEMS[0].id,
      description: ITEMS[0].name,
      hsn: ITEMS[0].hsn,
      qty: 4,
      rate: ITEMS[0].salePrice,
      taxRate: ITEMS[0].taxRate,
      taxable: 4 * ITEMS[0].salePrice,
      cgst: Math.round((4 * ITEMS[0].salePrice * ITEMS[0].taxRate) / 200),
      sgst: Math.round((4 * ITEMS[0].salePrice * ITEMS[0].taxRate) / 200),
      igst: 0,
      total: 4 * ITEMS[0].salePrice + Math.round((4 * ITEMS[0].salePrice * ITEMS[0].taxRate) / 100),
    },
  ],
  taxable: 4 * ITEMS[0].salePrice,
  cgst: Math.round((4 * ITEMS[0].salePrice * ITEMS[0].taxRate) / 200),
  sgst: Math.round((4 * ITEMS[0].salePrice * ITEMS[0].taxRate) / 200),
  igst: 0,
  total: 4 * ITEMS[0].salePrice + Math.round((4 * ITEMS[0].salePrice * ITEMS[0].taxRate) / 100),
  allocated: 0,
  cogs: 4 * ITEMS[0].purchasePrice,
  isInterState: false,
  createdAt: "2026-10-10T09:00:00Z",
};

const SEPT_INVOICE: Invoice = {
  ...BASE_INVOICE,
  id: "inv-audit-sep",
  number: "INV-2026-000",
  date: "2026-09-18",
  dueDate: "2026-10-18",
  lines: [{ ...BASE_INVOICE.lines[0], id: "inv-line-sep", qty: 2 }],
};

const BASE_BILL: Bill = {
  id: "bill-audit-1",
  number: "BILL-2026-001",
  partyId: PARTIES[4].id,
  partySnapshot: {
    name: PARTIES[4].name,
    gstin: PARTIES[4].gstin,
    placeOfSupply: PARTIES[4].placeOfSupply,
  },
  date: "2026-10-05",
  status: "posted",
  lines: [
    {
      id: "bill-line-1",
      itemId: ITEMS[0].id,
      description: ITEMS[0].name,
      hsn: ITEMS[0].hsn,
      qty: 12,
      rate: ITEMS[0].purchasePrice,
      taxRate: ITEMS[0].taxRate,
      taxable: 12 * ITEMS[0].purchasePrice,
      cgst: Math.round((12 * ITEMS[0].purchasePrice * ITEMS[0].taxRate) / 200),
      sgst: Math.round((12 * ITEMS[0].purchasePrice * ITEMS[0].taxRate) / 200),
      igst: 0,
      total: 12 * ITEMS[0].purchasePrice + Math.round((12 * ITEMS[0].purchasePrice * ITEMS[0].taxRate) / 100),
    },
  ],
  taxable: 12 * ITEMS[0].purchasePrice,
  cgst: Math.round((12 * ITEMS[0].purchasePrice * ITEMS[0].taxRate) / 200),
  sgst: Math.round((12 * ITEMS[0].purchasePrice * ITEMS[0].taxRate) / 200),
  igst: 0,
  total: 12 * ITEMS[0].purchasePrice + Math.round((12 * ITEMS[0].purchasePrice * ITEMS[0].taxRate) / 100),
  allocated: 0,
  createdAt: "2026-10-05T09:00:00Z",
};

const SEPT_BILL: Bill = {
  ...BASE_BILL,
  id: "bill-audit-sep",
  number: "BILL-2026-000",
  date: "2026-09-12",
  lines: [{ ...BASE_BILL.lines[0], id: "bill-line-sep", qty: 5 }],
};

const MANY_MOVEMENTS: StockMovement[] = Array.from({ length: 30 }, (_, index) => ({
  id: `mov-${String(index + 1).padStart(2, "0")}`,
  itemId: ITEMS[0].id,
  date: `2026-10-${String((index % 28) + 1).padStart(2, "0")}`,
  type: "purchase",
  refType: "bill",
  refId: BASE_BILL.id,
  qty: 10,
  rate: ITEMS[0].purchasePrice,
  value: 10 * ITEMS[0].purchasePrice,
  runningQty: (index + 1) * 10,
  runningValue: (index + 1) * 10 * ITEMS[0].purchasePrice,
}));

const PRIOR_CREDIT_NOTE: CreditNoteRecord = {
  id: "cn-audit-1",
  number: "CN-2026-001",
  invoiceId: BASE_INVOICE.id,
  partyId: BASE_INVOICE.partyId,
  date: "2026-10-12",
  reason: "Damaged bag returned",
  taxable: ITEMS[0].salePrice,
  tax: Math.round((ITEMS[0].salePrice * ITEMS[0].taxRate) / 100),
  total: ITEMS[0].salePrice + Math.round((ITEMS[0].salePrice * ITEMS[0].taxRate) / 100),
  lines: [
    {
      invoiceLineId: "inv-line-1",
      quantity: 1,
    },
  ],
};

async function setupWorkspace(
  page: Page,
  baseURL: string,
  options: {
    creditNotes?: CreditNoteRecord[];
    invoices?: Invoice[];
    bills?: Bill[];
    stockMovements?: StockMovement[];
    permissions?: string[];
  } = {},
) {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.clock.setFixedTime(new Date("2026-10-15T12:00:00Z"));
  await page.context().addCookies([{ name: "finos_session", value: "audit-ui-only", url: baseURL }]);

  const statePayload = {
    ...SEED,
    business: BUSINESS,
    locations: [],
    invoices: options.invoices ?? [BASE_INVOICE, SEPT_INVOICE],
    bills: options.bills ?? [BASE_BILL, SEPT_BILL],
    creditNotes: options.creditNotes ?? [],
    stockMovements: options.stockMovements ?? MANY_MOVEMENTS,
  };

  const permissions = options.permissions ?? [
    "dashboard.view",
    "sales.view",
    "sales.draft",
    "sales.post",
    "purchases.view",
    "purchases.record",
    "inventory.view",
    "parties.view",
    "collect.record",
    "reports.view",
    "gst.view",
    "settings.manage",
  ];

  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (route.request().method() !== "GET") {
      return route.fulfill({ json: { data: {}, meta: { version: "1" } } });
    }
    const data =
      url.pathname === "/api/v1/state"
        ? statePayload
        : url.pathname === "/api/auth/session"
        ? { business: BUSINESS, user: { name: "Audit Owner", email: "owner@example.invalid" }, role: "OWNER", permissions }
        : url.pathname === "/api/v1/periods"
        ? [
            { periodKey: "2026-10", status: "OPEN" },
            { periodKey: "2026-09", status: "OPEN" },
          ]
        : [];
    return route.fulfill({ json: { data, meta: { version: "1" } } });
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
  return pageErrors;
}

async function navigateModule(page: Page, name: string) {
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  if (!(await nav.isVisible())) {
    await page.getByRole("button", { name: "Toggle menu", exact: true }).click();
  }
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name, exact: true }).click();
}

test("R3: detail rows use native focusable controls and drawers manage modal focus, Escape, and restoration", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const pageErrors = await setupWorkspace(page, baseURL!);

  // Inventory item row + drawer
  await navigateModule(page, "Inventory");
  const itemTrigger = page.getByRole("button", { name: `Open item ${ITEMS[0].name}`, exact: true });
  await itemTrigger.focus();
  await page.keyboard.press("Enter");

  const itemDialog = page.getByRole("dialog", { name: ITEMS[0].name, exact: true });
  await expect(itemDialog).toBeVisible();
  await expect(itemDialog.getByRole("button", { name: "Close", exact: true })).toBeVisible();
  expect(await itemDialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    expect(await itemDialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(itemDialog).toBeHidden();
  await expect(itemTrigger).toBeFocused();

  // Reopen and close via named Close button
  await page.keyboard.press("Space");
  await expect(itemDialog).toBeVisible();
  await itemDialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(itemDialog).toBeHidden();
  await expect(itemTrigger).toBeFocused();

  // Parties row + drawer
  await navigateModule(page, "Parties");
  const partyTrigger = page.getByRole("button", { name: `Open party ${PARTIES[0].name}`, exact: true });
  await partyTrigger.focus();
  await page.keyboard.press("Enter");

  const partyDialog = page.getByRole("dialog", { name: PARTIES[0].name, exact: true });
  await expect(partyDialog).toBeVisible();
  await expect(partyDialog.getByRole("button", { name: "Close", exact: true })).toBeVisible();
  expect(await partyDialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    expect(await partyDialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(partyDialog).toBeHidden();
  await expect(partyTrigger).toBeFocused();

  // Sales invoice row + dialog
  await navigateModule(page, "Sales");
  const invoiceTrigger = page.getByRole("button", { name: `Open invoice ${BASE_INVOICE.number}`, exact: true });
  await invoiceTrigger.focus();
  await page.keyboard.press("Enter");
  const invoiceDialog = page.getByRole("dialog", { name: BASE_INVOICE.number, exact: true });
  await expect(invoiceDialog).toBeVisible();
  expect(await invoiceDialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(invoiceDialog).toBeHidden();
  await expect(invoiceTrigger).toBeFocused();

  // Purchases bill row + dialog
  await navigateModule(page, "Purchases");
  const billTrigger = page.getByRole("button", { name: `Open bill ${BASE_BILL.number}`, exact: true });
  await billTrigger.focus();
  await page.keyboard.press("Enter");
  const billDialog = page.getByRole("dialog", { name: BASE_BILL.number, exact: true });
  await expect(billDialog).toBeVisible();
  expect(await billDialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(billDialog).toBeHidden();
  await expect(billTrigger).toBeFocused();

  expect(pageErrors).toEqual([]);
});

test("R4: assistant preserves IME composition on Enter and login form exposes explicit autofill semantics", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const pageErrors = await setupWorkspace(page, baseURL!);

  await page.getByRole("button", { name: "AI assistant", exact: true }).click();
  const question = page.getByLabel("Ask your assistant", { exact: true });
  await question.fill("show overdue invoices");
  await expect(page.getByRole("button", { name: "Apply filter", exact: true })).toBeVisible();

  // Standard IME composition Enter must keep the draft open
  await question.evaluate((el) => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
  await expect(question).toHaveValue("show overdue invoices");

  // Safari WebKit composition event (keyCode 229) must also keep the draft open
  await question.evaluate((el) => {
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(event, "keyCode", { get: () => 229 });
    el.dispatchEvent(event);
  });
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
  await expect(question).toHaveValue("show overdue invoices");

  // Ordinary Enter confirms the draft
  await question.press("Enter");
  await expect(page.getByRole("heading", { name: "Sales", exact: true })).toBeVisible();

  // Inspect login form autofill and semantic attributes
  await page.context().clearCookies();
  await page.goto("/login");
  const email = page.getByLabel("Email", { exact: true });
  const password = page.getByLabel("Password", { exact: true });
  const submit = page.getByRole("button", { name: "Sign in", exact: true });
  await expect(email).toHaveAttribute("type", "email");
  await expect(email).toHaveAttribute("name", "email");
  await expect(email).toHaveAttribute("autocomplete", "username");
  await expect(email).toHaveAttribute("required", "");
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toHaveAttribute("name", "password");
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  await expect(password).toHaveAttribute("required", "");
  await expect(submit).toHaveAttribute("type", "submit");

  expect(pageErrors).toEqual([]);
});

test("R5: custom scrollbars apply standard properties in light and dark mode, keep gated fallback, and scroll by keyboard", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const pageErrors = await setupWorkspace(page, baseURL!);
  await navigateModule(page, "Inventory");
  await page.getByRole("tab", { name: "Stock movements", exact: true }).click();

  const scroller = page.getByRole("region", { name: "Stock movements table", exact: true });
  await expect(scroller).toBeVisible();

  for (const theme of ["light", "dark"] as const) {
    await page.getByRole("button", { name: "Change color theme", exact: true }).click();
    await page.getByRole("menuitem", { name: theme === "light" ? "Light" : "Dark", exact: true }).click();
    await expect(page.locator("html")).toHaveClass(new RegExp(`(^|\\s)${theme}(\\s|$)`));

    const metrics = await scroller.evaluate((el) => {
      const style = getComputedStyle(el);
      const rootStyle = getComputedStyle(document.documentElement);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d")!;
      const rgb = (color: string) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255);
      };
      const lum = (c: number[]) =>
        c
          .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

      const thumb = style.getPropertyValue("--scrollbar-thumb").trim();
      const bg = rootStyle.getPropertyValue("--card").trim();
      const hasFallback = [...document.styleSheets].some((sheet) => {
        try {
          return [...sheet.cssRules].some(
            (rule) =>
              rule instanceof CSSSupportsRule &&
              rule.conditionText.includes("scrollbar-color") &&
              rule.cssText.includes("::-webkit-scrollbar"),
          );
        } catch {
          return false;
        }
      });

      return {
        scrollbarWidth: style.scrollbarWidth,
        scrollbarColor: style.scrollbarColor,
        thumb,
        contrast: ratio(lum(rgb(thumb)), lum(rgb(bg))),
        hasFallback,
      };
    });

    expect(metrics.scrollbarWidth).toBe("thin");
    expect(metrics.scrollbarColor).not.toBe("auto");
    expect(metrics.contrast).toBeGreaterThanOrEqual(3);
    expect(metrics.hasFallback).toBe(true);
  }

  // Verify keyboard scrolling on overflowing .scroll-slim pane (Stock movements + Item detail drawer)
  const canScrollTable = await scroller.evaluate((el) => el.scrollHeight > el.clientHeight);
  expect(canScrollTable).toBe(true);
  await scroller.focus();
  await expect(scroller).toBeFocused();
  const tableStart = await scroller.evaluate((el) => el.scrollTop);
  await page.keyboard.press("PageDown");
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(tableStart);

  // Also verify keyboard scroll inside ItemDetailDrawer .scroll-slim body
  await page.getByRole("tab", { name: "Stock valuation", exact: true }).click();
  await page.getByRole("button", { name: `Open item ${ITEMS[0].name}`, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: ITEMS[0].name, exact: true });
  const drawerScroller = drawer.getByRole("region", { name: "Item details", exact: true });
  expect(await drawerScroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await drawerScroller.focus();
  await expect(drawerScroller).toBeFocused();
  const drawerStart = await drawerScroller.evaluate((el) => el.scrollTop);
  await page.keyboard.press("PageDown");
  await expect.poll(() => drawerScroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(drawerStart);

  expect(pageErrors).toEqual([]);
});

test("R6: Issue credit note dialog mounts cleanly with and without prior credit notes", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });

  // Without prior notes
  const errorsWithoutNotes = await setupWorkspace(page, baseURL!, { creditNotes: [] });
  await navigateModule(page, "Sales");
  await page.getByRole("button", { name: `Open invoice ${BASE_INVOICE.number}`, exact: true }).click();
  await page.getByRole("button", { name: "Issue credit note", exact: true }).click();
  const cnDialog = page.getByRole("dialog", { name: "Issue credit note", exact: true });
  await expect(cnDialog).toBeVisible();
  await expect(page.locator("h1", { hasText: "Sales" })).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(cnDialog).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Sales", exact: true })).toBeVisible();
  expect(errorsWithoutNotes).toEqual([]);

  // With prior notes
  const errorsWithNotes = await setupWorkspace(page, baseURL!, { creditNotes: [PRIOR_CREDIT_NOTE] });
  await navigateModule(page, "Sales");
  await page.getByRole("button", { name: `Open invoice ${BASE_INVOICE.number}`, exact: true }).click();
  await page.getByRole("button", { name: "Issue credit note", exact: true }).click();
  await expect(cnDialog).toBeVisible();
  await expect(cnDialog.getByText("3", { exact: true })).toBeVisible();
  await expect(cnDialog.locator('input[type="number"]').first()).toHaveValue("3");
  await expect(page.locator("h1", { hasText: "Sales" })).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(cnDialog).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Sales", exact: true })).toBeVisible();
  expect(errorsWithNotes).toEqual([]);
});

test("R7: Settings number format and theme selects have no nested button, visible values, and keyboard selection", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const pageErrors = await setupWorkspace(page, baseURL!);
  await navigateModule(page, "Settings");
  await page.getByRole("tab", { name: "Localization & UX", exact: true }).click();

  const numSelect = page.getByRole("combobox", { name: "Number format", exact: true });
  await expect(numSelect).toBeVisible();
  expect(await numSelect.locator("button").count()).toBe(0);
  await expect(numSelect).toContainText("Indian grouping (1,00,000.00)");
  await numSelect.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("option", { name: "Indian grouping (1,00,000.00)" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: "International grouping (1,000,000.00)" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(numSelect).toContainText("International grouping (1,000,000.00)");

  const themeSelect = page.getByRole("combobox", { name: "Theme", exact: true });
  await expect(themeSelect).toBeVisible();
  expect(await themeSelect.locator("button").count()).toBe(0);
  await expect(themeSelect).toContainText("System");
  await themeSelect.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("option", { name: "System", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("option", { name: "Dark", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(themeSelect).toContainText("Dark");

  expect(pageErrors).toEqual([]);
});

test("R9: creation actions work via command palette and keyboard chords, and inventory totals match the selected period", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const pageErrors = await setupWorkspace(page, baseURL!);

  // Verify advertised palette creation actions and exercise each via CommandPalette
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog");
  await expect(palette).toBeVisible();
  await expect(palette.getByRole("option", { name: /New party/i })).toHaveCount(0);
  await expect(palette.getByRole("option", { name: /New item/i })).toHaveCount(0);
  await expect(palette.getByRole("option", { name: /New journal/i })).toHaveCount(0);

  for (const entry of [
    { option: /New invoice/i, dialog: "New invoice" },
    { option: /New bill/i, dialog: "New supplier bill" },
    { option: /Record receipt/i, dialog: "Record receipt" },
  ]) {
    if (!(await palette.isVisible())) {
      await page.keyboard.press("Control+k");
      await expect(palette).toBeVisible();
    }
    await palette.getByRole("option", { name: entry.option }).click();
    const createdDialog = page.getByRole("dialog", { name: entry.dialog, exact: true });
    await expect(createdDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(createdDialog).toBeHidden();
  }

  // Exercise each creation keyboard chord (N I, N B, N R) starting from Dashboard
  await page.keyboard.press("g");
  await page.keyboard.press("d");
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();

  for (const chord of [
    { second: "i", dialog: "New invoice" },
    { second: "b", dialog: "New supplier bill" },
    { second: "r", dialog: "Record receipt" },
  ]) {
    await page.keyboard.press("n");
    await page.keyboard.press(chord.second);
    const createdDialog = page.getByRole("dialog", { name: chord.dialog, exact: true });
    await expect(createdDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(createdDialog).toBeHidden();
  }

  // Two-month fixture: verify Inventory detail drawer totals and label follow selectedPeriod
  await navigateModule(page, "Inventory");
  const itemTrigger = page.getByRole("button", { name: `Open item ${ITEMS[0].name}`, exact: true });
  await itemTrigger.click();
  const itemDialog = page.getByRole("dialog", { name: ITEMS[0].name, exact: true });
  await expect(itemDialog.getByText("Purchased (October 2026)", { exact: true })).toBeVisible();
  await expect(itemDialog.getByText("12 Bag", { exact: true })).toBeVisible();
  await expect(itemDialog.getByText("Sold (October 2026)", { exact: true })).toBeVisible();
  await expect(itemDialog.getByText("4 Bag", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(itemDialog).toBeHidden();

  // Switch period to September 2026
  await page.getByRole("combobox", { name: "Accounting period", exact: true }).click();
  await page.getByRole("option", { name: "September 2026", exact: true }).click();
  await itemTrigger.click();
  await expect(itemDialog.getByText("Purchased (September 2026)", { exact: true })).toBeVisible();
  await expect(itemDialog.getByText("5 Bag", { exact: true })).toBeVisible();
  await expect(itemDialog.getByText("Sold (September 2026)", { exact: true })).toBeVisible();
  await expect(itemDialog.getByText("2 Bag", { exact: true })).toBeVisible();

  expect(pageErrors).toEqual([]);
});
