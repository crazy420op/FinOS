"use client";

import { useEffect } from "react";
import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAssistant } from "@/hooks/useAssistant";
import { CopilotPanel } from "@/components/CopilotPanel";
import { AssistantContent } from "./AssistantContent";
import type { CopilotAction } from "@/lib/copilot/types";
import type { AssistantReportKind } from "@/lib/ai/types";

export function AssistantHub({ open, workspace, onClose, onDisable, onAction, request }: {
  open: boolean; workspace: boolean; onClose: () => void; onAction: (action: CopilotAction) => void;
  onDisable: () => void;
  request: { kind: AssistantReportKind; id: number } | null;
}) {
  const assistant = useAssistant();
  useEffect(() => {
    if (request) void assistant.explain(request.kind);
  }, [request]);
  useEffect(() => { if (!open && !workspace) assistant.cancel(); }, [open, workspace]);
  function close() { assistant.cancel(); onClose(); }
  function select(action: CopilotAction) { onAction(action); close(); }
  if (workspace) return <section aria-label="AI workspace" className="mx-auto w-full max-w-4xl space-y-5 rounded-lg border bg-card p-4 sm:p-6">
    <header className="flex items-start justify-between gap-3"><div><h1 className="flex items-center gap-2 text-xl font-semibold"><Sparkles className="h-5 w-5 text-primary" />AI workspace</h1><p className="mt-1 text-sm text-muted-foreground">Your books, explained. Your next step, ready to review.</p></div><Button variant="ghost" size="icon" onClick={close} aria-label="Close AI workspace"><X className="h-4 w-4" /></Button></header>
    <AssistantContent assistant={assistant} onAction={select} />
    <Button variant="ghost" size="sm" onClick={() => { assistant.cancel(); onDisable(); }}>Pause assistant for this session</Button>
  </section>;
  return <CopilotPanel open={open} onOpenChange={value => { if (!value) close(); }} onAction={select} assistant={assistant} />;
}
