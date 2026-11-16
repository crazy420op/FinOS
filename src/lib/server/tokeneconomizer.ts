// Durable, atomic per-business capability budgets for AI reads and narration.
//
// Counters live in `finos.ai_usage` (migration 025), one row per business,
// capability and Kolkata day. Reserving budget is a single atomic INSERT ...
// ON CONFLICT ... DO UPDATE ... WHERE statement inside the RLS-scoped
// transaction, so concurrent requests cannot both pass a cap that has room
// for only one of them. There is no in-memory fallback: a database failure
// fails closed and the caller returns an error rather than serving unmetered.
//
// Caps are product policy in code (schema changes for a new capability, not a
// UI toggle). Counters are bounded by design: one row per capability per day.

import { pg } from "./pg";
import { kolkataToday } from "./ai/signals";

export type Capability = "signals" | "narration" | "debug";

export interface CapabilityPolicy {
  /** Maximum invocations per Kolkata day. */
  dailyUses: number;
  /** Maximum metered tokens per Kolkata day (0 = not token-metered). */
  dailyTokens: number;
}

export const CAPABILITY_POLICY: Readonly<Record<Capability, CapabilityPolicy>> = Object.freeze({
  signals: { dailyUses: 500, dailyTokens: 0 },
  narration: { dailyUses: 100, dailyTokens: 50_000 },
  debug: { dailyUses: 100, dailyTokens: 10_000 },
});

export interface CapabilityDecision {
  allowed: boolean;
  remaining: number;
  /** Seconds until the counters reset (next Kolkata midnight). */
  resetIn: number;
}

export function isCapability(value: string): value is Capability {
  return value in CAPABILITY_POLICY;
}

/** Seconds until the next Asia/Kolkata midnight. */
export function resetInSeconds(now: Date = new Date()): number {
  const tomorrow = kolkataToday(new Date(now.getTime() + 24 * 60 * 60 * 1000));
  const nextMidnight = new Date(`${tomorrow}T00:00:00+05:30`).getTime();
  return Math.max(0, Math.ceil((nextMidnight - now.getTime()) / 1000));
}

function denied(capability: Capability, used: number, now: Date): CapabilityDecision {
  const cap = CAPABILITY_POLICY[capability].dailyUses;
  return { allowed: false, remaining: Math.max(0, cap - used), resetIn: resetInSeconds(now) };
}

/**
 * Atomically reserve `uses` invocations of `capability` for this business.
 * Returns the post-reserve remaining budget; denied when the cap is exhausted.
 */
export async function checkCapabilityLimit(
  businessId: string,
  capability: string,
  uses = 1,
  now: Date = new Date(),
): Promise<CapabilityDecision> {
  if (!isCapability(capability)) throw new Error(`Unknown AI capability: ${capability}`);
  if (!Number.isSafeInteger(uses) || uses < 1) throw new Error("uses must be a positive integer");
  const cap = CAPABILITY_POLICY[capability].dailyUses;
  const day = kolkataToday(now);
  const decision = await pg().withBusiness(businessId, async (client) => {
    const reserved = await client.query<{ uses: number }>(
      `INSERT INTO finos.ai_usage AS u (business_id, capability, day, uses)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (business_id, capability, day) DO UPDATE
         SET uses = finos.ai_usage.uses + EXCLUDED.uses,
             updated_at = now()
       WHERE finos.ai_usage.uses + EXCLUDED.uses <= $5
       RETURNING uses`,
      [businessId, capability, day, uses, cap],
    );
    if (reserved.rowCount) {
      const used = reserved.rows[0].uses;
      return { allowed: true, remaining: Math.max(0, cap - used), resetIn: resetInSeconds(now) };
    }
    const current = await client.query<{ uses: number }>(
      `SELECT uses FROM finos.ai_usage WHERE business_id = $1 AND capability = $2 AND day = $3`,
      [businessId, capability, day],
    );
    return denied(capability, current.rows[0]?.uses ?? cap, now);
  });
  return decision;
}

/**
 * Atomically reserve `tokens` for this business and capability's daily token
 * cap. Denied when the cap is exhausted. The row's use counter is unchanged.
 */
export async function consumeTokens(
  businessId: string,
  capability: string,
  tokens: number,
  now: Date = new Date(),
): Promise<CapabilityDecision> {
  if (!isCapability(capability)) throw new Error(`Unknown AI capability: ${capability}`);
  if (!Number.isSafeInteger(tokens) || tokens < 1) throw new Error("tokens must be a positive integer");
  const cap = CAPABILITY_POLICY[capability].dailyTokens;
  if (cap <= 0) throw new Error(`Capability ${capability} is not token-metered`);
  const day = kolkataToday(now);
  return pg().withBusiness(businessId, async (client) => {
    const reserved = await client.query<{ tokens: string }>(
      `INSERT INTO finos.ai_usage AS u (business_id, capability, day, tokens)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (business_id, capability, day) DO UPDATE
         SET tokens = finos.ai_usage.tokens + EXCLUDED.tokens,
             updated_at = now()
       WHERE finos.ai_usage.tokens + EXCLUDED.tokens <= $5
       RETURNING tokens`,
      [businessId, capability, day, tokens, cap],
    );
    if (reserved.rowCount) {
      const used = BigInt(reserved.rows[0].tokens);
      return { allowed: true, remaining: Math.max(0, Number(BigInt(cap) - used)), resetIn: resetInSeconds(now) };
    }
    const current = await client.query<{ tokens: string }>(
      `SELECT tokens FROM finos.ai_usage WHERE business_id = $1 AND capability = $2 AND day = $3`,
      [businessId, capability, day],
    );
    const used = BigInt(current.rows[0]?.tokens ?? cap);
    return {
      allowed: false,
      remaining: Math.max(0, Number(BigInt(cap) - used)),
      resetIn: resetInSeconds(now),
    };
  });
}

/**
 * Record the outcome of a reserved use: metered tokens consumed and whether
 * the attempt failed. Accounting only — the reservation (cap check) already
 * happened in `checkCapabilityLimit`.
 */
export async function recordUsage(
  businessId: string,
  capability: string,
  tokens: number,
  success: boolean,
  now: Date = new Date(),
): Promise<void> {
  if (!isCapability(capability)) throw new Error(`Unknown AI capability: ${capability}`);
  if (!Number.isSafeInteger(tokens) || tokens < 0) throw new Error("tokens must be a non-negative integer");
  const day = kolkataToday(now);
  await pg().withBusiness(businessId, async (client) => {
    await client.query(
      `INSERT INTO finos.ai_usage AS u (business_id, capability, day, tokens, failures)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (business_id, capability, day) DO UPDATE
         SET tokens = finos.ai_usage.tokens + EXCLUDED.tokens,
             failures = finos.ai_usage.failures + EXCLUDED.failures,
             updated_at = now()`,
      [businessId, capability, day, tokens, success ? 0 : 1],
    );
  });
}

export interface UsageSnapshot {
  businessId: string;
  capability: Capability;
  day: string;
  usesLimit: number;
  uses: number;
  tokensLimit: number;
  tokens: string;
  failures: number;
  /** ISO instant of the next Kolkata midnight, when the counters reset. */
  resetAt: string;
}

/** Read-only usage snapshot for a capability's current Kolkata day. */
export async function getUsageSnapshot(
  businessId: string,
  capability: string,
  now: Date = new Date(),
): Promise<UsageSnapshot> {
  if (!isCapability(capability)) throw new Error(`Unknown AI capability: ${capability}`);
  const policy = CAPABILITY_POLICY[capability];
  const day = kolkataToday(now);
  return pg().withBusiness(businessId, async (client) => {
    const result = await client.query<{ uses: number; tokens: string; failures: number }>(
      `SELECT uses, tokens, failures FROM finos.ai_usage WHERE business_id = $1 AND capability = $2 AND day = $3`,
      [businessId, capability, day],
    );
    const row = result.rows[0];
    return {
      businessId,
      capability,
      day,
      usesLimit: policy.dailyUses,
      uses: row?.uses ?? 0,
      tokensLimit: policy.dailyTokens,
      tokens: BigInt(row?.tokens ?? 0).toString(),
      failures: row?.failures ?? 0,
      resetAt: new Date(now.getTime() + resetInSeconds(now) * 1000).toISOString(),
    };
  });
}
