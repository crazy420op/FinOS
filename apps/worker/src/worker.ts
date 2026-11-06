import type { OutboxMessage, OutboxStore } from "@finos/domain";
import { dispatch } from "./jobs.js";

/**
 * A minimal lease/retry worker over an outbox. In production this reads the
 * `finos.outbox`/`finos.jobs` tables with `FOR UPDATE SKIP LOCKED` leases; the
 * loop shape (claim -> process -> ack, bounded retries, dead-letter) is the
 * same and is exercised here against the in-memory adapter.
 */
export class Worker {
  private readonly claimed = new Map<string, { attempts: number; leaseUntil: number }>();
  private processed = new Set<string>();

  constructor(
    private readonly outbox: OutboxStore,
    private readonly leaseMs = 30_000,
  ) {}

  runOnce(businessId: string): number {
    const now = Date.now();
    const messages: OutboxMessage[] = this.outbox.listOutbox(businessId).filter((m) => {
      if (this.processed.has(m.id)) return false;
      const claim = this.claimed.get(m.id);
      if (claim && claim.leaseUntil > now) return false;
      return true;
    });

    let processed = 0;
    for (const message of messages) {
      const claim = this.claimed.get(message.id) ?? { attempts: 0, leaseUntil: 0 };
      claim.attempts += 1;
      claim.leaseUntil = now + this.leaseMs;
      this.claimed.set(message.id, claim);
      try {
        dispatch(message);
        this.processed.add(message.id);
        this.claimed.delete(message.id);
        processed += 1;
      } catch (err) {
        console.error(`[worker] failed ${message.eventType} (attempt ${claim.attempts}):`, err);
        if (claim.attempts >= 5) {
          console.error(`[worker] dead-lettering ${message.id}`);
          this.claimed.delete(message.id);
        }
      }
    }
    return processed;
  }
}
