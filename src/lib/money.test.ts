import { afterEach, describe, expect, it, vi } from "vitest";
import { todayISO } from "./money";

afterEach(() => {
  vi.useRealTimers();
});

describe("todayISO (Asia/Kolkata business date)", () => {
  it.each([
    { instant: "2026-03-31T18:29:59.999Z", expected: "2026-03-31" },
    { instant: "2026-03-31T18:30:00.000Z", expected: "2026-04-01" },
    { instant: "2026-03-31T19:00:00.000Z", expected: "2026-04-01" },
    { instant: "2026-10-31T18:29:59.999Z", expected: "2026-10-31" },
    { instant: "2026-10-31T18:30:00.000Z", expected: "2026-11-01" },
  ])("returns $expected at $instant", ({ instant, expected }) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    expect(todayISO()).toBe(expected);
  });
});
