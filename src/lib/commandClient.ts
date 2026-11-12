"use client";

import { useStore, type PersistedPayload } from "./store";
import { readApiResponse } from "./client/apiResponse";
import { csrfToken } from "./client/csrf";
import { applyWorkspaceSnapshot, getSettingsRevision } from "./client/settingsPersistence";
export { csrfToken } from "./client/csrf";
let workspaceVersion: string | undefined;
const pendingCommands = new Set<string>();
// Retain only unresolved attempts in this page session. A confirmed operation
// releases its key so a later intentional identical payment remains possible.
const retryKeys = new Map<string, string>();
export function setWorkspaceVersion(version: string | undefined): void { workspaceVersion = version; }

export async function refreshWorkspace(): Promise<boolean> {
  const settingsRevision = getSettingsRevision();
  try {
    const response = await fetch("/api/v1/state", { cache: "no-store" });
    const state = await readApiResponse<PersistedPayload>(response);
    applyWorkspaceSnapshot(state.data, settingsRevision);
    workspaceVersion = state.meta?.version;
    useStore.getState().setWorkspaceRefreshError("");
    return true;
  } catch {
    useStore.getState().setWorkspaceRefreshError("The workspace could not refresh. Refresh it before submitting another change.");
    return false;
  }
}

export async function postCommand<T>(path: string, payload: unknown): Promise<T> {
  if (useStore.getState().workspaceRefreshError) throw new Error(useStore.getState().workspaceRefreshError);
  if (pendingCommands.has(path)) throw new Error("A request is already in progress. Wait for it to finish.");
  pendingCommands.add(path);
  try {
    return await executeCommand<T>(path, payload);
  } finally {
    pendingCommands.delete(path);
  }
}

async function executeCommand<T>(path: string, payload: unknown): Promise<T> {
  const bodyText = JSON.stringify(payload);
  const identity = JSON.stringify([useStore.getState().business.id, path, bodyText]);
  const key = retryKeys.get(identity) ?? crypto.randomUUID();
  retryKeys.set(identity, key);
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", "x-csrf-token": csrfToken(), "idempotency-key": key, ...(workspaceVersion ? { "x-workspace-version": workspaceVersion } : {}) },
    body: bodyText,
  });
  if (response.status >= 400 && response.status < 500) retryKeys.delete(identity);
  if (response.status === 409) await refreshWorkspace();
  const body = await readApiResponse<T>(response);
  retryKeys.delete(identity);
  // The command is confirmed saved. A failed read must not turn it into a
  // failed mutation: callers would keep the form open and submit it again.
  workspaceVersion = body.meta?.version ?? workspaceVersion;
  await refreshWorkspace();
  return body.data;
}
