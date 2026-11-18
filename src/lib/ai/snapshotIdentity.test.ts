import { expect, it } from "vitest";
import { signalSnapshotIdentity, type AttentionSignal } from "./signals";
it("binds narration to the displayed facts even when date and signal ID match", () => {
  const signal = { id: "stock.low", period: "2026-11", asOf: "2026-11-17", severity: "attention", facts: [{ label: "itemsLow", kind: "count", value: "2" }], acknowledgementKey: "stock:2" } as AttentionSignal;
  const identity = signalSnapshotIdentity(signal);
  expect(signalSnapshotIdentity({ ...signal, facts: [{ ...signal.facts[0], value: "3" }] })).not.toBe(identity);
  expect(signalSnapshotIdentity({ ...signal, freshness: { maxAgeMinutes: 240, stale: false, generatedAt: "later", expiresAt: "later" } })).toBe(identity);
});
