// Optional LLM provider adapter (OpenAI-compatible, server-only).
//
// Security properties:
// - server-only: throws in browser contexts (no browser secrets);
// - input is sanitized + PII-redacted before any network call;
// - injection / direct-mutation inputs never reach the network;
// - model output is strictly validated against the closed catalog, then
//   permission + locked-period checks are re-applied (the model cannot
//   bypass them);
// - timeouts, HTTP errors, malformed JSON and schema violations all fall
//   back deterministically to the local resolver (source: "fallback").

import { getCatalogEntry, isCatalogActionId } from "../../copilot/catalog";
import { canExecuteAction, permissionDeniedMessage } from "../../copilot/permissions";
import { checkActionPeriod } from "../../copilot/lockedPeriod";
import { guardCopilotInput } from "../../copilot/guardrails";
import { resolveCopilotInput } from "../../copilot/resolver";
import type {
  CopilotContext,
  CopilotDecision,
  CopilotFilter,
  CopilotIntent,
  CopilotModelOutput,
} from "../../copilot/types";
import { buildProviderContext } from "./context";
import { verifyProviderIdentity } from "./narrative";

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  expectedPin?: string;
  expectedFingerprint?: string;
  timeoutMs?: number;
  /** Injectable for tests; defaults to global `fetch`. */
  fetchFn?: typeof fetch;
}

export const DEFAULT_TIMEOUT_MS = 3500;

const PROVIDER_SYSTEM_PROMPT = [
  "You are finOS copilot. Return ONLY a JSON object (no markdown, no extra text).",
  "Allowed actionId values (closed list):",
  // Keep in sync with catalog.ts; validated server-side anyway.
  "nav.dashboard, nav.sales, nav.purchases, nav.inventory, nav.parties,",
  "nav.collections, nav.accounting, nav.gst, nav.reports, nav.operations,",
  "act.newInvoice, act.newBill, act.newReceipt, act.newPayment, act.newParty,",
  "act.newItem, act.newJournal, exp.tally, exp.gstr1, exp.gstr3b, exp.irn, exp.upi,",
  "help.shortcuts, help.settings, help.api, help.lang,",
  "explain.ledgerBalance, explain.outstanding, explain.tax, explain.lockedPeriod, explain.gst,",
  "filter.invoices.overdue, filter.invoices.unpaid, filter.parties.customers, filter.items.lowStock.",
  "Respond with {\"actionId\": <one of the list>, \"confidence\": <0 to 1>}.",
  "Never invent an actionId. Never return delete/post/approve/edit/update instructions.",
  "If the user asks for anything outside navigation, dialogs, filters, exports, help or explanations, return actionId help.shortcuts.",
].join(" ");

/**
 * Read provider config from server env vars. Returns null when not
 * configured (local-only mode). Throws in browser contexts.
 *
 * Env: COPILOT_BASE_URL, COPILOT_API_KEY, COPILOT_MODEL, COPILOT_TIMEOUT_MS
 */
export function providerConfigFromEnv(env: Record<string, string | undefined> = process.env as Record<string, string | undefined>): ProviderConfig | null {
  if (typeof window !== "undefined") {
    throw new Error("Provider config must only be resolved on the server.");
  }
  const baseUrl = (env.COPILOT_BASE_URL ?? "").trim();
  const apiKey = (env.COPILOT_API_KEY ?? "").trim();
  const model = (env.COPILOT_MODEL ?? "").trim();
  if (!baseUrl || !apiKey || !model) return null;
  const rawTimeout = Number(env.COPILOT_TIMEOUT_MS ?? "");
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 && rawTimeout <= 15000 ? Math.floor(rawTimeout) : DEFAULT_TIMEOUT_MS;
  const expectedPin = (env.FINOS_COPILOT_MODEL_PIN ?? "").trim() || undefined;
  const expectedFingerprint = (env.FINOS_COPILOT_SYSTEM_FINGERPRINT ?? "").trim() || undefined;
  return { baseUrl: baseUrl.replace(/\/$/, ""), apiKey, model, expectedPin, expectedFingerprint, timeoutMs };
}

/** Strip ``` fences if the model added them, then JSON-parse. */
export function parseModelContent(content: string): unknown {
  let s = (content ?? "").trim();
  const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence?.[1]) s = fence[1].trim();
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function isAllowedFilter(value: unknown): CopilotFilter | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const f = value as Record<string, unknown>;
  const kind = f.kind;
  if (kind === "invoices" && (f.collectionState === "overdue" || f.collectionState === "unpaid")) {
    return { kind: "invoices", collectionState: f.collectionState };
  }
  if (kind === "parties" && f.partyType === "customer") {
    return { kind: "parties", partyType: "customer" };
  }
  if (kind === "items" && f.lowStockOnly === true) {
    return { kind: "items", lowStockOnly: true };
  }
  return undefined;
}

/**
 * Strict validation: returns a typed output only when `value` is exactly
 * an allowlisted action with a numeric confidence in [0,1]. Anything else
 * (unknown/mutation ids, extra payloads, string confidence) => null.
 */
export function validateModelOutput(value: unknown): CopilotModelOutput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const actionIdRaw = v.actionId;
  if (typeof actionIdRaw !== "string") return null;
  if (!isCatalogActionId(actionIdRaw)) return null; // unknown / mutation rejected
  const confidence = v.confidence;
  if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null;
  const entry = getCatalogEntry(actionIdRaw);
  if (!entry) return null;
  // Filter is only meaningful for filter entries; ignore otherwise.
  const filter = entry.kind === "filter" ? isAllowedFilter(v.filter) : undefined;
  return { actionId: actionIdRaw, confidence: Number(confidence.toFixed(3)), filter };
}

function fallback(input: string, context: CopilotContext): CopilotDecision {
  const local = resolveCopilotInput(input, context);
  return { ...local, source: local.status === "action" ? "fallback" : local.source };
}

/** Map a validated model output to a decision, re-applying guards. */
export function decisionFromProviderOutput(
  output: CopilotModelOutput,
  context: CopilotContext,
  redactedInput: string,
): CopilotDecision {
  const entry = getCatalogEntry(output.actionId)!;
  const intentType: CopilotIntent["type"] =
    entry.kind === "navigate" ? "navigate"
    : entry.kind === "open-dialog" ? "open-dialog"
    : entry.kind === "filter" ? "filter"
    : entry.kind === "explain" ? "explain"
    : entry.kind === "export" ? "export"
    : "help";
  const intent: CopilotIntent = { type: intentType, confidence: output.confidence, redactedInput, filter: output.filter };

  if (!canExecuteAction(context.permissions, output.actionId)) {
    return {
      status: "blocked",
      intent: { ...intent, type: "blocked", confidence: 0.9 },
      message: permissionDeniedMessage(output.actionId),
      reason: "permission-denied",
      confidence: 0.9,
      source: "provider",
      redactedInput,
    };
  }
  const periodCheck = checkActionPeriod(context, output.actionId);
  if (!periodCheck.allowed) {
    return {
      status: "blocked",
      intent: { ...intent, type: "blocked", confidence: 0.9 },
      message: periodCheck.message,
      reason: "locked-period",
      confidence: 0.9,
      source: "provider",
      redactedInput,
    };
  }
  return {
    status: "action",
    intent,
    action: {
      id: output.actionId,
      kind: entry.kind,
      targetModule: entry.targetModule,
      trigger: entry.trigger,
      filter: output.filter,
    },
    message: entry.description,
    confidence: output.confidence,
    source: "provider",
    redactedInput,
  };
}

/**
 * Resolve with provider + deterministic fallback. Never throws for
 * provider failures — always returns a decision (local/fallback).
 */
export async function resolveWithProvider(
  input: string,
  context: CopilotContext,
  config: ProviderConfig | null,
): Promise<CopilotDecision> {
  const guard = guardCopilotInput(input);
  // Guard the raw input AND the redacted form before any network call.
  if (guard.injection || guard.mutationRequest) {
    return resolveCopilotInput(input, context);
  }
  if (!config) return resolveCopilotInput(input, context);
  if (typeof window !== "undefined") {
    return resolveCopilotInput(input, context);
  }
  if (!guard.sanitized) {
    return resolveCopilotInput(input, context);
  }

  const fetchFn = config.fetchFn ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const providerContext = buildProviderContext(context);
    const response = await fetchFn(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: PROVIDER_SYSTEM_PROMPT },
          {
            role: "user",
            content: JSON.stringify({
              input: guard.redacted,
              context: providerContext,
            }),
          },
        ],
      }),
    });
    if (!response.ok) return fallback(input, context);
    const json = (await response.json()) as {
      model?: string;
      system_fingerprint?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };

    const verification = verifyProviderIdentity(
      { model: json.model, system_fingerprint: json.system_fingerprint },
      config.model,
      config.expectedPin,
      config.expectedFingerprint,
    );
    if (!verification.valid) {
      return fallback(input, context);
    }

    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== "string") return fallback(input, context);
    const parsed = parseModelContent(content);
    const validated = validateModelOutput(parsed);
    if (!validated) return fallback(input, context);
    return decisionFromProviderOutput(validated, context, guard.redacted);
  } catch {
    // Timeout / abort / network / JSON errors -> deterministic fallback.
    return fallback(input, context);
  } finally {
    clearTimeout(timer);
  }
}
