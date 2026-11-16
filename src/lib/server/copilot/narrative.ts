// Bounded narrative adapter for optional P5 narration.
//
// - Receives ONLY category and locale — never facts, amounts, names, IDs, notes, or PII
// - Strict JSON output validation with banned verb and digit checks
// - 2.5s timeout, NO network retry, deterministic template fallback
// - Server-owned pinned model from consent record
// - Output schema: { text: string } — single sentence, max 280 chars

import { providerConfigFromEnv, parseModelContent } from "./provider";
import type { ProviderConfig } from "./provider";

export const NARRATION_TIMEOUT_MS = 2500;
export const MAX_NARRATION_LENGTH = 280;

export const BANNED_VERBS = Object.freeze([
  "post", "approve", "file", "submit", "pay", "settle", "send", "allocate", "lock", "unlock",
  "guarantee", "comply", "correct", "fix",
]);

export const BANNED_CLAIMS = Object.freeze([
  "filed", "paid", "settled", "compliant", "matched", "no action needed",
  "all clear", "100% matched", "missing itc", "unclaimed itc", "eligible itc",
  "we checked", "i reconciled", "ai accountant",
]);

/** Input from the server: ONLY category (signalId) and locale. NO template, NO facts. */
export interface NarrationInput {
  /** Signal category for context (e.g., "receivables.overdue") */
  category: string;
  /** User locale for language (en/hi) */
  locale: string;
}

export interface NarrationOutput {
  text: string;
}

export interface NarrationConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

function providerConfigFromNarrationConsent(
  consentModelId: string | null,
  env: Record<string, string | undefined> = process.env as Record<string, string | undefined>
): NarrationConfig | null {
  if (typeof window !== "undefined") {
    throw new Error("Narration config must only be resolved on the server.");
  }
  if (!consentModelId) return null;
  const baseUrl = (env.COPILOT_BASE_URL ?? "").trim();
  const apiKey = (env.COPILOT_API_KEY ?? "").trim();
  if (!baseUrl || !apiKey) return null;
  const rawTimeout = Number(env.COPILOT_TIMEOUT_MS ?? "");
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 && rawTimeout <= NARRATION_TIMEOUT_MS
    ? Math.floor(rawTimeout)
    : NARRATION_TIMEOUT_MS;
  return { baseUrl: baseUrl.replace(/\/$/, ""), apiKey, model: consentModelId, timeoutMs };
}

const NARRATION_SYSTEM_PROMPT = [
  "You are finOS assistant. Return ONLY a JSON object with key \"text\" (no markdown, no extra text).",
  "Rewrite the given template into a single plain sentence in the requested locale.",
  "Constraints:",
  "- Maximum 280 characters.",
  "- No amounts, names, IDs, GSTINs, phones, or any PII — only the words provided in the template.",
  "- No model arithmetic, no currency conversion, no rounding.",
  "- Banned verbs: post, approve, file, submit, pay, settle, send, allocate, lock, unlock, guarantee, comply, correct, fix.",
  "- Banned claims: filed, paid, settled, compliant, matched, 'no action needed', 'all clear', '100% matched', 'missing itc', 'unclaimed itc', 'eligible itc', 'we checked', 'i reconciled', 'ai accountant'.",
  "- Do not add facts not present in the template.",
  "- Do not invent entities.",
  "- If the template is in English, translate to the requested locale (en/hi); otherwise preserve meaning.",
].join(" ");

export function containsBannedVerb(text: string): boolean {
  const lower = text.toLowerCase();
  return BANNED_VERBS.some((verb) => lower.includes(verb));
}

export function containsBannedClaim(text: string): boolean {
  const lower = text.toLowerCase();
  return BANNED_CLAIMS.some((claim) => lower.includes(claim));
}

export function containsHallucinatedDigit(text: string, template: string): boolean {
  // Extract all digit sequences from both strings
  const templateDigits: string[] = template.match(/\d+/g) ?? [];
  const textDigits: string[] = text.match(/\d+/g) ?? [];
  // Any digit in output not present in template is a hallucination
  for (const d of textDigits) {
    if (!templateDigits.includes(d)) return true;
  }
  return false;
}

export function validateNarrationOutput(value: unknown, template: string): NarrationOutput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const text = v.text;
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_NARRATION_LENGTH) return null;
  if (containsBannedVerb(trimmed)) return null;
  if (containsBannedClaim(trimmed)) return null;
  if (containsHallucinatedDigit(trimmed, template)) return null;
  // Must be valid JSON-serializable string
  try {
    JSON.stringify({ text: trimmed });
  } catch {
    return null;
  }
  return { text: trimmed };
}

/**
 * Build the user content for the narration request.
 * Sends ONLY category and locale to the provider — never the template or any facts.
 * The template is kept server-side for validation and fallback.
 */
export function buildNarrationUserContent(input: NarrationInput): string {
  return JSON.stringify({
    category: input.category,
    locale: input.locale,
  });
}

export async function narrateWithProvider(
  input: NarrationInput,
  template: string,
  config: NarrationConfig | null,
): Promise<NarrationOutput | null> {
  if (!config) return null;
  if (typeof window !== "undefined") return null;

  const fetchFn = config.fetchFn ?? fetch;
  const timeoutMs = config.timeoutMs ?? NARRATION_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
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
          { role: "system", content: NARRATION_SYSTEM_PROMPT },
          { role: "user", content: buildNarrationUserContent(input) },
        ],
      }),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== "string") return null;
    const parsed = parseModelContent(content);
    return validateNarrationOutput(parsed, template);
  } catch {
    // Timeout / abort / network / JSON errors -> no narration (fallback to template)
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Get narration for a signal card. Returns the model narration if successful
 * and consent/config allow it; otherwise returns the deterministic template.
 * This function never throws — errors are absorbed and template is returned.
 */
export async function getNarration(
  input: NarrationInput,
  template: string,
  consentModelId: string | null,
  narrationEnabled: boolean,
  providerEnabled: boolean,
): Promise<string> {
  // Narration requires both narration consent AND provider consent
  if (!narrationEnabled || !providerEnabled) return template;

  const config = providerConfigFromNarrationConsent(consentModelId);
  const narration = await narrateWithProvider(input, template, config);
  if (narration) return narration.text;
  return template;
}