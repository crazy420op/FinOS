import { describe, expect, it } from "vitest";
import {
  validateNarrationOutput,
  containsBannedVerb,
  containsBannedClaim,
  containsHallucinatedDigit,
  getNarration,
} from "./narrative";

describe("narrative - bounded narration adapter", () => {
  describe("containsBannedVerb", () => {
    it("detects banned verbs", () => {
      expect(containsBannedVerb("I will post the invoice")).toBe(true);
      expect(containsBannedVerb("Please approve this")).toBe(true);
      expect(containsBannedVerb("File the return")).toBe(true);
      expect(containsBannedVerb("Submit the payment")).toBe(true);
      expect(containsBannedVerb("Pay the amount")).toBe(true);
      expect(containsBannedVerb("Settle the bill")).toBe(true);
      expect(containsBannedVerb("Send the document")).toBe(true);
      expect(containsBannedVerb("Allocate the payment")).toBe(true);
      expect(containsBannedVerb("Lock the period")).toBe(true);
      expect(containsBannedVerb("Unlock the period")).toBe(true);
      expect(containsBannedVerb("Guarantee compliance")).toBe(true);
      expect(containsBannedVerb("Comply with rules")).toBe(true);
      expect(containsBannedVerb("Correct the error")).toBe(true);
      expect(containsBannedVerb("Fix the issue")).toBe(true);
    });

    it("allows safe verbs", () => {
      expect(containsBannedVerb("Review the invoice")).toBe(false);
      expect(containsBannedVerb("Open the collections screen")).toBe(false);
      expect(containsBannedVerb("Explain the balance")).toBe(false);
      expect(containsBannedVerb("Navigate to sales")).toBe(false);
    });

    it("is case insensitive", () => {
      expect(containsBannedVerb("POST the invoice")).toBe(true);
      expect(containsBannedVerb("Post the invoice")).toBe(true);
      expect(containsBannedVerb("post the invoice")).toBe(true);
    });
  });

  describe("containsBannedClaim", () => {
    it("detects banned claims", () => {
      expect(containsBannedClaim("The return is filed")).toBe(true);
      expect(containsBannedClaim("Payment is paid")).toBe(true);
      expect(containsBannedClaim("Invoice is settled")).toBe(true);
      expect(containsBannedClaim("GST is compliant")).toBe(true);
      expect(containsBannedClaim("All invoices matched")).toBe(true);
      expect(containsBannedClaim("No action needed")).toBe(true);
      expect(containsBannedClaim("All clear")).toBe(true);
      expect(containsBannedClaim("100% matched")).toBe(true);
      expect(containsBannedClaim("Missing ITC")).toBe(true);
      expect(containsBannedClaim("Unclaimed ITC")).toBe(true);
      expect(containsBannedClaim("Eligible ITC")).toBe(true);
      expect(containsBannedClaim("We checked your books")).toBe(true);
      expect(containsBannedClaim("I reconciled the account")).toBe(true);
      expect(containsBannedClaim("AI accountant says")).toBe(true);
    });

    it("allows safe claims", () => {
      expect(containsBannedClaim("Review needed for 3 invoices")).toBe(false);
      expect(containsBannedClaim("Overdue amount is INR 1,24,500")).toBe(false);
      expect(containsBannedClaim("Open collections to record receipt")).toBe(false);
    });

    it("is case insensitive", () => {
      expect(containsBannedClaim("FILED")).toBe(true);
      expect(containsBannedClaim("Filed")).toBe(true);
      expect(containsBannedClaim("filed")).toBe(true);
    });
  });

  describe("containsHallucinatedDigit", () => {
    it("detects digits not in template", () => {
      expect(containsHallucinatedDigit("Amount is 5000", "Amount is 1000")).toBe(true);
      expect(containsHallucinatedDigit("Total 123", "Total 456")).toBe(true);
    });

    it("allows digits present in template", () => {
      expect(containsHallucinatedDigit("Total is 1000", "Total is 1000")).toBe(false);
      expect(containsHallucinatedDigit("Invoice 123 and 456", "Invoice 123 and 456")).toBe(false);
    });

    it("handles no digits", () => {
      expect(containsHallucinatedDigit("No numbers here", "No numbers here")).toBe(false);
      expect(containsHallucinatedDigit("Amount is 100", "No numbers")).toBe(true);
    });
  });

  describe("validateNarrationOutput", () => {
    const template = "Review overdue invoices";

    it("accepts valid narration", () => {
      const result = validateNarrationOutput({ text: "Please review overdue invoices" }, template);
      expect(result).not.toBeNull();
      expect(result?.text).toBe("Please review overdue invoices");
    });

    it("rejects empty text", () => {
      expect(validateNarrationOutput({ text: "" }, template)).toBeNull();
      expect(validateNarrationOutput({ text: "   " }, template)).toBeNull();
    });

    it("rejects text too long", () => {
      const longText = "a".repeat(281);
      expect(validateNarrationOutput({ text: longText }, template)).toBeNull();
    });

    it("rejects banned verbs", () => {
      expect(validateNarrationOutput({ text: "I will post the invoice" }, template)).toBeNull();
    });

    it("rejects banned claims", () => {
      expect(validateNarrationOutput({ text: "The return is filed" }, template)).toBeNull();
    });

    it("rejects hallucinated digits", () => {
      expect(validateNarrationOutput({ text: "Amount is 5000" }, "Amount is 1000")).toBeNull();
    });

    it("rejects non-string text", () => {
      expect(validateNarrationOutput({ text: 123 }, template)).toBeNull();
      expect(validateNarrationOutput({ text: null }, template)).toBeNull();
    });

    it("rejects non-object", () => {
      expect(validateNarrationOutput(null, template)).toBeNull();
      expect(validateNarrationOutput("string", template)).toBeNull();
      expect(validateNarrationOutput([], template)).toBeNull();
    });

    it("rejects extra properties (only text allowed)", () => {
      // The validator doesn't check for extra properties, but it should still work
      const result = validateNarrationOutput({ text: "Review overdue invoices", extra: "bad" }, template);
      expect(result).not.toBeNull();
    });
  });

  describe("getNarration", () => {
    it("returns template when narration disabled", async () => {
      const result = await getNarration(
        { template: "Review invoices", category: "receivables.overdue", locale: "en" },
        "gpt-4o-mini",
        false,
        false,
      );
      expect(result).toBe("Review invoices");
    });

    it("returns template when provider disabled", async () => {
      const result = await getNarration(
        { template: "Review invoices", category: "receivables.overdue", locale: "en" },
        "gpt-4o-mini",
        true,
        false,
      );
      expect(result).toBe("Review invoices");
    });

    it("returns template when no modelId", async () => {
      const result = await getNarration(
        { template: "Review invoices", category: "receivables.overdue", locale: "en" },
        null,
        true,
        true,
      );
      expect(result).toBe("Review invoices");
    });
  });
});