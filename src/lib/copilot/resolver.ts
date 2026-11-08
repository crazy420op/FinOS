// Deterministic local copilot resolver — no model, no network, no I/O.
//
// Pipeline (fail-closed, in order):
//   1. sanitize + redact (guardrails)
//   2. injection -> blocked (never calls provider, never maps to an action)
//   3. direct-mutation request -> blocked (copilot never mutates data)
//   4. score closed catalog entries by exact phrase / keyword overlap
//   5. permission filter -> blocked when the caller lacks the permission
//   6. locked-period filter for period-sensitive create actions
//   7. anything else -> clarify (never guess a mutation)

import { ACTION_CATALOG, getCatalogEntry, type CatalogEntry } from "./catalog";
import { canExecuteAction, permissionDeniedMessage } from "./permissions";
import { checkActionPeriod, isPeriodLocked } from "./lockedPeriod";
import { guardCopilotInput, sanitizeInput } from "./guardrails";
import type {
  CatalogActionId,
  CopilotContext,
  CopilotDecision,
  CopilotFilter,
  CopilotIntent,
} from "./types";

function norm(text: string): string {
  return sanitizeInput(text).toLowerCase();
}

function tokenize(text: string): string[] {
  return text
    .split(/[^a-z0-9-]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export interface ScoredEntry {
  entry: CatalogEntry;
  score: number;
}

/** Deterministic phrase/keyword scoring. Exported for tests. */
export function scoreCatalog(normalizedInput: string): ScoredEntry[] {
  const text = norm(normalizedInput);
  if (!text) return [];
  const tokens = new Set(tokenize(text));
  const scored: ScoredEntry[] = [];
  for (const entry of ACTION_CATALOG) {
    let score = 0;
    for (const phrase of entry.phrases) {
      if (text === phrase) score += 3;
      else if (text.includes(phrase)) score += 2;
    }
    for (const keyword of entry.keywords) {
      if (keyword.includes("-") || keyword.includes(" ")) {
        if (text.includes(keyword)) score += 1;
      } else if (tokens.has(keyword)) {
        score += 1;
      }
    }
    // Slight deterministic preference for dialogs over bare navigation when
    // a create verb is present ("new", "create", "add", "record", "open the").
    if (score > 0 && entry.kind === "open-dialog" && /\b(new|create|add|record|open|draft|log)\b/.test(text)) {
      score += 0.5;
    }
    // Explain intent: "why/how/what/explain" boosts explain entries.
    if (score > 0 && entry.kind === "explain" && /\b(why|how|what|explain|meaning)\b/.test(text)) {
      score += 0.5;
    }
    if (score > 0) scored.push({ entry, score });
  }
  // Score desc, then id asc for a stable deterministic tie-break.
  scored.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
  return scored;
}

function confidenceFor(score: number): number {
  if (score >= 3) return 1;
  if (score >= 2) return 0.9;
  if (score >= 1.5) return 0.8;
  return 0.7;
}

function filterForAction(id: CatalogActionId): CopilotFilter | undefined {
  switch (id) {
    case "filter.invoices.overdue":
      return { kind: "invoices", collectionState: "overdue" };
    case "filter.invoices.unpaid":
      return { kind: "invoices", collectionState: "unpaid" };
    case "filter.parties.customers":
      return { kind: "parties", partyType: "customer" };
    case "filter.items.lowStock":
      return { kind: "items", lowStockOnly: true };
    default:
      return undefined;
  }
}

function intentTypeFor(kind: CatalogEntry["kind"]): CopilotIntent["type"] {
  switch (kind) {
    case "navigate":
      return "navigate";
    case "open-dialog":
      return "open-dialog";
    case "filter":
      return "filter";
    case "explain":
      return "explain";
    case "export":
      return "export";
    case "help":
      return "help";
  }
}

/**
 * Visible actions for a context (permission + period filtered), used by the
 * UI to render suggestions. Order is catalog order (deterministic).
 */
export function listVisibleActions(context: CopilotContext): CatalogEntry[] {
  return ACTION_CATALOG.filter((entry) => {
    if (!canExecuteAction(context.permissions, entry.id)) return false;
    if (!checkActionPeriod(context, entry.id).allowed) return false;
    return true;
  });
}

/**
 * Resolve a raw utterance against a context. Pure and deterministic:
 * same (input, context) always yields the same decision.
 */
export function resolveCopilotInput(rawInput: string, context: CopilotContext): CopilotDecision {
  const guard = guardCopilotInput(rawInput);
  const redactedInput = guard.redacted;
  const baseIntent = { redactedInput, confidence: 0 };

  if (!guard.sanitized) {
    return {
      status: "clarify",
      intent: { ...baseIntent, type: "clarify" },
      message: "Type what you want to do — for example “new invoice” or “go to GST”.",
      confidence: 0,
      source: "local",
      redactedInput,
    };
  }

  if (guard.injection) {
    return {
      status: "blocked",
      intent: { ...baseIntent, type: "blocked", confidence: 0.95 },
      message: "I can only help with navigation, opening dialogs, filters, exports and read-only explanations. I cannot change data from a prompt.",
      reason: "unsafe-input",
      confidence: 0.95,
      source: "local",
      redactedInput,
    };
  }

  if (guard.mutationRequest) {
    return {
      status: "blocked",
      intent: { ...baseIntent, type: "blocked", confidence: 0.95 },
      message: "I cannot modify data from a prompt. To create a document, I can open its dialog; to review data, use the filter or explanation options.",
      reason: "mutation-request",
      confidence: 0.95,
      source: "local",
      redactedInput,
    };
  }

  const scored = scoreCatalog(guard.sanitized);
  const best = scored[0];

  if (!best) {
    return {
      status: "unknown",
      intent: { ...baseIntent, type: "unknown", confidence: 0 },
      message: "I did not understand that. Try “new invoice”, “go to GST”, “show overdue invoices”, or “explain the balance”.",
      confidence: 0,
      source: "local",
      redactedInput,
    };
  }

  const { entry } = best;
  const confidence = confidenceFor(best.score);
  const filter = filterForAction(entry.id);
  const intent: CopilotIntent = {
    type: intentTypeFor(entry.kind),
    confidence,
    redactedInput,
    filter,
  };

  if (!canExecuteAction(context.permissions, entry.id)) {
    return {
      status: "blocked",
      intent: { ...intent, type: "blocked", confidence: 0.9 },
      message: permissionDeniedMessage(entry.id),
      reason: "permission-denied",
      confidence: 0.9,
      source: "local",
      redactedInput,
    };
  }

  const periodCheck = checkActionPeriod(context, entry.id);
  if (!periodCheck.allowed) {
    return {
      status: "blocked",
      intent: { ...intent, type: "blocked", confidence: 0.9 },
      message: periodCheck.message,
      reason: "locked-period",
      confidence: 0.9,
      source: "local",
      redactedInput,
    };
  }

  // Locked-period hint for non-sensitive actions: navigate/explain stay
  // available but the caller sees the lock state in the message.
  const lockedNote = isPeriodLocked(context.periodLocks, context.selectedPeriod)
    ? ` Period ${context.selectedPeriod} is locked (read-only).`
    : "";

  return {
    status: "action",
    intent,
    action: {
      id: entry.id,
      kind: entry.kind,
      targetModule: entry.targetModule,
      trigger: entry.trigger,
      filter,
    },
    message: `${entry.description}${lockedNote}`,
    confidence,
    source: "local",
    redactedInput,
  };
}

/** Lookup helper for UI code (returns undefined for non-catalog ids). */
export function describeAction(id: string): CatalogEntry | undefined {
  return getCatalogEntry(id as CatalogActionId);
}
