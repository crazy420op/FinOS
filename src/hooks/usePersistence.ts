"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { PersistedPayload } from "@/lib/store";
import { setWorkspaceVersion } from "@/lib/commandClient";
import { applyWorkspaceSnapshot, getSettingsRevision, startSettingsAutosave } from "@/lib/client/settingsPersistence";
import { readApiResponse } from "@/lib/client/apiResponse";

/** Hydrate the UI from the authoritative domain workspace. Mutations use
 * command endpoints; whole-state PUT sync is intentionally removed. */
export function usePersistence() {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const autosave = useRef<ReturnType<typeof startSettingsAutosave> | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        setStatus("loading");
        setError("");
        const settingsRevision = getSettingsRevision();
        const response = await fetch("/api/v1/state", { cache: "no-store" });
        if (response.status === 401) {
          router.replace("/login");
          return;
        }
        const body = await readApiResponse<PersistedPayload>(response);
        if (!body.data) throw new Error("Workspace response has no data");
        if (!cancelled) {
          applyWorkspaceSnapshot(body.data, settingsRevision);
          setWorkspaceVersion(body.meta?.version);
          setStatus("ready");
          autosave.current = startSettingsAutosave(setSaveError, setWorkspaceVersion);
        }
      } catch (error) {
        if (!cancelled) { setError(error instanceof Error ? error.message : "Unable to load workspace"); setStatus("error"); }
      }
    })();
    return () => { cancelled = true; autosave.current?.stop(); autosave.current = null; };
  }, [attempt, router]);
  return { status, error, saveError, retry: () => setAttempt((value) => value + 1), retrySave: () => autosave.current?.retry() };
}
