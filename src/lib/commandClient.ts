"use client";

import { useStore, type PersistedPayload } from "./store";
let workspaceVersion: string | undefined;
export function setWorkspaceVersion(version: string | undefined): void { workspaceVersion = version; }

export function csrfToken(): string {
  const cookie = document.cookie.split("; ").find((part) => part.startsWith("finos_csrf="));
  return cookie ? decodeURIComponent(cookie.slice("finos_csrf=".length)) : "";
}

export async function postCommand<T>(path: string, payload: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", "x-csrf-token": csrfToken(), "idempotency-key": crypto.randomUUID(), ...(workspaceVersion ? { "x-workspace-version": workspaceVersion } : {}) },
    body: JSON.stringify(payload),
  });
  const body = await response.json();
  if (!response.ok) {
    if (response.status === 409) {
      const latest = await fetch("/api/v1/state", { cache: "no-store" });
      if (latest.ok) { const fresh = await latest.json() as { data: PersistedPayload; meta?: { version: string } }; useStore.getState().replaceState(fresh.data); workspaceVersion = fresh.meta?.version; }
    }
    throw new Error(body.error?.message ?? `Request failed (${response.status})`);
  }
  const stateResponse = await fetch("/api/v1/state", { cache: "no-store" });
  if (!stateResponse.ok) throw new Error("Saved, but the workspace could not refresh. Reload the page.");
  const state = await stateResponse.json() as { data: PersistedPayload; meta?: { version: string } };
  useStore.getState().replaceState(state.data);
  workspaceVersion = state.meta?.version;
  return body.data as T;
}
