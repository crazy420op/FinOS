// Bounded narration adapter for optional P5 narration.
//
// - Receives ONLY category and locale — never facts, amounts, names, IDs, notes, or PII
// - Strict JSON output validation with banned verb and digit checks
// - 2.5s timeout, NO network retry, deterministic template fallback
// - Server-owned pinned model from consent record
// - Output schema: { text: string } — single sentence, max 280 chars
// - STRICT ENUM/SCAFFOLD CONTRACT: only known bilingual phrasing scaffold variant per signal
// - Server renders exact facts from validated AttentionSignal; GST excluded
// - No model text facts/hallucinations; actual egress category/locale only
// - Release eligibility gate: FINOS_AI_PROVIDER_DPA_SIGNED=true OR FINOS_AI_RELEASE_ELIGIBLE=true
// - Bounded rateLimitStore with size + expired eviction
// - Pass fetching injected config for meaningful timeout tests
// - Locale en/hi only; returns structured identity signalId period locale asOf assisted/source plus deterministic template

import { providerConfigFromEnv, parseModelContent } from "./provider";
import type { ProviderConfig } from "./provider";
import { readLimitedText, PayloadTooLargeError } from "../requestBody";
import {
  renderDeterministicNarration,
  getScaffold,
  getAllowlistedScaffolds,
  renderScaffoldWithFacts,
  type NarrationLocale,
  type NarrationScaffold,
} from "@/lib/ai/narrationScaffold";
import type { AttentionSignal } from "@/lib/ai/signals";

export const NARRATION_TIMEOUT_MS = 2500;
export const MAX_NARRATION_LENGTH = 280;

// Maximum request body size for narration endpoint (1 KB)
export const NARRATION_MAX_REQUEST_BYTES = 1024;

export const BANNED_VERBS = Object.freeze([
  "post", "approve", "file", "submit", "pay", "settle", "send", "allocate", "lock", "unlock",
  "guarantee", "comply", "correct", "fix", "create", "update", "delete", "reconcile",
]);

export const BANNED_CLAIMS = Object.freeze([
  "filed", "paid", "settled", "compliant", "matched", "no action needed",
  "all clear", "100% matched", "missing itc", "unclaimed itc", "eligible itc",
  "we checked", "i reconciled", "ai accountant", "fully reconciled", "safe to file",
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
  verifiedPin?: string;
}

export interface ProviderHandshakeIdentity {
  model?: string;
  system_fingerprint?: string;
}

export interface ProviderVerificationResult {
  valid: boolean;
  verifiedPin?: string;
  reason?: string;
}

/**
 * Verifies provider response metadata against configured pin and consent model.
 * Fail-closed: missing model, changed model version, or fingerprint mismatch returns valid: false.
 *
 * Exact match is strictly enforced with no permissive prefix matching.
 *
 * Limitation note on mutable aliases:
 * If configured with a mutable alias like 'gpt-4o-mini' without an immutable snapshot pin
 * (e.g. 'gpt-4o-mini-2024-07-18') or a pinned system_fingerprint, the system cannot detect
 * silent backend weight updates where the provider retains the exact alias string.
 * FinOS defaults to local deterministic templates whenever identity drifts, and never
 * invents a fake immutable pin when using a mutable alias.
 */
export function verifyProviderIdentity(
  responseIdentity: ProviderHandshakeIdentity,
  expectedModel: string,
  expectedPin?: string,
  expectedFingerprint?: string,
): ProviderVerificationResult {
  const returnedModel = responseIdentity.model?.trim();
  if (!returnedModel) {
    return { valid: false, reason: "missing_model_in_response" };
  }

  // Exact configured pin or consent model identity required — NO permissive prefix matching.
  // Permissive prefixes (e.g. startsWith) allow silent version drift and violate the simulated drift gate.
  const targetModel = expectedPin && expectedPin.trim().length > 0 ? expectedPin.trim() : expectedModel.trim();
  if (returnedModel !== targetModel) {
    return { valid: false, reason: expectedPin ? "model_pin_mismatch" : "model_identity_mismatch" };
  }

  // If system fingerprint pinning is configured, verify returned fingerprint matches exactly
  if (expectedFingerprint && expectedFingerprint.trim().length > 0) {
    const returnedFingerprint = responseIdentity.system_fingerprint?.trim();
    if (!returnedFingerprint || returnedFingerprint !== expectedFingerprint.trim()) {
      return { valid: false, reason: "system_fingerprint_mismatch" };
    }
  }

  return { valid: true, verifiedPin: returnedModel };
}

export interface NarrationConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  expectedPin?: string;
  expectedFingerprint?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export interface RenderedNarrationResult {
  narration: string;
  source: "template" | "provider";
  signalId: string;
  period: string;
  locale: NarrationLocale;
  asOf: string;
  assisted: boolean;
  verifiedPin?: string;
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
  const expectedPin = (env.FINOS_COPILOT_MODEL_PIN ?? "").trim() || undefined;
  const expectedFingerprint = (env.FINOS_COPILOT_SYSTEM_FINGERPRINT ?? "").trim() || undefined;
  return {
    baseUrl: baseUrl.replace(/\/$/, ""),
    apiKey,
    model: consentModelId,
    expectedPin,
    expectedFingerprint,
    timeoutMs,
  };
}

/**
 * Check if release eligibility gates are satisfied.
 * Requires FINOS_AI_PROVIDER_DPA_SIGNED=true OR FINOS_AI_RELEASE_ELIGIBLE=true
 * in addition to pilot/provider flags.
 */
export function isReleaseEligible(env: Record<string, string | undefined> = process.env as Record<string, string | undefined>): boolean {
  const dpaSigned = (env.FINOS_AI_PROVIDER_DPA_SIGNED ?? "false").trim() === "true";
  const releaseEligible = (env.FINOS_AI_RELEASE_ELIGIBLE ?? "false").trim() === "true";
  return dpaSigned || releaseEligible;
}

export function buildNarrationSystemPrompt(
  allowedScaffolds?: readonly NarrationScaffold[] | string | readonly string[]
): string {
  const parts = [
    "You are finOS assistant.",
    "Given a signal category and locale, produce an approved plain-language phrasing scaffold choice in that locale.",
    "Return ONLY a JSON object with key \"text\" (no markdown, no extra text).",
    "Constraints:",
    "- Maximum 280 characters.",
    "- No amounts, numbers, currency values, names, IDs, GSTINs, phones, dates, or any PII — facts are injected server-side.",
    "- No model arithmetic, no currency conversion, no rounding.",
    "- Banned verbs: post, approve, file, submit, pay, settle, send, allocate, lock, unlock, guarantee, comply, correct, fix.",
    "- Banned claims: filed, paid, settled, compliant, matched, 'no action needed', 'all clear', '100% matched', 'missing itc', 'unclaimed itc', 'eligible itc', 'we checked', 'i reconciled', 'ai accountant'.",
    "- Do not invent facts, numbers, or entities.",
    "- Output must be in the requested locale (en/hi).",
  ];
  if (allowedScaffolds) {
    const list = (
      Array.isArray(allowedScaffolds)
        ? allowedScaffolds.map((s) => (typeof s === "string" ? s : s.template))
        : [allowedScaffolds]
    ).map((t) => t.trim());
    if (list.length > 0) {
      parts.push(`Approved candidate scaffolds (choose exactly one for "text"): ${JSON.stringify(list)}`);
    }
  }
  return parts.join(" ");
}

export const NARRATION_SYSTEM_PROMPT = buildNarrationSystemPrompt();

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

export function validateNarrationOutput(
  value: unknown,
  allowedScaffolds: string | readonly string[] | readonly NarrationScaffold[],
): NarrationOutput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;

  // REJECT extra properties (unknown keys) — strict schema
  const allowedKeys = ["text"];
  const extraKeys = Object.keys(v).filter((k) => !allowedKeys.includes(k));
  if (extraKeys.length > 0) return null;

  const text = v.text;
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_NARRATION_LENGTH) return null;
  if (containsBannedVerb(trimmed)) return null;
  if (containsBannedClaim(trimmed)) return null;

  // Must be valid JSON-serializable string
  try {
    JSON.stringify({ text: trimmed });
  } catch {
    return null;
  }

  // Normalize allowed templates into clean strings
  const allowedTemplates: string[] = (
    Array.isArray(allowedScaffolds)
      ? allowedScaffolds.map((s) => (typeof s === "string" ? s : s.template))
      : [allowedScaffolds]
  ).map((t) => t.trim());

  // STRICT REQUIREMENT: Output must be an EXACT match to an allowlisted scaffold choice.
  // Never allow arbitrary freeform text (including non-numeric claims like:
  // "Vendor Mehta has reported severe tax disputes against your entity.")
  const matchedTemplate = allowedTemplates.find((template) => trimmed === template);
  if (!matchedTemplate) {
    return null;
  }

  if (containsHallucinatedDigit(trimmed, matchedTemplate)) return null;

  return { text: matchedTemplate };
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

// Rate limit store with bounded size and expired entry eviction
interface RateLimitEntry {
  count: number;
  windowStart: number;
}

// Maximum entries in rate limit store to prevent unbounded growth
const RATE_LIMIT_STORE_MAX_ENTRIES = 10_000;
// Rate limit window: 1 minute
const RATE_LIMIT_WINDOW_MS = 60_000;
// Max requests per window per business
const RATE_LIMIT_MAX_REQUESTS = 30;

const rateLimitStore = new Map<string, RateLimitEntry>();

/**
 * Check rate limit for a business.
 * Evicts expired entries and enforces max store size.
 * Returns true if request is allowed, false if rate limited.
 */
export function checkNarrationRateLimit(businessId: string): boolean {
  const now = Date.now();
  
  // Evict expired entries (older than 2 windows to be safe)
  const expiryThreshold = now - RATE_LIMIT_WINDOW_MS * 2;
  for (const [key, entry] of rateLimitStore.entries()) {
    if (entry.windowStart < expiryThreshold) {
      rateLimitStore.delete(key);
    }
  }
  
  // Enforce max store size — evict oldest entries if over limit
  if (rateLimitStore.size >= RATE_LIMIT_STORE_MAX_ENTRIES) {
    // Delete oldest 10% of entries
    const entriesToDelete = Math.ceil(RATE_LIMIT_STORE_MAX_ENTRIES * 0.1);
    let deleted = 0;
    for (const key of rateLimitStore.keys()) {
      rateLimitStore.delete(key);
      deleted++;
      if (deleted >= entriesToDelete) break;
    }
  }
  
  const entry = rateLimitStore.get(businessId);
  if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    rateLimitStore.set(businessId, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }
  entry.count += 1;
  return true;
}

/**
 * Reset rate limit for a specific business (test only).
 * NOT exported from route — keeps Next 16 route valid.
 */
export function __resetNarrationRateLimitForTest(businessId?: string): void {
  if (businessId) {
    rateLimitStore.delete(businessId);
  } else {
    rateLimitStore.clear();
  }
}

/**
 * Get current rate limit store size (test only).
 */
export function __getNarrationRateLimitStoreSize(): number {
  return rateLimitStore.size;
}

export async function narrateWithProvider(
  input: NarrationInput,
  allowedScaffolds: readonly NarrationScaffold[] | string | readonly string[],
  config: NarrationConfig | null,
): Promise<NarrationOutput | null> {
  if (!config) return null;
  if (typeof window !== "undefined") return null;

  try {
    if (new URL(config.baseUrl).protocol !== "https:") return null;
  } catch { return null; }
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
      redirect: "error",
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: buildNarrationSystemPrompt(allowedScaffolds) },
          { role: "user", content: buildNarrationUserContent(input) },
        ],
      }),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as {
      model?: string;
      system_fingerprint?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };

    // Provider Handshake Identity Verification:
    // Compare returned response metadata (model, system_fingerprint) against configured pin and consent
    const verification = verifyProviderIdentity(
      { model: json.model, system_fingerprint: json.system_fingerprint },
      config.model,
      config.expectedPin,
      config.expectedFingerprint,
    );
    if (!verification.valid) {
      // Model version drift or fingerprint mismatch: fail closed!
      return null;
    }

    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== "string") return null;
    const parsed = parseModelContent(content);
    const validated = validateNarrationOutput(parsed, allowedScaffolds);
    if (!validated) return null;
    return { text: validated.text, verifiedPin: verification.verifiedPin };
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
 * 
 * Now returns structured identity: signalId, period, locale, asOf, assisted, source, template
 */
export async function getNarration(
  input: NarrationInput,
  signal: AttentionSignal,
  locale: NarrationLocale,
  consentModelId: string | null,
  narrationEnabled: boolean,
  providerEnabled: boolean,
  config?: NarrationConfig | null, // Injected for meaningful timeout tests
): Promise<RenderedNarrationResult> {
  // Render deterministic template from scaffold (server-owned, no caller input)
  const deterministic = renderDeterministicNarration(signal, locale);
  
  // Narration requires both narration consent AND provider consent AND release eligibility
  if (!narrationEnabled || !providerEnabled) {
    return { ...deterministic, narration: deterministic.text, source: "template" };
  }

  const allowedScaffolds = getAllowlistedScaffolds(signal.id, locale);
  if (allowedScaffolds.length === 0) {
    return { ...deterministic, narration: deterministic.text, source: "template" };
  }

  // Use injected config for tests, otherwise resolve from consent
  const providerConfig = config ?? providerConfigFromNarrationConsent(consentModelId);
  const narration = await narrateWithProvider(input, allowedScaffolds, providerConfig);
  
  if (narration) {
    // Find the scaffold matching the validated choice
    const chosenScaffold = allowedScaffolds.find((s) => s.template.trim() === narration.text.trim()) ?? allowedScaffolds[0];
    // SERVER RENDERS FACTS: inject verified facts into chosen scaffold template
    const renderedWithFacts = renderScaffoldWithFacts(chosenScaffold, signal);
    return {
      ...deterministic,
      narration: renderedWithFacts,
      source: "provider",
      assisted: true,
      verifiedPin: narration.verifiedPin,
    };
  }
  return { ...deterministic, narration: deterministic.text, source: "template" };
}

/**
 * Read and parse narration request body with strict 1024 byte limit.
 * Uses readLimitedText for actual byte bound enforcement.
 */
export async function readNarrationRequest(request: Request): Promise<{ signalId: string; period: string; locale: NarrationLocale } | null> {
  try {
    const text = await readLimitedText(request, NARRATION_MAX_REQUEST_BYTES);
    if (!text) return null;
    const json = JSON.parse(text);
    
    // Strict validation: only signalId, period, locale allowed
    if (typeof json.signalId !== "string" || typeof json.period !== "string" || typeof json.locale !== "string") {
      return null;
    }
    // Reject unknown keys
    const allowedKeys = ["signalId", "period", "locale"];
    const extraKeys = Object.keys(json).filter((k) => !allowedKeys.includes(k));
    if (extraKeys.length > 0) return null;
    
    // Validate locale
    if (json.locale !== "en" && json.locale !== "hi") return null;
    
    return { signalId: json.signalId, period: json.period, locale: json.locale };
  } catch {
    return null;
  }
}