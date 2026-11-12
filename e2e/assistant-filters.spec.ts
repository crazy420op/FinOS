import { expect, test, type Page } from "@playwright/test";
import { BUSINESS, SEED } from "../src/lib/seed";
import type { Invoice } from "../src/lib/types";

const LINE = {
  itemId: SEED.items[0].id,
  description: "UI fixture item",
  hsn: "9999",
  qty: 1,
  rate: 10_000,
  taxRate: 18,
  taxable: 10_000,
  cgst: 900,
  sgst: 900,
  igst: 0,
  total: 11_800,
};

function makeInvoice(id: string, number: string, overrides: Partial<Invoice> = {}): Invoice {
  return {
    id,
    number,
    partyId: SEED.parties[0].id,
    partySnapshot: { name: SEED.parties[0].name, placeOfSupply: "27-Maharashtra" },
    date: "2026-10-10",
    dueDate: "2026-10-10",
    status: "posted",
    lines: [LINE],
    taxable: 10_000,
    cgst: 900,
    sgst: 900,
    igst: 0,
    total: 11_800,
    allocated: 0,
    cogs: 5_000,
    isInterState: false,
    createdAt: "2026-10-10T12:00:00Z",
    ...overrides,
  };
}

const OVERDUE = makeInvoice("ui-ai-overdue", "AI-OVERDUE-001");
const UNPAID = makeInvoice("ui-ai-unpaid", "AI-UNPAID-002", {
  date: "2026-10-12",
  dueDate: "2026-11-30",
  partySnapshot: { name: "Sai Distributors", placeOfSupply: "27-Maharashtra" },
});
const PAID = makeInvoice("ui-ai-paid", "AI-PAID-003", {
  allocated: 11_800,
  partySnapshot: { name: "Krishna Kirana Mart", placeOfSupply: "29-Karnataka" },
});
const PARTIAL = makeInvoice("ui-ai-partial", "AI-PARTIAL-004", {
  date: "2026-10-08",
  dueDate: "2026-10-20",
  allocated: 5_000,
  partySnapshot: { name: "Bharat Wholesale", placeOfSupply: "27-Maharashtra" },
});

const INVOICES = [OVERDUE, UNPAID, PAID, PARTIAL];

// These tests drive the parent-owned assistant UI by its agreed accessible
// labels ("AI assistant", "Ask your assistant", "Apply filter"). They skip
// until that UI exists so the filter regressions stay explicit, not silent.

/** Isolated UI fixtures only: no real authentication, database, or writes. */
async function setup(page: Page, baseURL: string) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.clock.setFixedTime(new Date("2026-10-15T12:00:00Z"));
  await page.context().addCookies([{ name: "finos_session", value: "assistant-ui-test", url: baseURL }]);
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    if (route.request().method() !== "GET") return route.abort();
    let data: unknown;
    if (url.pathname === "/api/v1/state") data = { ...SEED, invoices: INVOICES, business: BUSINESS, locations: [] };
    else if (url.pathname === "/api/auth/session") data = {
      user: { name: "Test Owner", email: "test@example.invalid" },
      business: BUSINESS,
      role: "OWNER",
      permissions: ["dashboard.view", "sales.view", "sales.draft", "parties.manage"],
    };
    else if (url.pathname === "/api/v1/periods") data = [{ periodKey: BUSINESS.period, status: "OPEN" }];
    else return route.fulfill({ status: 404, json: { error: { message: "Unmocked UI test endpoint" } } });
    return route.fulfill({ json: { data, meta: { version: "1" } } });
  });
  // The assistant UI may resolve prompts through the existing copilot gateway.
  // The response mirrors the canonical catalog action; chat is never sent live.
  await page.route("**/api/v1/copilot**", route => {
    if (route.request().method() !== "POST") return route.fulfill({ status: 404, json: { error: { message: "Unmocked UI test endpoint" } } });
    const payload = route.request().postDataJSON() as { input?: string } | null;
    const input = String(payload?.input ?? "");
    const normalized = input.toLowerCase();
    const action = normalized.includes("overdue")
      ? { id: "filter.invoices.overdue", targetModule: "sales", filter: { kind: "invoices", collectionState: "overdue" } }
      : normalized.includes("unpaid")
        ? { id: "filter.invoices.unpaid", targetModule: "sales", filter: { kind: "invoices", collectionState: "unpaid" } }
        : normalized.includes("customer")
          ? { id: "filter.parties.customers", targetModule: "parties", filter: { kind: "parties", partyType: "customer" } }
          : null;
    if (!action) return route.fulfill({ status: 422, json: { error: { message: "Unsupported test prompt" } } });
    return route.fulfill({ json: { data: {
      status: "action",
      intent: { type: "filter", confidence: 1, redactedInput: input, filter: action.filter },
      action: { ...action, kind: "filter" },
      message: "Filter ready.",
      confidence: 1,
      source: "local",
      redactedInput: input,
    }, meta: { version: "1" } } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: BUSINESS.name, exact: true })).toBeVisible();
}

async function navigate(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name, exact: true }).click();
}

async function assistantAvailable(page: Page) {
  const trigger = page.getByRole("button", { name: "AI assistant", exact: true }).first();
  return (await trigger.count()) > 0 && (await trigger.isVisible());
}

async function applyAssistantFilter(page: Page, prompt: string) {
  await page.getByRole("button", { name: "AI assistant", exact: true }).first().click();
  await page.getByLabel("Ask your assistant", { exact: true }).fill(prompt);
  await page.getByRole("button", { name: "Apply filter", exact: true }).click();
  // The assistant may stay open as a dialog; the page filter is asserted next.
  if (await page.getByRole("dialog").count()) await page.keyboard.press("Escape");
}

test("assistant overdue filter reuses the invoice status predicate and clears on manual choice", async ({ page, baseURL }) => {
  await setup(page, baseURL!);
  await navigate(page, "Sales");
  expect(await assistantAvailable(page)).toBe(true);

  await applyAssistantFilter(page, "Show overdue invoices");
  await expect(page.getByText(/Showing overdue invoices from the assistant\./)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Invoice status" })).toContainText("Overdue");
  await expect(page.getByText(OVERDUE.number, { exact: true })).toBeVisible();
  await expect(page.getByText(UNPAID.number, { exact: true })).toHaveCount(0);
  await expect(page.getByText(PAID.number, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Clear AI filter", exact: true })).toBeVisible();

  // Manual status must replace the descriptor, not combine with it.
  await page.getByRole("combobox", { name: "Invoice status" }).click();
  await page.getByRole("option", { name: "Paid", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Invoice status" })).toContainText("Paid");
  await expect(page.getByText(PAID.number, { exact: true })).toBeVisible();
  await expect(page.getByText(OVERDUE.number, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Clear AI filter", exact: true })).toHaveCount(0);
});

test("assistant unpaid filter surfaces invoices, preserves search, and can be cleared", async ({ page, baseURL }) => {
  await setup(page, baseURL!);
  await navigate(page, "Sales");
  expect(await assistantAvailable(page)).toBe(true);

  await page.getByRole("tab", { name: /Credit Notes/ }).click();
  await expect(page.getByRole("tab", { name: /Credit Notes/ })).toHaveAttribute("aria-selected", "true");
  await applyAssistantFilter(page, "Show unpaid invoices");

  // The existing unpaid predicate includes any unallocated invoice, overdue or not.
  await expect(page.getByRole("tab", { name: /Invoices/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(OVERDUE.number, { exact: true })).toBeVisible();
  await expect(page.getByText(UNPAID.number, { exact: true })).toBeVisible();
  await expect(page.getByText(PAID.number, { exact: true })).toHaveCount(0);
  await expect(page.getByText(PARTIAL.number, { exact: true })).toHaveCount(0);

  const search = page.getByRole("textbox", { name: "Search invoices" });
  await search.fill("Sai Distributors");
  await expect(page.getByText(UNPAID.number, { exact: true })).toBeVisible();
  await expect(page.getByText(OVERDUE.number, { exact: true })).toHaveCount(0);
  await search.fill("");
  await expect(page.getByText(OVERDUE.number, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Clear AI filter", exact: true }).click();
  await expect(page.getByRole("button", { name: "Clear AI filter", exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Invoice status" })).toContainText("All status");
  await expect(page.getByText(PAID.number, { exact: true })).toBeVisible();
  await expect(page.getByText(PARTIAL.number, { exact: true })).toBeVisible();
});

test("assistant customers filter selects the customers tab and includes both-type parties", async ({ page, baseURL }) => {
  await setup(page, baseURL!);
  await navigate(page, "Parties");
  expect(await assistantAvailable(page)).toBe(true);

  await applyAssistantFilter(page, "Show customers");
  await expect(page.getByText("Showing customers from the assistant.", { exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: /Customers/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Mahalaxmi Stores", { exact: true })).toBeVisible();
  await expect(page.getByText("Modern Retail Chain", { exact: true })).toBeVisible();
  await expect(page.getByText("Shree Suppliers", { exact: true })).toHaveCount(0);

  const search = page.getByRole("textbox", { name: "Search parties" });
  await search.fill("Modern");
  await expect(page.getByText("Modern Retail Chain", { exact: true })).toBeVisible();
  await expect(page.getByText("Mahalaxmi Stores", { exact: true })).toHaveCount(0);
  await search.fill("");

  await page.getByRole("button", { name: "Clear AI filter", exact: true }).click();
  await expect(page.getByRole("button", { name: "Clear AI filter", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /All/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Shree Suppliers", { exact: true })).toBeVisible();
});

test("manual party tab choice replaces the assistant descriptor", async ({ page, baseURL }) => {
  await setup(page, baseURL!);
  await navigate(page, "Parties");
  expect(await assistantAvailable(page)).toBe(true);

  await applyAssistantFilter(page, "Show customers");
  await expect(page.getByText("Showing customers from the assistant.", { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: /Suppliers/ }).click();
  await expect(page.getByRole("button", { name: "Clear AI filter", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /Suppliers/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Shree Suppliers", { exact: true })).toBeVisible();
  await expect(page.getByText("Mahalaxmi Stores", { exact: true })).toHaveCount(0);
});
