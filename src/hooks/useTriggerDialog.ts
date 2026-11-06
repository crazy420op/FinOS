"use client";

// useTriggerDialog — opens a dialog when a Zustand `triggers.*` counter changes.
//
// The command palette and keyboard chords (page.tsx) call `bumpTrigger("newInvoice")`
// etc. to ask a module to open its create dialog. Modules that have a local
// `showCreate` state call this hook to subscribe to the trigger and flip the
// state when the counter changes.
//
// Behaviour:
//   - Does NOT fire on the very first mount of the app (counter starts at 0).
//   - Fires when the counter changes — including the case where the module
//     mounts fresh AFTER a cross-module palette action bumped the counter
//     (because the seen-map is module-level, not per-component-instance).
//   - Does NOT re-fire when navigating back to a module whose counter hasn't
//     changed since the last visit.
//   - Safe across React 19 strict mode and HMR.
//
// Usage:
//   const [showCreate, setShowCreate] = useState(false);
//   useTriggerDialog("newInvoice", useCallback(() => setShowCreate(true), []));

import { useEffect } from "react";
import { useStore } from "@/lib/store";

export type TriggerKey =
  | "newInvoice"
  | "newBill"
  | "newReceipt"
  | "newPayment"
  | "newParty"
  | "newItem"
  | "newJournal";

// Module-level map — persists across mount/unmount cycles of the subscribing
// component, so a stale counter value is not mistaken for a fresh bump.
const seenTriggers = new Map<TriggerKey, number>();

export function useTriggerDialog(key: TriggerKey, onTrigger: () => void): void {
  const count = useStore((s) => s.triggers[key]);

  useEffect(() => {
    const lastSeen = seenTriggers.get(key) ?? 0;
    if (count !== lastSeen) {
      seenTriggers.set(key, count);
      // Only fire for non-zero counts — zero is the initial seed value.
      if (count > 0) onTrigger();
    }
  }, [count, key, onTrigger]);
}
