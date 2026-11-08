"use client";

import { FormEvent, useState } from "react";
import { Bot, Loader2, Send, ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useStore } from "@/lib/store";
import { csrfToken } from "@/lib/commandClient";
import type { CopilotAction, CopilotDecision } from "@/lib/copilot/types";

interface CopilotPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAction: (action: CopilotAction) => void;
}

const SUGGESTIONS = [
  "Show low stock items",
  "Create a new invoice",
  "Open GST reports",
  "Why is this period locked?",
];

export function CopilotPanel({ open, onOpenChange, onAction }: CopilotPanelProps) {
  const activeModule = useStore((state) => state.activeModule);
  const selectedPeriod = useStore((state) => state.selectedPeriod);
  const periodLocks = useStore((state) => state.periodLocks);
  const [input, setInput] = useState("");
  const [decision, setDecision] = useState<CopilotDecision | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submit(value = input) {
    const prompt = value.trim();
    if (!prompt || loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/v1/copilot", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken() },
        body: JSON.stringify({ input: prompt, context: { activeModule, selectedPeriod, periodLocks } }),
      });
      const body = await response.json() as { data?: CopilotDecision; error?: { message?: string } };
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? `Copilot failed (${response.status})`);
      setDecision(body.data);
      if (body.data.status === "action" && body.data.action) onAction(body.data.action);
      setInput("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Copilot is unavailable.");
    } finally {
      setLoading(false);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void submit();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-primary" /> finOS Copilot</DialogTitle>
          <DialogDescription>Ask where to go or what to open. Copilot can navigate, filter, explain, and open forms; it cannot post or delete records.</DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border bg-muted/30 p-3 text-sm">
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            <span>Permission-aware and period-lock aware. Sensitive identifiers are redacted before an optional AI provider is called.</span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {SUGGESTIONS.map((suggestion) => (
            <Button key={suggestion} type="button" variant="outline" size="sm" disabled={loading} onClick={() => void submit(suggestion)}>
              {suggestion}
            </Button>
          ))}
        </div>

        {decision && (
          <div role="status" className={`rounded-lg border p-3 text-sm ${decision.status === "blocked" ? "border-warning/40 bg-warning/5" : "bg-card"}`}>
            <div className="flex items-start gap-2">
              <Bot className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <div>
                <p>{decision.message}</p>
                <p className="mt-1 text-xs text-muted-foreground">Resolved by {decision.source === "provider" ? "AI + safety checks" : "local safety rules"}.</p>
              </div>
            </div>
          </div>
        )}
        {error && <p role="alert" className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}

        <form onSubmit={onSubmit} className="space-y-3">
          <Textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Try “open unpaid invoices” or “create a new purchase bill”"
            maxLength={500}
            disabled={loading}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submit();
              }
            }}
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">{input.length}/500 · Enter to send</span>
            <Button type="submit" disabled={loading || !input.trim()}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Ask Copilot
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
