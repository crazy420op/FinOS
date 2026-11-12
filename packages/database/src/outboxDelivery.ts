import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { OutboxMessage } from "@finos/domain";
import { Db } from "./pool.js";

export type OutboxDeliveryStatus = "PENDING" | "RUNNING" | "DONE" | "DEAD";

export interface OutboxDeliveryRecord {
  businessId: string;
  id: string;
  status: OutboxDeliveryStatus;
  attempts: number;
  maxAttempts: number;
  leaseUntil?: string;
  claimToken?: string;
  availableAt: string;
  lastErrorCode?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClaimResult {
  message: OutboxMessage;
  token: string;
  attempts: number;
}

export interface FailOptions {
  errorCode?: string;
  retryMs?: number;
  permanent?: boolean;
}

function validateBusinessId(businessId: string): void {
  if (!businessId || typeof businessId !== "string" || businessId.trim().length === 0) {
    throw new TypeError("businessId must be a non-empty string");
  }
}

function validateMessageId(messageId: string): void {
  if (!messageId || typeof messageId !== "string" || messageId.trim().length === 0) {
    throw new TypeError("messageId must be a non-empty string");
  }
}

function validateToken(token: string): void {
  if (!token || typeof token !== "string" || token.trim().length === 0) {
    throw new TypeError("token must be a non-empty string");
  }
}

function validateLimit(limit: number, defaultVal = 100, maxVal = 1000): number {
  if (limit === undefined) return defaultVal;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0 || limit > maxVal) {
    throw new RangeError(`limit must be an integer between 1 and ${maxVal}`);
  }
  return limit;
}

function validateDuration(ms: number, name: string, min = 0, max = 86_400_000): number {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < min || ms > max) {
    throw new RangeError(`${name} must be a number between ${min} and ${max} ms`);
  }
  return Math.round(ms);
}

function mapOutboxMessage(businessId: string, row: Record<string, unknown>): OutboxMessage {
  const payload = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
  const createdAt = (
    row.created_at instanceof Date ? row.created_at : new Date(String(row.created_at))
  ).toISOString();

  let sequence: bigint | undefined;
  if (row.sequence !== null && row.sequence !== undefined) {
    sequence = BigInt(row.sequence as string | number | bigint);
  }

  return {
    id: row.id as string,
    businessId,
    aggregateType: row.aggregate_type as string,
    aggregateId: row.aggregate_id as string,
    eventType: row.event_type as string,
    payload,
    createdAt,
    sequence,
  };
}

/**
 * Repository managing durable, bounded, fenced delivery tracking for finos.outbox messages.
 *
 * Guarantees & Invariants:
 * 1. Bounded Enrollment: `prepare` enrolls immutable outbox messages in sequential chunks,
 *    preventing memory exhaustion while maintaining append-only retention for workspace hydration.
 * 2. Atomic Fencing: Claims are acquired using `SELECT ... FOR UPDATE OF d SKIP LOCKED`, assigning
 *    a distinct cryptographically random fencing token on each claim attempt.
 * 3. Durable Attempts: The attempt counter increments durably in PostgreSQL at claim time,
 *    preventing infinite retry loops if a worker process crashes mid-execution.
 * 4. Fencing & Leases: `heartbeat`, `complete`, and `fail` verify that the provided claim token matches
 *    and that the lease has not expired (`lease_until > clock_timestamp()`). Any late-arriving or zombie worker
 *    is fenced out and rejected.
 * 5. Dead-Lettering: Upon reaching or exceeding max_attempts (default 5), messages transition to 'DEAD'
 *    either explicitly via `fail()` or when an expired 5th lease is encountered during claims.
 * 6. Non-Duplication: Completed ('DONE') and deadlettered ('DEAD') rows are never re-claimed.
 *
 * NOTE ON DELIVERY SEMANTICS:
 * Database leases provide at-least-once delivery with optimistic concurrency fencing against
 * split-brain execution in the database. They do NOT provide external exactly-once execution
 * for side-effects performed outside database transactions (e.g. third-party webhooks/emails).
 * Consumer handlers must be idempotent or tolerate at-least-once invocation.
 */
export class OutboxDeliveryRepo {
  private readonly eventTypes?: readonly string[];
  constructor(private readonly db: Db, options: { eventTypes?: readonly string[] } = {}) {
    if (options.eventTypes && (!options.eventTypes.length || options.eventTypes.length > 32 || options.eventTypes.some(value => typeof value !== "string" || !value.trim() || value.length > 128))) {
      throw new TypeError("eventTypes must contain 1 to 32 non-empty event names");
    }
    this.eventTypes = options.eventTypes ? [...options.eventTypes] : undefined;
  }

  private async lockDelivery(client: PoolClient, businessId: string, messageId: string): Promise<void> {
    // UPDATE predicates may be evaluated before a row-lock wait. Acquire the
    // lock first, then evaluate the fencing deadline against the current clock.
    await client.query("SELECT id FROM finos.outbox_delivery WHERE business_id = $1 AND id = $2 FOR UPDATE", [businessId, messageId]);
  }

  /**
   * Persistently enrolls missing immutable outbox messages into finos.outbox_delivery.
   *
   * @param businessId Tenant identifier
   * @param limit Maximum number of outbox rows to enroll in one pass (default 100, max 1000)
   * @returns Number of newly enrolled delivery records
   */
  async prepare(businessId: string, limit = 100): Promise<number> {
    validateBusinessId(businessId);
    const validatedLimit = validateLimit(limit, 100, 1000);

    return this.db.withBusiness(businessId, async (client: PoolClient) => {
      const res = await client.query(
        `INSERT INTO finos.outbox_delivery (
           business_id,
           id,
           status,
           attempts,
           max_attempts,
           available_at,
           created_at,
           updated_at
         )
         SELECT
           o.business_id,
           o.id,
           'PENDING',
           0,
           5,
           clock_timestamp(),
           clock_timestamp(),
           clock_timestamp()
         FROM finos.outbox o
         LEFT JOIN finos.outbox_delivery d
           ON d.business_id = o.business_id AND d.id = o.id
         WHERE o.business_id = $1 AND d.id IS NULL
           AND ($3::text[] IS NULL OR o.event_type = ANY($3::text[]))
         ORDER BY o.sequence ASC
         LIMIT $2
         ON CONFLICT (business_id, id) DO NOTHING
         RETURNING id`,
        [businessId, validatedLimit, this.eventTypes ?? null],
      );
      return res.rowCount ?? 0;
    });
  }

  /**
   * Atomically claims the next runnable outbox delivery candidate.
   *
   * Durable semantics:
   * - Atomic `SELECT ... FOR UPDATE OF d SKIP LOCKED` prevents concurrent workers from double-claiming.
   * - Attempts counter increments durably in the database at claim time.
   * - Generates a new random fencing token for each claim.
   * - Any expired claim that has exhausted max_attempts is transitioned to DEAD (dead-lettering).
   * - Completed (DONE) or dead-lettered (DEAD) rows are never claimed.
   * - Tenant isolation enforced via Db.withBusiness (RLS).
   *
   * @param businessId Tenant identifier
   * @param leaseMs Duration of the claim lease in milliseconds (default 30,000ms)
   * @returns { message, token } if a claim was acquired, or undefined if no candidate exists
   */
  async claim(
    businessId: string,
    leaseMs = 30000,
  ): Promise<ClaimResult | undefined> {
    validateBusinessId(businessId);
    const validatedLeaseMs = validateDuration(leaseMs, "leaseMs", 1000, 3_600_000);

    return this.db.withBusiness(businessId, async (client: PoolClient) => {
      // 1. Durably deadletter any expired leases that reached or exceeded max_attempts
      await client.query(
        `UPDATE finos.outbox_delivery
         SET status = 'DEAD',
             lease_until = NULL,
             claim_token = NULL,
             last_error_code = COALESCE(last_error_code, 'EXPIRED_MAX_ATTEMPTS'),
             updated_at = clock_timestamp()
         WHERE business_id = $1
           AND status = 'RUNNING'
           AND lease_until <= clock_timestamp()
           AND attempts >= max_attempts`,
        [businessId],
      );

      // 2. Select next available claimable candidate ordered by sequence, skipping locked rows
      const candidateRes = await client.query(
        `SELECT
           d.id,
           d.attempts,
           d.max_attempts,
           o.aggregate_type,
           o.aggregate_id,
           o.event_type,
           o.payload,
           o.sequence,
           o.created_at
         FROM finos.outbox_delivery d
         JOIN finos.outbox o
           ON o.business_id = d.business_id AND o.id = d.id
         WHERE d.business_id = $1
           AND ($2::text[] IS NULL OR o.event_type = ANY($2::text[]))
           AND d.attempts < d.max_attempts
           AND (
             (d.status = 'PENDING' AND d.available_at <= clock_timestamp())
             OR
             (d.status = 'RUNNING' AND d.lease_until <= clock_timestamp())
           )
         ORDER BY o.sequence ASC
         LIMIT 1
         FOR UPDATE OF d SKIP LOCKED`,
        [businessId, this.eventTypes ?? null],
      );

      if (candidateRes.rows.length === 0) {
        return undefined;
      }

      const row = candidateRes.rows[0];
      const token = randomUUID();

      // 3. Durably increment attempts and assign lease with fencing token
      await client.query(
        `UPDATE finos.outbox_delivery
         SET status = 'RUNNING',
             attempts = attempts + 1,
             claim_token = $3,
             lease_until = clock_timestamp() + ($4 * interval '1 millisecond'),
             updated_at = clock_timestamp()
         WHERE business_id = $1 AND id = $2`,
        [businessId, row.id, token, validatedLeaseMs],
      );

      return {
        message: mapOutboxMessage(businessId, row),
        token,
        attempts: Number(row.attempts) + 1,
      };
    });
  }

  /**
   * Renews an active lease for a running claim if the token matches and lease has not expired.
   *
   * @param businessId Tenant identifier
   * @param messageId Outbox message identifier
   * @param token Fencing token issued during claim
   * @param leaseMs Duration to extend the lease in milliseconds (default 30,000ms)
   * @returns true if heartbeat succeeded; false if token was rejected or lease already expired
   */
  async heartbeat(
    businessId: string,
    messageId: string,
    token: string,
    leaseMs = 30000,
  ): Promise<boolean> {
    validateBusinessId(businessId);
    validateMessageId(messageId);
    validateToken(token);
    const validatedLeaseMs = validateDuration(leaseMs, "leaseMs", 1000, 3_600_000);

    return this.db.withBusiness(businessId, async (client: PoolClient) => {
      await this.lockDelivery(client, businessId, messageId);
      const res = await client.query(
        `UPDATE finos.outbox_delivery
         SET lease_until = clock_timestamp() + ($4 * interval '1 millisecond'),
             updated_at = clock_timestamp()
         WHERE business_id = $1
           AND id = $2
           AND status = 'RUNNING'
           AND claim_token = $3
           AND lease_until > clock_timestamp()`,
        [businessId, messageId, token, validatedLeaseMs],
      );
      return (res.rowCount ?? 0) > 0;
    });
  }

  /**
   * Acknowledges successful delivery of an outbox message. Must only be called after
   * the handler finishes. Rejects if token does not match or lease has already expired.
   *
   * @param businessId Tenant identifier
   * @param messageId Outbox message identifier
   * @param token Fencing token issued during claim
   * @returns true if completion was recorded; false if token was rejected or lease expired
   */
  async complete(
    businessId: string,
    messageId: string,
    token: string,
  ): Promise<boolean> {
    validateBusinessId(businessId);
    validateMessageId(messageId);
    validateToken(token);

    return this.db.withBusiness(businessId, async (client: PoolClient) => {
      await this.lockDelivery(client, businessId, messageId);
      const res = await client.query(
        `UPDATE finos.outbox_delivery
         SET status = 'DONE',
             lease_until = NULL,
             claim_token = NULL,
             last_error_code = NULL,
             updated_at = clock_timestamp()
         WHERE business_id = $1
           AND id = $2
           AND status = 'RUNNING'
           AND claim_token = $3
           AND lease_until > clock_timestamp()`,
        [businessId, messageId, token],
      );
      return (res.rowCount ?? 0) > 0;
    });
  }

  /**
   * Records a handler failure, scheduling a retry with backoff or dead-lettering if
   * max_attempts has been reached. Rejects if token does not match or lease has expired.
   *
   * @param businessId Tenant identifier
   * @param messageId Outbox message identifier
   * @param token Fencing token issued during claim
   * @param optionsOrRetryMs Retry backoff in ms (default 30,000ms), error code string, or FailOptions
   * @param maybeRetryMs Optional retry backoff ms when error code is passed as 4th arg
   * @returns true if failure was recorded; false if token was rejected or lease expired
   */
  async fail(
    businessId: string,
    messageId: string,
    token: string,
    optionsOrRetryMs?: number | string | FailOptions,
    maybeRetryMs?: number,
  ): Promise<boolean> {
    validateBusinessId(businessId);
    validateMessageId(messageId);
    validateToken(token);

    let retryMs = 30000;
    let errorCode: string | null = null;

    if (typeof optionsOrRetryMs === "number") {
      retryMs = optionsOrRetryMs;
      if (typeof maybeRetryMs === "string") {
        errorCode = maybeRetryMs;
      }
    } else if (typeof optionsOrRetryMs === "string") {
      errorCode = optionsOrRetryMs;
      if (typeof maybeRetryMs === "number") {
        retryMs = maybeRetryMs;
      }
    } else if (typeof optionsOrRetryMs === "object" && optionsOrRetryMs !== null) {
      if (typeof optionsOrRetryMs.retryMs === "number") {
        retryMs = optionsOrRetryMs.retryMs;
      }
      if (typeof optionsOrRetryMs.errorCode === "string") {
        errorCode = optionsOrRetryMs.errorCode;
      }
    }

    const validatedRetryMs = validateDuration(retryMs, "retryMs", 0, 7 * 86_400_000);

    return this.db.withBusiness(businessId, async (client: PoolClient) => {
      await this.lockDelivery(client, businessId, messageId);
      const res = await client.query(
        `UPDATE finos.outbox_delivery
         SET status = CASE WHEN $6::boolean OR attempts >= max_attempts THEN 'DEAD' ELSE 'PENDING' END,
             available_at = CASE WHEN attempts >= max_attempts THEN clock_timestamp() ELSE clock_timestamp() + ($4 * interval '1 millisecond') END,
             lease_until = NULL,
             claim_token = NULL,
             last_error_code = CASE WHEN $5::text IS NOT NULL THEN $5::text ELSE last_error_code END,
             updated_at = clock_timestamp()
         WHERE business_id = $1
           AND id = $2
           AND status = 'RUNNING'
           AND claim_token = $3
           AND lease_until > clock_timestamp()`,
        [businessId, messageId, token, validatedRetryMs, errorCode, typeof optionsOrRetryMs === "object" && optionsOrRetryMs?.permanent === true],
      );
      return (res.rowCount ?? 0) > 0;
    });
  }

  /** Explicit operator recovery, with a durable, idempotent audit entry. Never clears effect ledgers. */
  async requeue(businessId: string, messageId: string, options: { requestId: string; reason: string }): Promise<{ replayed: boolean }> {
    validateBusinessId(businessId);
    validateMessageId(messageId);
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(options.requestId)) throw new TypeError("requestId must be a UUID");
    const reason = options.reason.trim();
    if (!reason || reason.length > 500) throw new TypeError("A recovery reason of 1–500 characters is required");
    if (!this.eventTypes) throw new TypeError("Operator recovery requires an explicit event-type allowlist");
    return this.db.withBusiness(businessId, async client => {
      await this.lockDelivery(client, businessId, messageId);
      const auditId = `worker-requeue:${options.requestId}`;
      const previous = (await client.query("SELECT target_id, reason FROM finos.audit_events WHERE business_id=$1 AND id=$2", [businessId, auditId])).rows[0];
      if (previous) {
        if (previous.target_id !== messageId || previous.reason !== reason) throw new Error("Recovery request id was reused with different arguments");
        return { replayed: true };
      }
      const delivery = (await client.query(
        `SELECT d.status, d.attempts, d.max_attempts, d.last_error_code,
                d.lease_until <= clock_timestamp() AS lease_expired, current_user AS database_user
         FROM finos.outbox_delivery d JOIN finos.outbox o ON o.business_id=d.business_id AND o.id=d.id
         WHERE d.business_id=$1 AND d.id=$2 AND o.event_type=ANY($3::text[])`,
        [businessId, messageId, this.eventTypes],
      )).rows[0];
      // Match the terminal state exposed to callers even when no scheduler has
      // swept an exhausted lease yet. The row is locked; a live claim stays protected.
      const exhausted = delivery?.status === "RUNNING" && delivery.lease_expired === true
        && Number(delivery.attempts) >= Number(delivery.max_attempts);
      if (!delivery || (delivery.status !== "DEAD" && !exhausted)) throw new Error("Only a stopped supported job may be requeued");
      await client.query(
        `UPDATE finos.outbox_delivery SET status='PENDING', attempts=0, available_at=clock_timestamp(),
         lease_until=NULL, claim_token=NULL, last_error_code=NULL, updated_at=clock_timestamp()
         WHERE business_id=$1 AND id=$2`, [businessId, messageId],
      );
      await client.query(
        `INSERT INTO finos.audit_events (id,business_id,action,target_type,target_id,reason,before,after,correlation_id)
         VALUES ($1,$2,'WORKER_JOB_REQUEUED','background_job',$3,$4,$5::jsonb,$6::jsonb,$7)`,
        [auditId, businessId, messageId, reason, JSON.stringify(delivery),
          JSON.stringify({ status: "PENDING", attempts: 0, databaseUser: delivery.database_user }), options.requestId],
      );
      // Audit readers use workspace versions; publish this metadata change too.
      await client.query("UPDATE finos.business_state SET version=version+1 WHERE business_id=$1", [businessId]);
      return { replayed: false };
    });
  }

  /**
   * Retrieves the current delivery record for a given outbox message (useful for inspection/tests).
   *
   * @param businessId Tenant identifier
   * @param messageId Outbox message identifier
   */
  async getDelivery(businessId: string, messageId: string): Promise<OutboxDeliveryRecord | undefined> {
    validateBusinessId(businessId);
    validateMessageId(messageId);

    return this.db.withBusiness(businessId, async (client: PoolClient) => {
      const res = await client.query(
        `SELECT
           business_id,
           id,
           status,
           attempts,
           max_attempts,
           lease_until,
           claim_token,
           available_at,
           last_error_code,
           created_at,
           updated_at
         FROM finos.outbox_delivery
         WHERE business_id = $1 AND id = $2`,
        [businessId, messageId],
      );

      if (res.rows.length === 0) {
        return undefined;
      }

      const r = res.rows[0];
      return {
        businessId: r.business_id,
        id: r.id,
        status: r.status as OutboxDeliveryStatus,
        attempts: Number(r.attempts),
        maxAttempts: Number(r.max_attempts),
        leaseUntil: r.lease_until ? new Date(r.lease_until).toISOString() : undefined,
        claimToken: r.claim_token ?? undefined,
        availableAt: new Date(r.available_at).toISOString(),
        lastErrorCode: r.last_error_code ?? undefined,
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
      };
    });
  }
}
