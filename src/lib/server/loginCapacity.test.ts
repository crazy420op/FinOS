import { afterEach, describe, expect, it, vi } from "vitest";
const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("./authDb", () => ({ authPool: () => ({ query }) }));
import { login } from "./auth";
import { POST } from "../../app/api/auth/login/route";
const state = globalThis as unknown as { finosLoginFailures: Map<string, { count: number; firstAt: number; blockedUntil?: number }> };
afterEach(() => { state.finosLoginFailures.clear(); vi.restoreAllMocks(); query.mockReset(); });

describe("login resource admission", () => {
  it("rejects overload before database or password work, then releases capacity", async () => {
    let finish!: (value: { rows: [] }) => void;
    const pending = new Promise<{ rows: [] }>(resolve => { finish = resolve; });
    query.mockReturnValue(pending);
    const first = login("capacity-one@test.invalid", "wrong");
    const second = login("capacity-two@test.invalid", "wrong");
    const results = Promise.allSettled([first, second]);
    await expect(login("capacity-third@test.invalid", "wrong")).rejects.toMatchObject({ status: 429, retryAfterSeconds: 2 });
    expect(query).toHaveBeenCalledTimes(2);
    finish({ rows: [] });
    expect((await results).every(result => result.status === "rejected")).toBe(true);
    query.mockRejectedValue(new Error("database unavailable"));
    await expect(login("capacity-fourth@test.invalid", "wrong")).rejects.toThrow("database unavailable");
    await expect(login("capacity-fifth@test.invalid", "wrong")).rejects.toThrow("database unavailable");
    expect(query).toHaveBeenCalledTimes(4);
  });

  it("returns actionable HTTP backpressure with Retry-After", async () => {
    const counters = globalThis as unknown as { finosActiveLogins: number };
    counters.finosActiveLogins = 2;
    try {
      const response = await POST(new Request("https://app.test/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "busy@test.invalid", password: "wrong" }) }));
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("2");
      expect(await response.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
      expect(query).not.toHaveBeenCalled();
    } finally { counters.finosActiveLogins = 0; }
  });

  it("bounds failure tracking without evicting active account lockouts", async () => {
    const now = Date.now();
    for (let index = 0; index < 5000; index++) state.finosLoginFailures.set(`tracked-${index}@test.invalid`, { count: 5, firstAt: now, blockedUntil: now + 900000 });
    await expect(login("new-address@test.invalid", "wrong")).rejects.toMatchObject({ status: 429 });
    expect(state.finosLoginFailures.size).toBe(5000);
    expect(query).not.toHaveBeenCalled();
    await expect(login("tracked-0@test.invalid", "wrong")).rejects.toMatchObject({ status: 429 });
    expect(state.finosLoginFailures.has("tracked-0@test.invalid")).toBe(true);
  });

  it("reclaims expired failure slots before admitting a new address", async () => {
    const expired = Date.now() - 900001;
    for (let index = 0; index < 5000; index++) state.finosLoginFailures.set(`expired-${index}`, { count: 1, firstAt: expired });
    query.mockRejectedValue(new Error("database unavailable"));
    await expect(login("fresh@test.invalid", "wrong")).rejects.toThrow("database unavailable");
    expect(query).toHaveBeenCalledOnce();
    expect(state.finosLoginFailures.size).toBe(0);
  });
});
