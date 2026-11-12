import type { OutboxMessage, OutboxStore } from "@finos/domain";
import { dispatch } from "./jobs.js";

/**
 * Demonstration worker over an in-memory outbox. Acknowledgements and terminal
 * failures last only for this instance's lifetime. A production adapter must
 * persist delivery/dead-letter state and use database leases; pruning these
 * sets alone would make old outbox messages eligible for duplicate delivery.
 */
export class Worker {
  private readonly claimed = new Map<string, { attempts: number; leaseUntil: number }>();
  private processed = new Set<string>();
  private readonly deadLettered = new Set<string>();
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly outbox: OutboxStore,
    private readonly leaseMs = 30_000,
  ) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("The demonstration worker cannot run in production; configure a durable delivery adapter and real handlers first.");
    }
  }

  async runOnce(businessId: string): Promise<number> {
    const now = Date.now();
    const messages: OutboxMessage[] = this.outbox.listOutbox(businessId).filter((m) => {
      const key = JSON.stringify([businessId, m.id]);
      if (this.processed.has(key) || this.deadLettered.has(key)) return false;
      const claim = this.claimed.get(key);
      if (claim && claim.leaseUntil > now) return false;
      return true;
    });

    let processed = 0;
    for (const message of messages) {
      const key = JSON.stringify([businessId, message.id]);
      // Another drain can finish or claim a later message while this one awaits I/O.
      if (this.processed.has(key) || this.deadLettered.has(key) || this.inFlight.has(key)) continue;
      const claim = this.claimed.get(key) ?? { attempts: 0, leaseUntil: 0 };
      if (claim.leaseUntil > Date.now()) continue;
      claim.attempts += 1;
      claim.leaseUntil = Date.now() + this.leaseMs;
      this.claimed.set(key, claim);
      this.inFlight.add(key);
      try {
        await dispatch(message);
        this.processed.add(key);
        this.claimed.delete(key);
        processed += 1;
      } catch (err) {
        console.error(`[worker] failed ${message.eventType} (attempt ${claim.attempts}):`, err);
        if (claim.attempts >= 5) {
          console.error(`[worker] dead-lettering ${message.id}`);
          this.deadLettered.add(key);
          this.claimed.delete(key);
        }
      } finally {
        this.inFlight.delete(key);
      }
    }
    return processed;
  }
}
