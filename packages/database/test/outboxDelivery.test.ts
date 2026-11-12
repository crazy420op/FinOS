import { describe, expect, it } from "vitest";
import type { PoolClient } from "pg";
import type { OutboxMessage } from "@finos/domain";
import { Db } from "../src/pool.js";
import {
  OutboxDeliveryRepo,
  type ClaimResult,
  type FailOptions,
  type OutboxDeliveryRecord,
  type OutboxDeliveryStatus,
} from "../src/outboxDelivery.js";

/** Stand-in Db that passes client to withBusiness callback */
function fakeDb(client: PoolClient): Db {
  return {
    withBusiness: async <T>(businessId: string, fn: (c: PoolClient) => Promise<T>): Promise<T> => {
      // Simulate tenant context setting
      await client.query("SELECT set_config('finos.business_id', $1, true)", [businessId]);
      return fn(client);
    },
  } as unknown as Db;
}

interface LoggedQuery {
  text: string;
  values?: unknown[];
}

function recordingClient(
  queryHandler: (text: string, values?: unknown[]) => { rows: unknown[]; rowCount?: number },
): { client: PoolClient; queries: LoggedQuery[] } {
  const queries: LoggedQuery[] = [];
  const client = {
    async query(text: string, values?: unknown[]) {
      queries.push({ text, values });
      return queryHandler(text, values);
    },
  } as unknown as PoolClient;
  return { client, queries };
}

describe("OutboxDeliveryRepo", () => {
  const BIZ_A = "11111111-1111-1111-1111-111111111111";
  const BIZ_B = "22222222-2222-2222-2222-222222222222";
  const MSG_ID = "outbox_inv_123_invoice.posted_2026-11-12T00:00:00Z";

  describe("Validation & Boundaries", () => {
    const { client } = recordingClient(() => ({ rows: [], rowCount: 0 }));
    const repo = new OutboxDeliveryRepo(fakeDb(client));

    it("rejects invalid businessId", async () => {
      await expect(repo.prepare("")).rejects.toThrow(/businessId/i);
      await expect(repo.claim("   ")).rejects.toThrow(/businessId/i);
      await expect(repo.heartbeat("", MSG_ID, "tok")).rejects.toThrow(/businessId/i);
      await expect(repo.complete("", MSG_ID, "tok")).rejects.toThrow(/businessId/i);
      await expect(repo.fail("", MSG_ID, "tok")).rejects.toThrow(/businessId/i);
    });

    it("rejects invalid limit in prepare", async () => {
      await expect(repo.prepare(BIZ_A, 0)).rejects.toThrow(/limit/i);
      await expect(repo.prepare(BIZ_A, -5)).rejects.toThrow(/limit/i);
      await expect(repo.prepare(BIZ_A, 1.5)).rejects.toThrow(/limit/i);
      await expect(repo.prepare(BIZ_A, 5000)).rejects.toThrow(/limit/i);
    });

    it("rejects invalid leaseMs in claim and heartbeat", async () => {
      await expect(repo.claim(BIZ_A, 0)).rejects.toThrow(/leaseMs/i);
      await expect(repo.claim(BIZ_A, -1000)).rejects.toThrow(/leaseMs/i);
      await expect(repo.claim(BIZ_A, 500)).rejects.toThrow(/leaseMs/i); // under 1000ms
      await expect(repo.heartbeat(BIZ_A, MSG_ID, "tok", 100)).rejects.toThrow(/leaseMs/i);
    });

    it("rejects invalid messageId or token", async () => {
      await expect(repo.heartbeat(BIZ_A, "", "tok")).rejects.toThrow(/messageId/i);
      await expect(repo.heartbeat(BIZ_A, MSG_ID, "")).rejects.toThrow(/token/i);
      await expect(repo.complete(BIZ_A, "", "tok")).rejects.toThrow(/messageId/i);
      await expect(repo.complete(BIZ_A, MSG_ID, "")).rejects.toThrow(/token/i);
      await expect(repo.fail(BIZ_A, "", "tok")).rejects.toThrow(/messageId/i);
      await expect(repo.fail(BIZ_A, MSG_ID, "")).rejects.toThrow(/token/i);
    });

    it("rejects negative retryMs in fail", async () => {
      await expect(repo.fail(BIZ_A, MSG_ID, "tok", -1)).rejects.toThrow(/retryMs/i);
      await expect(repo.fail(BIZ_A, MSG_ID, "tok", { retryMs: -100 })).rejects.toThrow(/retryMs/i);
    });
  });

  describe("SQL query contract and RLS enforcement", () => {
    it("prepare executes bounded insert with ON CONFLICT and sequence ordering", async () => {
      const { client, queries } = recordingClient((text) => {
        if (text.includes("INSERT INTO finos.outbox_delivery")) {
          return { rows: [{ id: "msg_1" }, { id: "msg_2" }], rowCount: 2 };
        }
        return { rows: [], rowCount: 0 };
      });
      const repo = new OutboxDeliveryRepo(fakeDb(client));

      const count = await repo.prepare(BIZ_A, 50);
      expect(count).toBe(2);

      // Verify tenant context set
      expect(queries[0]!.text).toContain("set_config");
      expect(queries[0]!.values).toEqual([BIZ_A]);

      // Verify INSERT query contract
      const insertQuery = queries.find((q) => q.text.includes("INSERT INTO finos.outbox_delivery"));
      expect(insertQuery).toBeDefined();
      expect(insertQuery!.text).toContain("ON CONFLICT (business_id, id) DO NOTHING");
      expect(insertQuery!.text).toContain("ORDER BY o.sequence ASC");
      expect(insertQuery!.text).toContain("LIMIT $2");
      expect(insertQuery!.values).toEqual([BIZ_A, 50, null]);
    });

    it("claim atomically deadletters expired fifth claims and uses SELECT FOR UPDATE SKIP LOCKED", async () => {
      const candidateRow = {
        id: MSG_ID,
        attempts: 1,
        max_attempts: 5,
        aggregate_type: "invoice",
        aggregate_id: "inv_123",
        event_type: "invoice.posted",
        payload: { number: "INV-001", total: 1000 },
        sequence: "42",
        created_at: new Date("2026-11-12T06:00:00Z"),
      };

      const { client, queries } = recordingClient((text) => {
        if (text.includes("SELECT") && text.includes("FOR UPDATE OF d SKIP LOCKED")) {
          return { rows: [candidateRow], rowCount: 1 };
        }
        if (text.includes("UPDATE finos.outbox_delivery")) {
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      });
      const repo = new OutboxDeliveryRepo(fakeDb(client));

      const result = await repo.claim(BIZ_A, 15000);
      expect(result).toBeDefined();
      expect(result?.message.id).toBe(MSG_ID);
      expect(result?.message.businessId).toBe(BIZ_A);
      expect(result?.message.sequence).toBe(42n);
      expect(typeof result?.token).toBe("string");
      expect(result?.token.length).toBeGreaterThan(10);

      // 1. Check deadletter sweep for expired max_attempts
      const deadletterQuery = queries.find(
        (q) => q.text.includes("UPDATE finos.outbox_delivery") && q.text.includes("status = 'DEAD'"),
      );
      expect(deadletterQuery).toBeDefined();
      expect(deadletterQuery!.text).toContain("attempts >= max_attempts");
      expect(deadletterQuery!.text).toContain("lease_until <= clock_timestamp()");

      // 2. Check candidate query uses SKIP LOCKED and sequence order
      const selectQuery = queries.find((q) => q.text.includes("FOR UPDATE OF d SKIP LOCKED"));
      expect(selectQuery).toBeDefined();
      expect(selectQuery!.text).toContain("ORDER BY o.sequence ASC");
      expect(selectQuery!.text).toContain("d.attempts < d.max_attempts");

      // 3. Check update query sets RUNNING and increments attempts
      const claimUpdate = queries.find(
        (q) => q.text.includes("status = 'RUNNING'") && q.text.includes("attempts = attempts + 1"),
      );
      expect(claimUpdate).toBeDefined();
      expect(claimUpdate!.values).toEqual([BIZ_A, MSG_ID, result!.token, 15000]);
    });

    it("claim returns undefined when no candidate is available", async () => {
      const { client } = recordingClient(() => ({ rows: [], rowCount: 0 }));
      const repo = new OutboxDeliveryRepo(fakeDb(client));

      const result = await repo.claim(BIZ_A);
      expect(result).toBeUndefined();
    });

    it("heartbeat verifies claim_token, RUNNING status, and unexpired lease", async () => {
      const { client, queries } = recordingClient(() => ({ rows: [], rowCount: 1 }));
      const repo = new OutboxDeliveryRepo(fakeDb(client));

      const ok = await repo.heartbeat(BIZ_A, MSG_ID, "fencing-token-xyz", 45000);
      expect(ok).toBe(true);

      const hbQuery = queries.find((q) => q.text.includes("SET lease_until = clock_timestamp() +"));
      expect(hbQuery).toBeDefined();
      expect(hbQuery!.text).toContain("claim_token = $3");
      expect(hbQuery!.text).toContain("status = 'RUNNING'");
      expect(hbQuery!.text).toContain("lease_until > clock_timestamp()");
      expect(hbQuery!.values).toEqual([BIZ_A, MSG_ID, "fencing-token-xyz", 45000]);
    });

    it("complete verifies unexpired lease and marks status DONE", async () => {
      const { client, queries } = recordingClient(() => ({ rows: [], rowCount: 1 }));
      const repo = new OutboxDeliveryRepo(fakeDb(client));

      const ok = await repo.complete(BIZ_A, MSG_ID, "token-123");
      expect(ok).toBe(true);

      const completeQuery = queries.find((q) => q.text.includes("status = 'DONE'"));
      expect(completeQuery).toBeDefined();
      expect(completeQuery!.text).toContain("claim_token = $3");
      expect(completeQuery!.text).toContain("lease_until > clock_timestamp()");
      expect(completeQuery!.text).toContain("lease_until = NULL");
      expect(completeQuery!.text).toContain("claim_token = NULL");
      expect(completeQuery!.values).toEqual([BIZ_A, MSG_ID, "token-123"]);
    });

    it("fail handles retry backoff and error code", async () => {
      const { client, queries } = recordingClient(() => ({ rows: [], rowCount: 1 }));
      const repo = new OutboxDeliveryRepo(fakeDb(client));

      const ok = await repo.fail(BIZ_A, MSG_ID, "token-123", {
        errorCode: "EXTERNAL_TIMEOUT",
        retryMs: 60000,
      });
      expect(ok).toBe(true);

      const failQuery = queries.find((q) => q.text.includes("SET status = CASE WHEN $6::boolean OR attempts >= max_attempts"));
      expect(failQuery).toBeDefined();
      expect(failQuery!.text).toContain("available_at = CASE WHEN attempts >= max_attempts");
      expect(failQuery!.text).toContain("claim_token = $3");
      expect(failQuery!.text).toContain("lease_until > clock_timestamp()");
      expect(failQuery!.values).toEqual([BIZ_A, MSG_ID, "token-123", 60000, "EXTERNAL_TIMEOUT", false]);
    });
  });

  describe("Fencing and Lifecycle State Simulator", () => {
    // In-memory state machine modeling Postgres RLS & row state
    interface DeliveryState {
      businessId: string;
      id: string;
      status: OutboxDeliveryStatus;
      attempts: number;
      maxAttempts: number;
      leaseUntil: number | null; // epoch ms
      claimToken: string | null;
      availableAt: number; // epoch ms
      lastErrorCode: string | null;
    }

    interface OutboxRow {
      businessId: string;
      id: string;
      aggregateType: string;
      aggregateId: string;
      eventType: string;
      payload: unknown;
      sequence: bigint;
      createdAt: string;
    }

    class MockPgEnvironment {
      outbox: OutboxRow[] = [];
      deliveries: Map<string, DeliveryState> = new Map();
      nowMs: number = 1_000_000;

      key(b: string, id: string) {
        return `${b}:${id}`;
      }

      createClient(): PoolClient {
        let currentBusiness: string | null = null;

        return {
          query: async (text: string, values?: unknown[]) => {
            // 1. set_config
            if (text.includes("set_config('finos.business_id'")) {
              currentBusiness = values![0] as string;
              return { rows: [], rowCount: 1 };
            }

            if (!currentBusiness) {
              throw new Error("RLS violation: tenant context not set");
            }

            // 2. prepare: INSERT INTO finos.outbox_delivery SELECT ...
            if (text.includes("INSERT INTO finos.outbox_delivery")) {
              const b = values![0] as string;
              const limit = values![1] as number;
              const missing = this.outbox
                .filter((o) => o.businessId === b && !this.deliveries.has(this.key(b, o.id)))
                .sort((a, b) => (a.sequence < b.sequence ? -1 : 1))
                .slice(0, limit);

              for (const m of missing) {
                this.deliveries.set(this.key(b, m.id), {
                  businessId: b,
                  id: m.id,
                  status: "PENDING",
                  attempts: 0,
                  maxAttempts: 5,
                  leaseUntil: null,
                  claimToken: null,
                  availableAt: this.nowMs,
                  lastErrorCode: null,
                });
              }
              return { rows: missing.map((m) => ({ id: m.id })), rowCount: missing.length };
            }

            // 3. Deadletter sweep in claim
            if (text.includes("status = 'DEAD'") && text.includes("attempts >= max_attempts")) {
              const b = values![0] as string;
              let count = 0;
              for (const d of this.deliveries.values()) {
                if (
                  d.businessId === b &&
                  d.status === "RUNNING" &&
                  d.leaseUntil !== null &&
                  d.leaseUntil <= this.nowMs &&
                  d.attempts >= d.maxAttempts
                ) {
                  d.status = "DEAD";
                  d.leaseUntil = null;
                  d.claimToken = null;
                  d.lastErrorCode = d.lastErrorCode ?? "EXPIRED_MAX_ATTEMPTS";
                  count++;
                }
              }
              return { rows: [], rowCount: count };
            }

            // 4. Candidate SELECT in claim
            if (text.includes("FOR UPDATE OF d SKIP LOCKED")) {
              const b = values![0] as string;
              const candidates = [...this.deliveries.values()]
                .filter((d) => {
                  if (d.businessId !== b) return false;
                  if (d.attempts >= d.maxAttempts) return false;
                  if (d.status === "PENDING" && d.availableAt <= this.nowMs) return true;
                  if (d.status === "RUNNING" && d.leaseUntil !== null && d.leaseUntil <= this.nowMs) return true;
                  return false;
                })
                .sort((a, b) => {
                  const seqA = this.outbox.find((o) => o.id === a.id)?.sequence ?? 0n;
                  const seqB = this.outbox.find((o) => o.id === b.id)?.sequence ?? 0n;
                  return seqA < seqB ? -1 : 1;
                });

              if (candidates.length === 0) return { rows: [], rowCount: 0 };
              const winner = candidates[0]!;
              const outboxMsg = this.outbox.find((o) => o.id === winner.id)!;
              return {
                rows: [
                  {
                    id: winner.id,
                    attempts: winner.attempts,
                    max_attempts: winner.maxAttempts,
                    aggregate_type: outboxMsg.aggregateType,
                    aggregate_id: outboxMsg.aggregateId,
                    event_type: outboxMsg.eventType,
                    payload: outboxMsg.payload,
                    sequence: outboxMsg.sequence.toString(),
                    created_at: new Date(outboxMsg.createdAt),
                  },
                ],
                rowCount: 1,
              };
            }

            // 5. Claim UPDATE
            if (text.includes("SET status = 'RUNNING'") && text.includes("attempts = attempts + 1")) {
              const b = values![0] as string;
              const id = values![1] as string;
              const token = values![2] as string;
              const leaseMs = values![3] as number;
              const d = this.deliveries.get(this.key(b, id));
              if (d) {
                d.status = "RUNNING";
                d.attempts += 1;
                d.claimToken = token;
                d.leaseUntil = this.nowMs + leaseMs;
                return { rows: [], rowCount: 1 };
              }
              return { rows: [], rowCount: 0 };
            }

            // 6. Heartbeat UPDATE
            if (text.includes("SET lease_until = clock_timestamp() +") && text.includes("claim_token = $3")) {
              const b = values![0] as string;
              const id = values![1] as string;
              const token = values![2] as string;
              const leaseMs = values![3] as number;
              const d = this.deliveries.get(this.key(b, id));
              if (
                d &&
                d.businessId === b &&
                d.status === "RUNNING" &&
                d.claimToken === token &&
                d.leaseUntil !== null &&
                d.leaseUntil > this.nowMs
              ) {
                d.leaseUntil = this.nowMs + leaseMs;
                return { rows: [], rowCount: 1 };
              }
              return { rows: [], rowCount: 0 };
            }

            // 7. Complete UPDATE
            if (text.includes("status = 'DONE'") && text.includes("claim_token = $3")) {
              const b = values![0] as string;
              const id = values![1] as string;
              const token = values![2] as string;
              const d = this.deliveries.get(this.key(b, id));
              if (
                d &&
                d.businessId === b &&
                d.status === "RUNNING" &&
                d.claimToken === token &&
                d.leaseUntil !== null &&
                d.leaseUntil > this.nowMs
              ) {
                d.status = "DONE";
                d.leaseUntil = null;
                d.claimToken = null;
                return { rows: [], rowCount: 1 };
              }
              return { rows: [], rowCount: 0 };
            }

            // 8. Fail UPDATE
            if (text.includes("SET status = CASE WHEN $6::boolean OR attempts >= max_attempts")) {
              const b = values![0] as string;
              const id = values![1] as string;
              const token = values![2] as string;
              const retryMs = values![3] as number;
              const errCode = (values![4] as string | undefined) ?? null;
              const d = this.deliveries.get(this.key(b, id));
              if (
                d &&
                d.businessId === b &&
                d.status === "RUNNING" &&
                d.claimToken === token &&
                d.leaseUntil !== null &&
                d.leaseUntil > this.nowMs
              ) {
                if (values![5] === true || d.attempts >= d.maxAttempts) {
                  d.status = "DEAD";
                  d.availableAt = this.nowMs;
                } else {
                  d.status = "PENDING";
                  d.availableAt = this.nowMs + retryMs;
                }
                d.leaseUntil = null;
                d.claimToken = null;
                if (errCode) d.lastErrorCode = errCode;
                return { rows: [], rowCount: 1 };
              }
              return { rows: [], rowCount: 0 };
            }

            // 9. getDelivery query (if used)
            if (text.includes("SELECT") && text.includes("FROM finos.outbox_delivery")) {
              const b = values![0] as string;
              const id = values![1] as string;
              const d = this.deliveries.get(this.key(b, id));
              if (!d) return { rows: [], rowCount: 0 };
              return {
                rows: [
                  {
                    business_id: d.businessId,
                    id: d.id,
                    status: d.status,
                    attempts: d.attempts,
                    max_attempts: d.maxAttempts,
                    lease_until: d.leaseUntil ? new Date(d.leaseUntil) : null,
                    claim_token: d.claimToken,
                    available_at: new Date(d.availableAt),
                    last_error_code: d.lastErrorCode,
                    created_at: new Date(this.nowMs),
                    updated_at: new Date(this.nowMs),
                  },
                ],
                rowCount: 1,
              };
            }

            return { rows: [], rowCount: 0 };
          },
        } as unknown as PoolClient;
      }
    }

    it("full happy path: prepare -> claim -> heartbeat -> complete", async () => {
      const env = new MockPgEnvironment();
      env.outbox.push({
        businessId: BIZ_A,
        id: MSG_ID,
        aggregateType: "bill",
        aggregateId: "bill_1",
        eventType: "bill.posted",
        payload: { amount: 5000 },
        sequence: 1n,
        createdAt: "2026-11-12T06:00:00.000Z",
      });

      const repo = new OutboxDeliveryRepo(fakeDb(env.createClient()));

      // 1. Prepare
      const enrolled = await repo.prepare(BIZ_A);
      expect(enrolled).toBe(1);

      // 2. Claim
      const claim = await repo.claim(BIZ_A, 30000);
      expect(claim).toBeDefined();
      expect(claim?.message.id).toBe(MSG_ID);
      expect(claim?.token).toBeDefined();

      const deliveryBefore = await repo.getDelivery(BIZ_A, MSG_ID);
      expect(deliveryBefore?.status).toBe("RUNNING");
      expect(deliveryBefore?.attempts).toBe(1);
      expect(deliveryBefore?.claimToken).toBe(claim?.token);

      // 3. Heartbeat extends lease
      env.nowMs += 10000;
      const hb = await repo.heartbeat(BIZ_A, MSG_ID, claim!.token, 30000);
      expect(hb).toBe(true);
      const deliveryAfterHb = await repo.getDelivery(BIZ_A, MSG_ID);
      expect(new Date(deliveryAfterHb!.leaseUntil!).getTime()).toBe(env.nowMs + 30000);

      // 4. Complete marks DONE
      const done = await repo.complete(BIZ_A, MSG_ID, claim!.token);
      expect(done).toBe(true);

      const deliveryFinal = await repo.getDelivery(BIZ_A, MSG_ID);
      expect(deliveryFinal?.status).toBe("DONE");
      expect(deliveryFinal?.claimToken).toBeUndefined();

      // Completed message is never claimed again
      const claimAgain = await repo.claim(BIZ_A);
      expect(claimAgain).toBeUndefined();
    });

    it("fencing: stale token is rejected for heartbeat, complete, and fail", async () => {
      const env = new MockPgEnvironment();
      env.outbox.push({
        businessId: BIZ_A,
        id: MSG_ID,
        aggregateType: "bill",
        aggregateId: "bill_1",
        eventType: "bill.posted",
        payload: { amount: 5000 },
        sequence: 1n,
        createdAt: "2026-11-12T06:00:00.000Z",
      });
      const repo = new OutboxDeliveryRepo(fakeDb(env.createClient()));
      await repo.prepare(BIZ_A);
      const claim = await repo.claim(BIZ_A, 30000);
      expect(claim).toBeDefined();

      // Try with wrong token
      const wrongToken = "bogus-stale-token";
      expect(await repo.heartbeat(BIZ_A, MSG_ID, wrongToken)).toBe(false);
      expect(await repo.complete(BIZ_A, MSG_ID, wrongToken)).toBe(false);
      expect(await repo.fail(BIZ_A, MSG_ID, wrongToken)).toBe(false);

      // Original token still works
      expect(await repo.complete(BIZ_A, MSG_ID, claim!.token)).toBe(true);
    });

    it("fencing: expired lease is rejected for complete and fail", async () => {
      const env = new MockPgEnvironment();
      env.outbox.push({
        businessId: BIZ_A,
        id: MSG_ID,
        aggregateType: "bill",
        aggregateId: "bill_1",
        eventType: "bill.posted",
        payload: {},
        sequence: 1n,
        createdAt: "2026-11-12T06:00:00.000Z",
      });
      const repo = new OutboxDeliveryRepo(fakeDb(env.createClient()));
      await repo.prepare(BIZ_A);
      const claim1 = await repo.claim(BIZ_A, 30000);

      // Advance clock past the lease (worker was stuck / GC paused / slow network)
      env.nowMs += 35000;

      // Old worker tries to complete - must be rejected!
      expect(await repo.complete(BIZ_A, MSG_ID, claim1!.token)).toBe(false);
      expect(await repo.fail(BIZ_A, MSG_ID, claim1!.token)).toBe(false);
      expect(await repo.heartbeat(BIZ_A, MSG_ID, claim1!.token)).toBe(false);

      // Second worker claims it: attempts increments to 2, receives a new token!
      const claim2 = await repo.claim(BIZ_A, 30000);
      expect(claim2).toBeDefined();
      expect(claim2?.token).not.toBe(claim1?.token);

      const delivery = await repo.getDelivery(BIZ_A, MSG_ID);
      expect(delivery?.attempts).toBe(2);

      // Second worker completes successfully
      expect(await repo.complete(BIZ_A, MSG_ID, claim2!.token)).toBe(true);
    });

    it("fail retry backoff persists available_at and prevents premature claim", async () => {
      const env = new MockPgEnvironment();
      env.outbox.push({
        businessId: BIZ_A,
        id: MSG_ID,
        aggregateType: "bill",
        aggregateId: "bill_1",
        eventType: "bill.posted",
        payload: {},
        sequence: 1n,
        createdAt: "2026-11-12T06:00:00.000Z",
      });
      const repo = new OutboxDeliveryRepo(fakeDb(env.createClient()));
      await repo.prepare(BIZ_A);

      const claim1 = await repo.claim(BIZ_A, 30000);
      // Handler fails with 45s backoff
      const failed = await repo.fail(BIZ_A, MSG_ID, claim1!.token, {
        retryMs: 45000,
        errorCode: "RATE_LIMITED",
      });
      expect(failed).toBe(true);

      const deliveryAfterFail = await repo.getDelivery(BIZ_A, MSG_ID);
      expect(deliveryAfterFail?.status).toBe("PENDING");
      expect(deliveryAfterFail?.attempts).toBe(1);
      expect(deliveryAfterFail?.lastErrorCode).toBe("RATE_LIMITED");

      // Advance clock by 20s (still within backoff) -> cannot claim
      env.nowMs += 20000;
      const claimPremature = await repo.claim(BIZ_A);
      expect(claimPremature).toBeUndefined();

      // Advance clock past 45s backoff -> can now claim
      env.nowMs += 30000;
      const claim2 = await repo.claim(BIZ_A);
      expect(claim2).toBeDefined();
      expect(claim2?.message.id).toBe(MSG_ID);

      const deliveryClaim2 = await repo.getDelivery(BIZ_A, MSG_ID);
      expect(deliveryClaim2?.attempts).toBe(2);
    });

    it("deadletters on 5th failure via fail()", async () => {
      const env = new MockPgEnvironment();
      env.outbox.push({
        businessId: BIZ_A,
        id: MSG_ID,
        aggregateType: "bill",
        aggregateId: "bill_1",
        eventType: "bill.posted",
        payload: {},
        sequence: 1n,
        createdAt: "2026-11-12T06:00:00.000Z",
      });
      const repo = new OutboxDeliveryRepo(fakeDb(env.createClient()));
      await repo.prepare(BIZ_A);

      // Claims 1 through 4 fail with 1s retry
      for (let attempt = 1; attempt <= 4; attempt++) {
        const c = await repo.claim(BIZ_A, 5000);
        expect(c).toBeDefined();
        await repo.fail(BIZ_A, MSG_ID, c!.token, 1000);
        env.nowMs += 2000;
      }

      // Claim 5 (5th attempt)
      const claim5 = await repo.claim(BIZ_A, 5000);
      expect(claim5).toBeDefined();
      const deliveryAttempt5 = await repo.getDelivery(BIZ_A, MSG_ID);
      expect(deliveryAttempt5?.attempts).toBe(5);

      // Fail on attempt 5 -> transitions to DEAD!
      const failed5 = await repo.fail(BIZ_A, MSG_ID, claim5!.token, {
        errorCode: "PERMANENT_REJECTION",
      });
      expect(failed5).toBe(true);

      const deliveryDead = await repo.getDelivery(BIZ_A, MSG_ID);
      expect(deliveryDead?.status).toBe("DEAD");
      expect(deliveryDead?.lastErrorCode).toBe("PERMANENT_REJECTION");

      // Cannot be claimed ever again
      env.nowMs += 100000;
      const noMore = await repo.claim(BIZ_A);
      expect(noMore).toBeUndefined();
    });

    it("deadletters when 5th claim expires without worker calling fail (crash scenario)", async () => {
      const env = new MockPgEnvironment();
      env.outbox.push({
        businessId: BIZ_A,
        id: MSG_ID,
        aggregateType: "bill",
        aggregateId: "bill_1",
        eventType: "bill.posted",
        payload: {},
        sequence: 1n,
        createdAt: "2026-11-12T06:00:00.000Z",
      });
      const repo = new OutboxDeliveryRepo(fakeDb(env.createClient()));
      await repo.prepare(BIZ_A);

      // 4 attempts that crash (leases expire)
      for (let attempt = 1; attempt <= 4; attempt++) {
        const c = await repo.claim(BIZ_A, 5000);
        expect(c).toBeDefined();
        env.nowMs += 6000; // lease expires, worker crashed
      }

      // 5th claim
      const claim5 = await repo.claim(BIZ_A, 5000);
      expect(claim5).toBeDefined();
      const deliveryAttempt5 = await repo.getDelivery(BIZ_A, MSG_ID);
      expect(deliveryAttempt5?.attempts).toBe(5);
      expect(deliveryAttempt5?.status).toBe("RUNNING");

      // Worker 5 crashes and lease expires
      env.nowMs += 6000;

      // Next claim sweep detects expired fifth claim and durably deadletters it
      const nextClaim = await repo.claim(BIZ_A);
      expect(nextClaim).toBeUndefined();

      const deliveryDead = await repo.getDelivery(BIZ_A, MSG_ID);
      expect(deliveryDead?.status).toBe("DEAD");
      expect(deliveryDead?.lastErrorCode).toBe("EXPIRED_MAX_ATTEMPTS");
    });

    it("cross-tenant isolation: Tenant B cannot claim Tenant A deliveries", async () => {
      const env = new MockPgEnvironment();
      env.outbox.push({
        businessId: BIZ_A,
        id: MSG_ID,
        aggregateType: "bill",
        aggregateId: "bill_1",
        eventType: "bill.posted",
        payload: {},
        sequence: 1n,
        createdAt: "2026-11-12T06:00:00.000Z",
      });
      const repo = new OutboxDeliveryRepo(fakeDb(env.createClient()));
      await repo.prepare(BIZ_A);

      // Tenant B prepares and claims -> nothing to claim
      const enrolledB = await repo.prepare(BIZ_B);
      expect(enrolledB).toBe(0);
      const claimB = await repo.claim(BIZ_B);
      expect(claimB).toBeUndefined();

      // Tenant A claims successfully
      const claimA = await repo.claim(BIZ_A);
      expect(claimA).toBeDefined();
    });
  });
});
