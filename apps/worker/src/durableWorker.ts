import { createHash } from "node:crypto";
import type { OutboxMessage } from "@finos/domain";

export interface DurableDeliveryStore {
  prepare(businessId: string, limit?: number): Promise<unknown>;
  claim(businessId: string, leaseMs?: number): Promise<{ message: OutboxMessage; token: string; attempts?: number } | undefined>;
  heartbeat(businessId: string, id: string, token: string, leaseMs?: number): Promise<boolean>;
  complete(businessId: string, id: string, token: string): Promise<boolean>;
  fail(businessId: string, id: string, token: string, options?: { errorCode?: string; retryMs?: number; permanent?: boolean }): Promise<boolean>;
}

export interface DeliveryContext {
  /** Stable across retries and consumers; forward to idempotent effect adapters. */
  idempotencyKey: string;
  claimToken: string;
  signal: AbortSignal;
}

export type DurableHandler = (message: OutboxMessage, context: DeliveryContext) => Promise<void>;
export interface DrainResult { completed: number; failed: number; lost: number }

export class DeliveryError extends Error {
  constructor(readonly code: string, readonly retryable = true) {
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(code)) throw new TypeError("Invalid delivery error code");
    super(code);
    this.name = "DeliveryError";
  }
}

/**
 * At-least-once consumer. Durable state belongs to the store, not this process.
 * Lease loss aborts cooperative handlers and forbids acknowledgement. Effects
 * must use the stable idempotency key; a database lease cannot undo an HTTP send.
 */
export class DurableWorker {
  private readonly leaseMs: number;
  private readonly retryMs: number;
  private readonly batchSize: number;

  constructor(
    private readonly store: DurableDeliveryStore,
    private readonly handler: DurableHandler,
    options: { leaseMs?: number; retryMs?: number; batchSize?: number } = {},
  ) {
    this.leaseMs = options.leaseMs ?? 30_000;
    this.retryMs = options.retryMs ?? 30_000;
    this.batchSize = options.batchSize ?? 25;
    if (!Number.isInteger(this.leaseMs) || this.leaseMs < 1000 || this.leaseMs > 3_600_000) throw new RangeError("leaseMs must be an integer between 1000 and 3600000");
    if (!Number.isInteger(this.retryMs) || this.retryMs < 0 || this.retryMs > 86_400_000) throw new RangeError("retryMs must be an integer between 0 and 86400000");
    if (!Number.isInteger(this.batchSize) || this.batchSize < 1 || this.batchSize > 1000) throw new RangeError("batchSize must be an integer between 1 and 1000");
  }

  async runOnce(businessId: string): Promise<DrainResult> {
    const result: DrainResult = { completed: 0, failed: 0, lost: 0 };
    await this.store.prepare(businessId, this.batchSize);
    for (let index = 0; index < this.batchSize; index++) {
      const claim = await this.store.claim(businessId, this.leaseMs);
      if (!claim) break;
      if (claim.message.businessId !== businessId) throw new Error("Delivery store returned another business's message");
      const outcome = await this.deliver(businessId, claim);
      result[outcome]++;
    }
    return result;
  }

  private async deliver(businessId: string, { message, token, attempts = 1 }: { message: OutboxMessage; token: string; attempts?: number }): Promise<keyof DrainResult> {
    const controller = new AbortController();
    let stopped = false;
    let lost = false;
    let heartbeat: Promise<void> | undefined;
    const loseLease = () => { lost = true; controller.abort(new Error("Delivery lease lost")); };
    const timer = setInterval(() => {
      if (stopped || heartbeat) return;
      heartbeat = this.store.heartbeat(businessId, message.id, token, this.leaseMs)
        .then(valid => { if (!valid) loseLease(); })
        .catch(loseLease)
        .finally(() => { heartbeat = undefined; });
    }, Math.floor(this.leaseMs / 3));
    let failureCode: string | undefined;
    let permanent = false;
    try {
      const idempotencyKey = createHash("sha256").update(JSON.stringify([businessId, message.id])).digest("hex");
      await this.handler(message, { idempotencyKey, claimToken: token, signal: controller.signal });
    } catch (error) {
      failureCode = error instanceof DeliveryError ? error.code : "HANDLER_FAILED";
      permanent = error instanceof DeliveryError && !error.retryable;
    } finally {
      stopped = true;
      clearInterval(timer);
      // Do not race an in-flight renewal against completion or ignore its failure.
      await heartbeat;
    }
    if (lost) return "lost";
    // A storage error propagates as an unknown outcome, never a fabricated success.
    const accepted = failureCode
      ? await this.store.fail(businessId, message.id, token, {
          errorCode: failureCode,
          retryMs: Math.min(this.retryMs * 2 ** Math.min(Math.max(attempts - 1, 0), 20), 86_400_000),
          ...(permanent ? { permanent: true } : {}),
        })
      : await this.store.complete(businessId, message.id, token);
    return accepted ? (failureCode ? "failed" : "completed") : "lost";
  }
}
