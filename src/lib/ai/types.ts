import type { ModuleKey } from "@/lib/types";

export type AssistantReportKind = "profit-loss" | "receivables" | "ledger" | "tax" | "exceptions" | "period";

export interface AssistantExplanation {
  title: string;
  summary: string;
  facts: string[];
  period: string;
  fetchedAt: string;
  source: { label: string; path: string; module: ModuleKey };
}

// Source switches only; no environment, financial settings, or persistence changes.
export const ASSISTANT_FEATURES = { workspace: true, explanations: true } as const;
