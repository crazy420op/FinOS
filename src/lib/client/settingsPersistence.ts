import { useStore, type PersistedPayload } from "../store";
import { csrfToken } from "./csrf";
import { readApiResponse } from "./apiResponse";

function settingsPayload() {
  const { business, partner, costCenters, budgets, invoiceTemplate, customFields, settings } = useStore.getState();
  return { business, partner, costCenters, budgets, invoiceTemplate, customFields, settings };
}

function settingsPatch(snapshot: string, baseline: string | undefined) {
  const current = JSON.parse(snapshot) as ReturnType<typeof settingsPayload>;
  const previous: Partial<typeof current> = baseline ? JSON.parse(baseline) : {};
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(current)) {
    if (JSON.stringify(value) === JSON.stringify(previous[key])) continue;
    const priorBusiness = previous.business;
    patch[key] = key === "business" && priorBusiness
      ? Object.fromEntries(Object.entries(current.business).filter(([field, entry]) => entry !== priorBusiness[field as keyof typeof priorBusiness]))
      : value;
  }
  return patch;
}

let savedSettings: string | undefined;
let applyingSnapshot = false;
let activeSave: Promise<void> | undefined;
let savedSettingsRevision = 0;

export function getSettingsRevision(): number { return savedSettingsRevision; }

export function applyWorkspaceSnapshot(payload: PersistedPayload, readRevision = savedSettingsRevision): void {
  const local = JSON.stringify(settingsPayload());
  const sameBusiness = useStore.getState().business.id === payload.business.id;
  // A read started before a completed settings write can carry older settings,
  // even when the local draft is now clean. Keep that acknowledged write.
  const preserveLocalSettings = sameBusiness && savedSettings !== undefined &&
    (local !== savedSettings || readRevision !== savedSettingsRevision);
  applyingSnapshot = true;
  try {
    useStore.getState().replaceState(payload, { preserveLocalSettings });
    if (!preserveLocalSettings) savedSettings = JSON.stringify(settingsPayload());
  } finally {
    applyingSnapshot = false;
  }
}

/** Serialize writes: aborting a request cannot undo a database commit. */
export function startSettingsAutosave(onError: (message: string) => void, onVersion?: (version: string) => void) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), 400);
  };
  const flush = async () => {
    if (stopped) return;
    if (activeSave) {
      await activeSave;
      if (!stopped) schedule();
      return;
    }
    const snapshot = JSON.stringify(settingsPayload());
    if (snapshot === savedSettings) return;
    activeSave = (async () => {
      try {
        const response = await fetch("/api/v1/settings", {
          method: "PUT", headers: { "content-type": "application/json", "x-csrf-token": csrfToken() }, body: JSON.stringify(settingsPatch(snapshot, savedSettings)),
        });
        const body = await readApiResponse(response);
        savedSettings = snapshot;
        savedSettingsRevision++;
        if (!stopped && body.meta?.version) onVersion?.(body.meta.version);
        if (!stopped) onError("");
      } catch (error) {
        if (!stopped) onError(error instanceof Error ? error.message : "Unable to save settings");
      } finally {
        activeSave = undefined;
        if (!stopped && JSON.stringify(settingsPayload()) !== snapshot) schedule();
      }
    })();
    await activeSave;
  };
  let previous = JSON.stringify(settingsPayload());
  const unsubscribe = useStore.subscribe(() => {
    const next = JSON.stringify(settingsPayload());
    if (!applyingSnapshot && next !== previous) schedule();
    previous = next;
  });
  if (previous !== savedSettings) schedule();
  return {
    retry: () => void flush(),
    stop: () => { stopped = true; unsubscribe(); if (timer) clearTimeout(timer); },
  };
}
