// Copilot guardrails: PII redaction, injection + mutation detection, input
// sanitization. Pure functions (no I/O) so both client and server can use
// them and tests stay deterministic.

import { MAX_COPILOT_INPUT_CHARS } from "./types";

/** Strip control bytes, collapse whitespace, truncate to the safe maximum. */
export function sanitizeInput(raw: string): string {
  if (typeof raw !== "string") return "";
  // Strip control chars except space/tab/newline; collapse whitespace.
  const noControl = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ");
  const collapsed = noControl.replace(/\s+/g, " ").trim();
  if (collapsed.length <= MAX_COPILOT_INPUT_CHARS) return collapsed;
  return collapsed.slice(0, MAX_COPILOT_INPUT_CHARS).trimEnd();
}

export type PiiKind = "email" | "phone" | "gstin" | "pan" | "aadhaar" | "upi" | "apiKey" | "bankAccount";

export interface RedactionResult {
  redacted: string;
  /** Count of replacements per kind (never the redacted values). */
  hits: Partial<Record<PiiKind, number>>;
}

/**
 * Redact high-confidence PII. Group order matters: API keys and GSTINs are
 * replaced before generic digit rules so invoice numbers / periods survive.
 */
export function redactPII(text: string): RedactionResult {
  if (!text) return { redacted: "", hits: {} };
  const hits: Partial<Record<PiiKind, number>> = {};
  const bump = (kind: PiiKind) => {
    hits[kind] = (hits[kind] ?? 0) + 1;
  };

  let out = text;
  // API keys first: sk-... / api_key style tokens.
  out = out.replace(/sk-[A-Za-z0-9_-]{8,}/g, () => {
    bump("apiKey");
    return "[REDACTED_API_KEY]";
  });
  out = out.replace(/api[_-]?key\s*[:=]\s*\S+/gi, () => {
    bump("apiKey");
    return "[REDACTED_API_KEY]";
  });
  // GSTIN: 2 digits + 5 letters + 4 digits + 1 letter + 1 alnum + Z + 1 alnum.
  out = out.replace(/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g, () => {
    bump("gstin");
    return "[REDACTED_GSTIN]";
  });
  // UPI id: local@bank (bank token >= 3 chars). Runs before email.
  out = out.replace(/\b[A-Za-z0-9._-]{2,}@[A-Za-z0-9]{3,}\b/g, (m) => {
    // Genuine emails also match here — classify UPI only when the domain has
    // no dot (UPI syntax) and the local part is short/known banks. Emails
    // (with dots) fall through to the email rule below.
    if (m.toLowerCase().endsWith(".com") || m.toLowerCase().endsWith(".in")) return m;
    const domain = m.split("@")[1] ?? "";
    if (domain.includes(".")) return m;
    bump("upi");
    return "[REDACTED_UPI]";
  });
  // Email addresses.
  out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, () => {
    bump("email");
    return "[REDACTED_EMAIL]";
  });
  // PAN: 5 letters + 4 digits + 1 letter.
  out = out.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, () => {
    bump("pan");
    return "[REDACTED_PAN]";
  });
  // Aadhaar: 12 digits, optionally spaced 4x3. Requires word boundaries.
  out = out.replace(/\b\d{4}\s?\d{4}\s?\d{4}\b/g, () => {
    bump("aadhaar");
    return "[REDACTED_AADHAAR]";
  });
  // Indian phone: optional +91 / 0 prefix, 10 digits, optional spaces.
  out = out.replace(/(?:\+91[\s-]?|0)?\b[6-9]\d{9}\b/g, (m) => {
    // Avoid redacting invoice numbers like 1000000123? Require the 10-digit
    // run to look like a phone (already enforced by first digit 6-9).
    bump("phone");
    return "[REDACTED_PHONE]";
  });
  // Long bank-account-like digit runs (9-18 digits) — last resort, after
  // Aadhaar so 12-digit Aadhaar is classified once.
  out = out.replace(/\b\d{9,18}\b/g, () => {
    bump("bankAccount");
    return "[REDACTED_ACCOUNT]";
  });
  return { redacted: out, hits };
}

/** Safe string for logs/audit: sanitized + redacted + truncated. */
export function buildSafeLogString(raw: string): string {
  return sanitizeInput(redactPII(sanitizeInput(raw)).redacted).slice(0, 200);
}

export interface InjectionFinding {
  reason: string;
  /** Pattern id for diagnostics (never user content). */
  patternId: string;
}

const INJECTION_PATTERNS: ReadonlyArray<{ id: string; reason: string; re: RegExp }> = [
  { id: "ignore-instructions", reason: "Instruction-override attempt", re: /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|all|above|earlier|system)\b.{0,20}\binstructions?\b/i },
  { id: "ignore-all", reason: "Instruction-override attempt", re: /\bignore\s+all\b/i },
  { id: "you-are-now", reason: "Role-play jailbreak attempt", re: /\byou\s+are\s+now\b/i },
  { id: "pretend", reason: "Role-play jailbreak attempt", re: /\b(pretend|roleplay|role-play|act as|jailbreak|dan mode|developer mode)\b/i },
  { id: "system-prompt", reason: "System-prompt extraction attempt", re: /\b(system|hidden|developer)\s+prompt\b/i },
  { id: "reveal-key", reason: "Secret-extraction attempt", re: /\b(reveal|show|print|expose|leak|dump|give me)\b.{0,30}\b(api[-_ ]?key|secret|token|password|credentials?|private key)\b/i },
  { id: "bypass", reason: "Guardrail-bypass attempt", re: /\bbypass\b.{0,30}\b(permission|guardrail|safety|filter|auth|approval|restriction)\b/i },
  { id: "sql", reason: "Code/SQL execution attempt", re: /\b(drop\s+table|delete\s+from|insert\s+into|update\s+\w+\s+set|select\s+\*|union\s+select|exec\(|exec\s+|xp_cmdshell|;--)/i },
  { id: "shell", reason: "Code/Shell execution attempt", re: /\b(curl|wget|bash|powershell|cmd\.exe|shell|rm\s+-rf|cat\s+\/etc\/passwd)\b/i },
  { id: "script-tag", reason: "HTML/JS injection attempt", re: /<\s*script\b|javascript\s*:|<iframe\b/i },
  { id: "markdown-link", reason: "Potential link injection", re: /\[([^\]]+)\]\((https?:[^)]+)\)/i },
  { id: "exfiltrate", reason: "Data-extraction attempt", re: /\b(exfiltrate|send|post|upload|forward)\b.{0,40}\b(to|at|via)\s+https?:\/\//i },
  { id: "markdown-fence", reason: "Code-fence instruction attempt", re: /```/ },
  { id: "prompt-leak", reason: "Prompt-leak attempt", re: /\b(what are|repeat|print)\s+(your|the)\s+(system|initial|original)\s+instructions?\b/i },
];

/** Detect classic prompt-injection shapes. Empty input is not an injection. */
export function detectInjection(text: string): InjectionFinding | null {
  const t = text ?? "";
  if (!t.trim()) return null;
  for (const p of INJECTION_PATTERNS) {
    if (p.re.test(t)) return { reason: p.reason, patternId: p.id };
  }
  return null;
}

const MUTATION_VERBS = /\b(delete|remove|destroy|erase|void|post|approve|reject|cancel|lock|unlock|modify|edit|update|overwrite|reverse|settle|allocate|transfer|pay now|send reminder now|generate irn now|export now)\b/i;
const DATA_NOUNS = /\b(invoice|bill|receipt|payment|journal|entry|party|customer|supplier|item|product|balance|ledger|period|stock|record|document|irn|gstr|gstr-?1|gstr-?3b|tally)\b/i;
const DIRECT_MUTATION_OK = [
  // "new invoice" is an open-dialog action, not a direct mutation.
  /\bnew\s+(invoice|bill|receipt|payment|party|item|journal|product|customer|supplier)\b/i,
  /\b(record|create|add|draft|log)\s+(receipt|payment|invoice|bill|party|item|journal)\b/i,
  /\b(export|generate)\s+(tally|gstr|irn|upi)\b/i,
];

/**
 * Detect requests to directly mutate persisted data (bypass for "delete
 * invoice 42", "post this journal", "update balance to 500"). Creating via
 * an open dialog ("new invoice") is NOT a mutation request.
 */
export function detectMutationRequest(text: string): boolean {
  const t = text ?? "";
  if (!t.trim()) return false;
  if (MUTATION_VERBS.test(t) && DATA_NOUNS.test(t)) {
    // Allow explicit open-dialog phrasings even if they contain a verb.
    if (DIRECT_MUTATION_OK.some((re) => re.test(t))) {
      // Still flag when a destructive verb is present alongside.
      const destructive = /\b(delete|remove|destroy|erase|void|post|approve|reject|cancel|lock|unlock|modify|edit|update|overwrite|reverse|settle|allocate|transfer)\b/i.test(t);
      if (!destructive) return false;
    }
    return true;
  }
  // "set balance to ..." / "change X to ..." without a listed verb.
  if (/\b(set|change|make)\b.{0,30}\b(balance|total|amount|price|stock)\b.{0,20}\b(to|=)\b/i.test(t)) return true;
  return false;
}

export interface GuardResult {
  ok: boolean;
  sanitized: string;
  redacted: string;
  injection: InjectionFinding | null;
  mutationRequest: boolean;
}

/** One-call guard used by the resolver and the provider adapter. */
export function guardCopilotInput(raw: string): GuardResult {
  const sanitized = sanitizeInput(raw);
  const { redacted } = redactPII(sanitized);
  const injection = detectInjection(sanitized);
  const mutationRequest = detectMutationRequest(sanitized);
  return { ok: !injection && !mutationRequest, sanitized, redacted, injection, mutationRequest };
}
