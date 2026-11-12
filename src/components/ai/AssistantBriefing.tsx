"use client";

import { ArrowUpRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { periodLabel } from "@/lib/client/reports";
import type { ModuleKey } from "@/lib/types";

export function AssistantBriefing({ period, module, onOpen, onBriefing }: { period: string; module: ModuleKey; onOpen: () => void; onBriefing: () => void }) {
  return <section aria-label="Assistant help" className="mb-4 flex flex-col justify-between gap-3 rounded-lg border border-primary/20 bg-card px-4 py-3 sm:flex-row sm:items-center">
    <div className="flex items-start gap-3"><Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><div>
      <h2 className="text-sm font-semibold">{module === "dashboard" ? "Your monthly briefing" : `Help with ${module}`}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{module === "dashboard" ? `Review ${periodLabel(period)} with source-linked explanations.` : "Find records, explain reports, or prepare your next step."}</p>
    </div></div>
    <Button variant="outline" size="sm" className="shrink-0 self-start" onClick={module === "dashboard" ? onBriefing : onOpen}>{module === "dashboard" ? "Prepare briefing" : "Ask assistant"}<ArrowUpRight className="h-3.5 w-3.5" /></Button>
  </section>;
}
