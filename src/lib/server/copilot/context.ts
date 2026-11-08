// Server context builder — validates untrusted context + redacts PII.
//
// Only `CopilotContext` fields (module, period, permissions, locks, locale)
// are kept; business names, GSTINs, emails, phones and free-text notes are
// dropped so the provider and the logs never receive PII. Pure and sync.

import type { CopilotContext, CopilotModule, PeriodLockInfo } from "../../copilot/types";
import { isValidPeriod } from "../../copilot/types";
import { isKnownPermission } from "../../copilot/permissions";
import { redactPII } from "../../copilot/guardrails";

const MODULES = new Set<string>([
  "dashboard",
  "sales",
  "purchases",
  "inventory",
  "parties",
  "collections",
  "accounting",
  "gst",
  "reports",
  "operations",
  "partner",
  "settings",
]);

const LOCALES = new Set(["en", "hi", "ta", "mr"]);

type Raw = Record<string, unknown>;

function asString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function asArray(v: unknown): readonly unknown[] {
  return Array.isArray(v) ? v : [];
}

/** Validate + minimize + redact an untrusted context object. */
export function buildRedactedContext(raw: unknown): CopilotContext {
  const r: Raw = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Raw) : {};

  const activeModuleRaw = asString(r.activeModule ?? r.module);
  const activeModule: CopilotModule | null =
    activeModuleRaw && MODULES.has(activeModuleRaw) ? (activeModuleRaw as CopilotModule) : null;

  const periodRaw = asString(r.selectedPeriod ?? r.period) ?? "2026-01";
  const selectedPeriod = isValidPeriod(periodRaw) ? periodRaw : "2026-01";

  const permissions = asArray(r.permissions)
    .filter((p): p is string => typeof p === "string" && isKnownPermission(p))
    .slice(0, 64);

  const roleRaw = asString(r.role);
  const role = roleRaw && /^[A-Z_]{2,16}$/.test(roleRaw) ? roleRaw : undefined;

  const localeRaw = asString(r.locale);
  const locale = localeRaw && LOCALES.has(localeRaw) ? localeRaw : undefined;

  const locksRaw = (r.periodLocks ?? r.locks) as Raw | undefined;
  const periodLocks: Record<string, PeriodLockInfo> = {};
  if (locksRaw && typeof locksRaw === "object") {
    for (const [period, info] of Object.entries(locksRaw)) {
      if (!isValidPeriod(period)) continue;
      const v = info as Raw | boolean | undefined;
      if (typeof v === "boolean") {
        periodLocks[period] = { locked: v };
      } else if (v && typeof v === "object") {
        const locked = Boolean((v as Raw).locked);
        const lockedAt = asString((v as Raw).lockedAt ?? (v as Raw).locked_at);
        // lockedBy/reason are free text: redact PII before keeping.
        const lockedBy = asString((v as Raw).lockedBy ?? (v as Raw).locked_by);
        const reason = asString((v as Raw).reason);
        periodLocks[period] = {
          locked,
          lockedAt: lockedAt && /^\d{4}-\d{2}-\d{2}T/.test(lockedAt) ? lockedAt : undefined,
          lockedBy: lockedBy ? redactPII(lockedBy).redacted.slice(0, 120) : undefined,
          reason: reason ? redactPII(reason).redacted.slice(0, 200) : undefined,
        };
      }
    }
  }

  return { activeModule, selectedPeriod, permissions, role, locale, periodLocks };
}

/** Minimal payload the provider may see (no free-text fields at all). */
export function buildProviderContext(ctx: CopilotContext): {
  activeModule: CopilotModule | null;
  selectedPeriod: string;
  locale: string;
  locked: boolean;
  permissionCount: number;
} {
  return {
    activeModule: ctx.activeModule,
    selectedPeriod: ctx.selectedPeriod,
    locale: ctx.locale ?? "en",
    locked: Boolean(ctx.periodLocks[ctx.selectedPeriod]?.locked),
    permissionCount: ctx.permissions.length,
  };
}
