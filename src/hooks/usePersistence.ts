"use client";

// Persistence bridge — connects the Zustand store to /api/v1/state.
//
// On mount: fetches the server snapshot and swaps it in (replaceState).
// The initial SSR render uses the deterministic seed (identical on server &
// client, so no hydration mismatch); the swap happens post-hydration.
//
// After hydration: subscribes to store changes and debounces a full-state PUT
// 800ms after the last mutation. Fire-and-forget with failure logging.
//
// Exclusions: UI state (activeModule, selectedPeriod, triggers) never syncs.

import { useEffect, useRef } from "react";
import { useStore, type PersistedPayload } from "@/lib/store";

const DEMO_API_KEY = "finos_demo_a7b2c9d4e8f1";
const SYNC_DEBOUNCE_MS = 800;

export function usePersistence() {
  const hydrated = useRef(false);

  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;

    let cancelled = false;

    (async () => {
      try {
        const res = await fetch("/api/v1/state");
        if (!res.ok) return;
        const json = (await res.json()) as { data?: PersistedPayload };
        if (!cancelled && json.data) {
          useStore.getState().replaceState(json.data);
        }
      } catch (e) {
        console.warn("[finOS] hydration from server failed; running on seed data", e);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced push-sync after hydration
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let skipFirst = true;

    const buildPayload = (s: ReturnType<typeof useStore.getState>): PersistedPayload => ({
      business: s.business,
      accounts: s.accounts,
      parties: s.parties,
      items: s.items,
      invoices: s.invoices,
      bills: s.bills,
      receipts: s.receipts,
      payments: s.payments,
      journals: s.journals,
      stockMovements: s.stockMovements,
      appState: {
        partner: s.partner,
        costCenters: s.costCenters,
        budgets: s.budgets,
        periodLocks: s.periodLocks,
        invoiceTemplate: s.invoiceTemplate,
        customFields: s.customFields,
        settings: s.settings,
      },
    });

    const unsub = useStore.subscribe((s) => {
      // Skip the initial seed state and pure UI-state changes.
      if (skipFirst) {
        skipFirst = false;
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const payload = buildPayload(useStore.getState());
          await fetch("/api/v1/state", {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": DEMO_API_KEY,
            },
            body: JSON.stringify({ data: payload }),
          });
        } catch (e) {
          console.warn("[finOS] state sync failed (will retry on next change)", e);
        }
      }, SYNC_DEBOUNCE_MS);
    });

    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, []);
}
