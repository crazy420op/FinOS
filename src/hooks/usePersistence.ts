"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useStore, type PersistedPayload } from "@/lib/store";
import { setWorkspaceVersion } from "@/lib/commandClient";

/** Hydrate the UI from the authoritative domain workspace. Mutations use
 * command endpoints; whole-state PUT sync is intentionally removed. */
export function usePersistence() {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        setStatus("loading");
        setError("");
        const response = await fetch("/api/v1/state", { cache: "no-store" });
        if (response.status === 401) {
          router.replace("/login");
          return;
        }
        if (!response.ok) throw new Error(`Workspace request failed (${response.status})`);
        const body = await response.json() as { data?: PersistedPayload; meta?: { version: string } };
        if (!body.data) throw new Error("Workspace response has no data");
        if (!cancelled && body.data) {
          useStore.getState().replaceState(body.data);
          setWorkspaceVersion(body.meta?.version);
          setStatus("ready");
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
                .then((result) => { if (!result.ok) throw new Error(`Settings save failed (${result.status})`); if (!cancelled) setSaveError(""); })
                .catch((error) => { if (!cancelled) setSaveError(error instanceof Error ? error.message : "Settings save failed"); });
            }, 400);
          });
        }
      } catch (error) {
        if (!cancelled) { setError(error instanceof Error ? error.message : "Unable to load workspace"); setStatus("error"); }
      }
    })();
    return () => { cancelled = true; unsubscribe?.(); if (saveTimer) clearTimeout(saveTimer); };
  }, [attempt, router]);
  return { status, error, saveError, retry: () => setAttempt((value) => value + 1) };
}
