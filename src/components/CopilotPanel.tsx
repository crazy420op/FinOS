"use client";

import { useEffect, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { AssistantContent } from "@/components/ai/AssistantContent";
import type { AssistantController } from "@/hooks/useAssistant";
import type { CopilotAction } from "@/lib/copilot/types";

export function CopilotPanel({ open, onOpenChange, onAction, assistant }: {
  open: boolean; onOpenChange: (open: boolean) => void;
  onAction: (action: CopilotAction) => void; assistant: AssistantController;
}) {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1280px)");
    const update = () => setDesktop(query.matches);
    update(); query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!open || !desktop) return;
    const frame = requestAnimationFrame(() => document.getElementById("assistant-question")?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, desktop]);
  function dismissDesktop() {
    onOpenChange(false);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('button[data-assistant-launcher]')?.focus());
  }
  if (desktop) return open ? <aside aria-label="AI assistant panel" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); dismissDesktop(); } }} className="sticky top-36 max-h-[calc(100vh-10rem)] self-start overflow-y-auto rounded-lg border bg-card p-4">
    <header className="mb-4 flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-semibold"><Sparkles className="h-4 w-4 text-primary" />AI assistant</h2><Button variant="ghost" size="icon" onClick={dismissDesktop} aria-label="Close AI assistant"><X className="h-4 w-4" /></Button></header>
    <AssistantContent assistant={assistant} onAction={onAction} />
  </aside> : null;
  return <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent className="w-full gap-0 overflow-y-auto p-4 sm:max-w-md" onCloseAutoFocus={event => {
      event.preventDefault();
      document.querySelector<HTMLButtonElement>('button[data-assistant-launcher]')?.focus({ preventScroll: true });
    }}>
      <SheetTitle className="mb-2 flex items-center gap-2 pr-8"><Sparkles className="h-4 w-4 text-primary" />AI assistant</SheetTitle>
      <SheetDescription className="mb-4">Contextual help for your current workspace.</SheetDescription>
      <AssistantContent assistant={assistant} onAction={onAction} />
    </SheetContent>
  </Sheet>;
}
