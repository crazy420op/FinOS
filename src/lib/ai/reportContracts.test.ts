import { expect, it } from "vitest";
import { loadAssistantReport } from "./reports";

it("accepts nullable non-control accounts from the real trial-balance DTO", async () => {
  const fetchFn = (async (path: RequestInfo | URL) => Response.json({ data: String(path).includes("/session")
    ? { business: { id: "business" }, permissions: ["reports.view", "sales.view"] }
    : { businessId: "business", accounts: [
      { account: { control: null }, balance: "10.00" },
      { account: { control: "RECEIVABLES" }, balance: "20.00" },
    ], totalDebit: "30.00", totalCredit: "30.00", balanced: true },
  })) as typeof fetch;
  const result = await loadAssistantReport("receivables", "2026-10", "business", new AbortController().signal, fetchFn);
  expect(result.summary).toContain("20.00");
  expect(result.summary).not.toContain("10.00");
});
