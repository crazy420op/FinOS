// Copilot public entry point (client-safe).
// UI integration (main agent): build a `CopilotContext` from the store
// (`activeModule`, `selectedPeriod`, `periodLocks`) + server permissions,
// call `resolveCopilotInput(text, ctx)`, then map `decision.action` to
// `setModule` / `bumpTrigger` / dialog openers. Never execute a mutation.

export * from "./types";
export * from "./catalog";
export * from "./permissions";
export * from "./lockedPeriod";
export * from "./guardrails";
export * from "./resolver";
