"use client";

import { useEffect, useRef } from "react";
import { useStore, type PersistedPayload } from "@/lib/store";
import { setWorkspaceVersion } from "@/lib/commandClient";

/** Hydrate the UI from the authoritative domain workspace. Mutations use
 * command endpoints; whole-state PUT sync is intentionally removed. */
export function usePersistence() {
  const hydrated = useRef(false);
  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const response = await fetch("/api/v1/state", { cache: "no-store" });
        if (!response.ok) return;
        const body = await response.json() as { data?: PersistedPayload; meta?: { version: string } };
        if (!cancelled && body.data) {
          useStore.getState().replaceState(body.data);
          setWorkspaceVersion(body.meta?.version);
          let previous = useStore.getState();
          unsubscribe = useStore.subscribe((next) => {
            const before = JSON.stringify([previous.business, previous.partner, previous.costCenters, previous.budgets, previous.invoiceTemplate, previous.customFields, previous.settings]);
            const after = JSON.stringify([next.business, next.partner, next.costCenters, next.budgets, next.invoiceTemplate, next.customFields, next.settings]);
            if (before === after) { previous = next; return; }
            previous = next;
            if (saveTimer) clearTimeout(saveTimer);
            saveTimer = setTimeout(() => {
              const state = useStore.getState();
              const csrf = document.cookie.split("; ").find((part) => part.startsWith("finos_csrf="))?.slice(11) ?? "";
              void fetch("/api/v1/settings", { method: "PUT", headers: { "content-type": "application/json", "x-csrf-token": csrf },
                body: JSON.stringify({ business: state.business, partner: state.partner, costCenters: state.costCenters,
                  budgets: state.budgets, invoiceTemplate: state.invoiceTemplate, customFields: state.customFields, settings: state.settings }) })
                .then((result) => { if (!result.ok) throw new Error(`Settings save failed (${result.status})`); })
                .catch((error) => console.warn("[finOS] settings save failed", error));
            }, 400);
          });
        }
      } catch (error) {
        console.warn("[finOS] workspace hydration failed", error);
      }
    })();
    return () => { cancelled = true; unsubscribe?.(); if (saveTimer) clearTimeout(saveTimer); };
  }, []);
}
