// Locked-period gating — mirrors `periodLocks` in `../store.ts`
// (`Record<YYYY-MM, { locked, lockedAt?, lockedBy?, reason? }>`).
//
// Rule (audit integrity): while a period is locked, period-sensitive
// create/open-dialog actions are blocked with an explanation. Navigation,
// filters, exports and read-only explanations remain available.

import type { CopilotContext, PeriodLockInfo } from "./types";
import { getCatalogEntry } from "./catalog";
import { isValidPeriod } from "./types";

export type { PeriodLockInfo };

export function isPeriodLocked(
  periodLocks: Readonly<Record<string, PeriodLockInfo>> | undefined | null,
  period: string,
): boolean {
  if (!isValidPeriod(period)) return false;
  return Boolean(periodLocks?.[period]?.locked);
}

export interface PeriodCheck {
  allowed: boolean;
  reason?: "locked-period";
  message: string;
}

/** Check one action against the context's selected period lock state. */
export function checkActionPeriod(context: CopilotContext, actionId: string): PeriodCheck {
  const entry = getCatalogEntry(actionId as never);
  if (entry && entry.periodSensitive && isPeriodLocked(context.periodLocks, context.selectedPeriod)) {
    return {
      allowed: false,
      reason: "locked-period",
      message: `The selected period ${context.selectedPeriod} is locked. Switch to an unlocked period to create documents, or ask an owner to unlock it. You can still navigate and read reports for the locked period.`,
    };
  }
  return { allowed: true, message: "" };
}

/** True when the action itself is period-sensitive (creates in the period). */
export function isPeriodSensitiveAction(actionId: string): boolean {
  return Boolean(getCatalogEntry(actionId as never)?.periodSensitive);
}
