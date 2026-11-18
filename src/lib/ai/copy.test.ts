import { describe, expect, it } from "vitest";
import { BANNED_CLAIMS, findBannedCopy, signalCopy, SIGNAL_COPY } from "./copy";

const STRING_KEYS = [
  "today",
  "subtitle",
  "viewSource",
  "acknowledge",
  "retry",
  "unavailable",
  "unavailableLabel",
  "checking",
  "nothingVerified",
  "allAcknowledged",
  "readOnly",
  "firstRunTitle",
  "firstRunBody",
  "firstRunDismiss",
] as const;

describe("assistant copy", () => {
  it("never uses a banned claim in any shipped locale", () => {
    for (const locale of ["en", "hi"] as const) {
      const copy = SIGNAL_COPY[locale];
      const strings: string[] = [
        ...STRING_KEYS.map((key) => copy[key]),
        ...Object.values(copy.severity),
        ...Object.values(copy.titles),
        ...Object.values(copy.ctas),
        ...Object.values(copy.factLabels),
        ...Object.values(copy.sourceLabel),
      ];
      for (const text of strings) {
        expect(findBannedCopy(text), `${locale}: ${text}`).toEqual([]);
      }
    }
  });

  it("detects an overclaim and returns the exact term", () => {
    expect(findBannedCopy("Invoice is paid and GST filed")).toEqual(["filed", "paid"]);
    expect(findBannedCopy("No action needed")).toEqual(["no action needed"]);
  });

  it("counts checks without claiming an all-clear", () => {
    expect(signalCopy("en").checksRan(6, 6)).toContain("6 checks ran");
    expect(signalCopy("en").checksRan(5, 6)).toContain("5 of 6");
    expect(signalCopy("hi").checksRan(5, 6)).toContain("5");
  });

  it("falls back to English for a locale without a reviewed deck", () => {
    expect(signalCopy("ta").today).toBe(signalCopy("en").today);
  });

  it("publishes the banned list for the copy lint", () => {
    expect(BANNED_CLAIMS).toContain("filed");
    expect(BANNED_CLAIMS).toContain("paid");
    expect(BANNED_CLAIMS).toContain("settled");
  });
});
