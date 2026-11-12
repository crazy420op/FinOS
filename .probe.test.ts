import { describe, expect, it, vi } from "vitest";

const mockReminderJobs = vi.hoisted(() => ({
  queueReminderJob: vi.fn(),
  executeReminderJob: vi.fn(),
}));

vi.mock("@/lib/server/reminderJob", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/reminderJob")>();
  return {
    ...actual,
    queueReminderJob: mockReminderJobs.queueReminderJob,
    executeReminderJob: mockReminderJobs.executeReminderJob,
  };
});

describe("probe", () => {
  it("actual reminderJob exports error classes", async () => {
    const mod = await import("@/lib/server/reminderJob");
    console.log("KEYS:", Object.keys(mod).sort().join(","));
    expect(mod.ReminderAmbiguousOutcomeError).toBeDefined();
  });
});
