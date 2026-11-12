import { describe, expect, it } from "vitest";
import { emptyContext } from "@/lib/copilot/types";
import { canonicalAssistantAction, reportForAction, suggestionsForModule } from "./actions";

describe("local assistant action boundary", () => {
  const context = emptyContext({ permissions: ["sales.view"], selectedPeriod: "2026-10" });
  it("derives filters and navigation from the ID, ignoring supplied targets", () => {
    expect(canonicalAssistantAction({ id: "filter.invoices.overdue", kind: "filter", targetModule: "inventory", trigger: "newPayment", filter: { kind: "items", lowStockOnly: true } }, context)).toEqual({
      id: "filter.invoices.overdue", kind: "filter", targetModule: "sales", trigger: undefined,
      filter: { kind: "invoices", collectionState: "overdue" },
    });
  });
  it("fails closed for unknown IDs and missing permissions", () => {
    expect(canonicalAssistantAction({ id: "delete.invoice" } as never, context)).toBeNull();
    expect(canonicalAssistantAction({ id: "act.newPayment", kind: "open-dialog" }, context)).toBeNull();
  });
  it("rechecks permissions and period hints when an action is selected", () => {
    expect(canonicalAssistantAction({ id: "act.newInvoice", kind: "open-dialog" }, emptyContext({
      permissions: ["sales.draft"], selectedPeriod: "2026-10", periodLocks: { "2026-10": { locked: true } },
    }))).toBeNull();
  });
  it("maps only supported explain actions to fixed reads", () => {
    expect(reportForAction("explain.tax")).toBe("tax");
    expect(reportForAction("act.newPayment")).toBeNull();
  });
  it("offers module-specific prompts without executing anything", () => {
    expect(suggestionsForModule("sales")).toContain("Show overdue invoices");
    expect(suggestionsForModule("gst")).toContain("Explain tax");
  });
});
