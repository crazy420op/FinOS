import { describe, expect, it } from "vitest";
import {
  getScaffold,
  renderDeterministicNarration,
  isNarratableSignal,
  getNarratableSignalIds,
  type NarrationScaffold,
  type RenderedNarration,
} from "./narrationScaffold";
import type { AttentionSignal } from "./signals";

describe("narrationScaffold - deterministic bilingual templates", () => {
  const mockSignal: AttentionSignal = {
    id: "receivables.overdue",
    severity: "attention",
    cadence: "chronic",
    period: "2026-11",
    asOf: "2026-11-15",
    facts: [
      { label: "partiesOverdue", value: "2", kind: "count" },
      { label: "outstanding", value: "INR 1,41,600.00", kind: "money" },
    ],
    source: { label: "receivables-aging", path: "/api/v1/reports/ar-aging?to=2026-11-15" },
    next: { actionId: "nav.collections", label: "Review collections" },
    freshness: { maxAgeMinutes: 240, stale: false, generatedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 240 * 60 * 1000).toISOString() },
    acknowledgementKey: "receivables:2026-11-15:2:14160000",
    amountPaise: "14160000",
    narrationEligible: true,
  };

  describe("getScaffold", () => {
    it("returns scaffold for receivables.overdue in English", () => {
      const scaffold = getScaffold("receivables.overdue", "en");
      expect(scaffold).not.toBeNull();
      expect(scaffold?.signalId).toBe("receivables.overdue");
      expect(scaffold?.locale).toBe("en");
      expect(scaffold?.factLabels).toEqual(["partiesOverdue", "outstanding"]);
      expect(scaffold?.ctaLabel).toBe("Review collections");
    });

    it("returns scaffold for receivables.overdue in Hindi", () => {
      const scaffold = getScaffold("receivables.overdue", "hi");
      expect(scaffold).not.toBeNull();
      expect(scaffold?.locale).toBe("hi");
      expect(scaffold?.ctaLabel).toBe("वसूली देखें");
    });

    it("returns scaffold for money.unmatched", () => {
      const scaffold = getScaffold("money.unmatched", "en");
      expect(scaffold).not.toBeNull();
      expect(scaffold?.factLabels).toEqual(["itemsToReview", "unmatchedAmount"]);
      expect(scaffold?.ctaLabel).toBe("Review reconciliation");
    });

    it("returns scaffold for stock.low", () => {
      const scaffold = getScaffold("stock.low", "en");
      expect(scaffold).not.toBeNull();
      expect(scaffold?.factLabels).toEqual(["itemsLow", "itemsOut"]);
      expect(scaffold?.ctaLabel).toBe("Review stock");
    });

    it("returns scaffold for payables.due", () => {
      const scaffold = getScaffold("payables.due", "en");
      expect(scaffold).not.toBeNull();
      expect(scaffold?.factLabels).toEqual(["partiesDue", "payable"]);
      expect(scaffold?.ctaLabel).toBe("Review purchases");
    });

    it("returns scaffold for period.close", () => {
      const scaffold = getScaffold("period.close", "en");
      expect(scaffold).not.toBeNull();
      expect(scaffold?.factLabels).toEqual(["status", "closedOn"]);
      expect(scaffold?.ctaLabel).toBe("Review periods");
    });

    it("returns null for gst.readiness (excluded from narration)", () => {
      const scaffold = getScaffold("gst.readiness", "en");
      expect(scaffold).toBeNull();
    });

    it("returns null for unknown signal ID", () => {
      const scaffold = getScaffold("unknown.signal" as any, "en");
      expect(scaffold).toBeNull();
    });
  });

  describe("renderDeterministicNarration", () => {
    it("renders English template for receivables.overdue", () => {
      const result = renderDeterministicNarration(mockSignal, "en");
      expect(result.text).toContain("2 parties overdue");
      expect(result.text).toContain("INR 1,41,600.00");
      expect(result.text).toContain("Review collections");
      expect(result.source).toBe("template");
      expect(result.assisted).toBe(false);
      expect(result.signalId).toBe("receivables.overdue");
      expect(result.period).toBe("2026-11");
      expect(result.locale).toBe("en");
      expect(result.asOf).toBe("2026-11-15");
    });

    it("renders Hindi template for receivables.overdue", () => {
      const result = renderDeterministicNarration(mockSignal, "hi");
      expect(result.text).toContain("पार्टियाँ बकाया");
      expect(result.text).toContain("INR 1,41,600.00");
      expect(result.text).toContain("वसूली देखें");
      expect(result.locale).toBe("hi");
    });

    it("renders money.unmatched template", () => {
      const moneySignal: AttentionSignal = {
        ...mockSignal,
        id: "money.unmatched",
        facts: [
          { label: "itemsToReview", value: "5", kind: "count" },
          { label: "unmatchedAmount", value: "INR 2,500.00", kind: "money" },
        ],
        acknowledgementKey: "money:2026-11-15:5:250000:0:0",
      };
      const result = renderDeterministicNarration(moneySignal, "en");
      expect(result.text).toContain("5 items to review");
      expect(result.text).toContain("INR 2,500.00");
      expect(result.text).toContain("Review reconciliation");
    });

    it("renders stock.low template", () => {
      const stockSignal: AttentionSignal = {
        ...mockSignal,
        id: "stock.low",
        facts: [
          { label: "itemsLow", value: "3", kind: "count" },
          { label: "itemsOut", value: "1", kind: "count" },
        ],
        acknowledgementKey: "stock:2026-11-15:3:1",
      };
      const result = renderDeterministicNarration(stockSignal, "en");
      expect(result.text).toContain("3 items at or below reorder");
      expect(result.text).toContain("1 out of stock");
      expect(result.text).toContain("Review stock");
    });

    it("renders payables.due template", () => {
      const payablesSignal: AttentionSignal = {
        ...mockSignal,
        id: "payables.due",
        facts: [
          { label: "partiesDue", value: "4", kind: "count" },
          { label: "payable", value: "INR 5,000.00", kind: "money" },
        ],
        acknowledgementKey: "payables:2026-11-15:4:500000",
      };
      const result = renderDeterministicNarration(payablesSignal, "en");
      expect(result.text).toContain("4 suppliers due");
      expect(result.text).toContain("INR 5,000.00");
      expect(result.text).toContain("Review purchases");
    });

    it("renders period.close template", () => {
      const periodSignal: AttentionSignal = {
        ...mockSignal,
        id: "period.close",
        facts: [
          { label: "status", value: "Locked", kind: "state" },
          { label: "closedOn", value: "01 Nov 2026", kind: "date" },
        ],
        acknowledgementKey: "period:2026-11:closed:2026-11-01T06:00:00.000Z",
      };
      const result = renderDeterministicNarration(periodSignal, "en");
      expect(result.text).toContain("Period Locked");
      expect(result.text).toContain("01 Nov 2026");
      expect(result.text).toContain("Review periods");
    });

    it("falls back to concatenation for unknown signal", () => {
      const unknownSignal: AttentionSignal = {
        ...mockSignal,
        id: "unknown.signal" as any,
        facts: [
          { label: "testFact", value: "testValue", kind: "text" },
        ],
      };
      const result = renderDeterministicNarration(unknownSignal, "en");
      expect(result.text).toContain("unknown.signal");
      expect(result.text).toContain("testFact: testValue");
      expect(result.source).toBe("template");
    });
  });

  describe("isNarratableSignal", () => {
    it("returns true for all narratable signals", () => {
      expect(isNarratableSignal("receivables.overdue")).toBe(true);
      expect(isNarratableSignal("money.unmatched")).toBe(true);
      expect(isNarratableSignal("stock.low")).toBe(true);
      expect(isNarratableSignal("payables.due")).toBe(true);
      expect(isNarratableSignal("period.close")).toBe(true);
    });

    it("returns false for gst.readiness", () => {
      expect(isNarratableSignal("gst.readiness")).toBe(false);
    });

    it("returns false for unknown signal", () => {
      expect(isNarratableSignal("unknown.signal" as any)).toBe(false);
    });
  });

  describe("getNarratableSignalIds", () => {
    it("returns correct list of narratable signal IDs", () => {
      const ids = getNarratableSignalIds();
      expect(ids).toEqual(["receivables.overdue", "money.unmatched", "stock.low", "payables.due", "period.close"]);
      expect(ids).not.toContain("gst.readiness");
      expect(ids.length).toBe(5);
    });
  });

  describe("Scaffold structure", () => {
    it("all scaffolds have required properties", () => {
      const narratableIds = getNarratableSignalIds();
      for (const id of narratableIds) {
        for (const locale of ["en", "hi"] as const) {
          const scaffold = getScaffold(id, locale);
          expect(scaffold).not.toBeNull();
          expect(scaffold?.signalId).toBe(id);
          expect(scaffold?.locale).toBe(locale);
          expect(typeof scaffold?.template).toBe("string");
          expect(scaffold?.template.length).toBeGreaterThan(0);
          expect(Array.isArray(scaffold?.factLabels)).toBe(true);
          expect(typeof scaffold?.ctaLabel).toBe("string");
          expect(scaffold?.ctaLabel.length).toBeGreaterThan(0);
        }
      }
    });

    it("templates contain all fact label placeholders", () => {
      const narratableIds = getNarratableSignalIds();
      for (const id of narratableIds) {
        for (const locale of ["en", "hi"] as const) {
          const scaffold = getScaffold(id, locale);
          expect(scaffold).not.toBeNull();
          for (const label of scaffold!.factLabels) {
            expect(scaffold!.template).toContain(`{${label}}`);
          }
          expect(scaffold!.template).toContain("{ctaLabel}");
        }
      }
    });
  });
});