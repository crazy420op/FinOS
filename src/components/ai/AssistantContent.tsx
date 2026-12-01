"use client";

import { ArrowUpRight, BookOpen, Loader2, ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { suggestionsForModule } from "@/lib/ai/actions";
import { canReadAssistantReport } from "@/lib/ai/reports";
import { ASSISTANT_FEATURES, type AssistantReportKind } from "@/lib/ai/types";
import { periodLabel } from "@/lib/client/reports";
import type { AssistantController } from "@/hooks/useAssistant";
import type { CopilotAction } from "@/lib/copilot/types";

const REPORTS: { kind: AssistantReportKind; label: string }[] = [
  { kind: "profit-loss", label: "Monthly briefing" }, { kind: "receivables", label: "Receivables" },
  { kind: "ledger", label: "Ledger summary" }, { kind: "tax", label: "Tax summary" },
  { kind: "exceptions", label: "Reconciliation review" }, { kind: "period", label: "Period status" },
];

export function AssistantContent({ assistant: a, onAction }: { assistant: AssistantController; onAction: (action: CopilotAction) => void }) {
  const action = a.decision.status === "action" ? a.decision.action : undefined;
  const actionLabel = action?.kind === "filter" ? "Apply filter" : action?.kind === "open-dialog" ? "Open form"
    : action?.kind === "export" ? "Review export" : action?.kind === "explain" ? "Explain" : "Open module";
  const reportAllowed = action?.kind !== "explain" || ASSISTANT_FEATURES.explanations;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span className="rounded-full border border-primary/25 bg-primary/5 px-2 py-1 font-medium text-primary">Local assistance</span>
      <span>{periodLabel(a.selectedPeriod)}</span><span aria-hidden="true">/</span><span className="capitalize">{a.activeModule}</span>
    </div>
    <p className="text-sm text-muted-foreground">Find the right records, understand your reports, and prepare your next step. Questions stay in this session; no external AI service is called.</p>

    {a.sessionLoading && <p role="status" className="text-sm text-muted-foreground">Checking assistant access…</p>}
    {a.sessionError && <div role="alert" className="space-y-2 rounded-md border p-3 text-sm"><p>{a.sessionError}</p><Button variant="outline" size="sm" onClick={a.retrySession}>Retry assistant access</Button></div>}

    <form className="space-y-3" onSubmit={event => { event.preventDefault(); void a.confirm(onAction); }}>
      <label htmlFor="assistant-question" className="block text-sm font-medium">Ask your assistant</label>
      <Textarea id="assistant-question" value={a.input} onChange={event => a.updateInput(event.target.value)} maxLength={500}
        placeholder="Try ‘show overdue invoices’ or ‘explain tax’" disabled={!a.ready}
        className="min-h-24 resize-y" onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            void a.confirm(onAction);
          }
        }} />
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>{a.input.length}/500 · Enter to continue</span><span>Read-only insights</span></div>
      {a.input.trim() && <div className="space-y-3 rounded-lg border bg-muted/20 p-3" role="status">
        <p className="text-sm">{a.decision.message}</p>
        {action?.kind === "open-dialog" && <p className="text-xs text-muted-foreground">Opens the existing form. Review and submit it yourself through the normal workflow.</p>}
        {action?.kind === "export" && <p className="text-xs text-muted-foreground">Continue to the existing export or download. Nothing is filed or sent to a customer.</p>}
        {action && reportAllowed && <Button type="submit" size="sm" disabled={!a.ready || a.loading}>{a.loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUpRight className="h-4 w-4" />}{actionLabel}</Button>}
      </div>}
    </form>

    <div>
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">In this workspace</p>
      <div className="flex flex-wrap gap-2">{suggestionsForModule(a.activeModule).map(prompt => <Button type="button" key={prompt} variant="outline" size="sm" className="h-auto whitespace-normal py-2 text-left" disabled={!a.ready} onClick={() => a.updateInput(prompt)}>{prompt}</Button>)}</div>
    </div>

    {ASSISTANT_FEATURES.explanations && <div className="space-y-2 border-t pt-4">
      <p className="flex items-center gap-2 text-sm font-medium"><BookOpen className="h-4 w-4 text-primary" />Understand your numbers</p>
      <div className="flex flex-wrap gap-2">{REPORTS.filter(report => canReadAssistantReport(report.kind, a.permissions)).map(report => <Button key={report.kind} variant="secondary" size="sm" className="h-auto whitespace-normal py-2" disabled={!a.ready || a.loading} onClick={() => void a.explain(report.kind)}>{report.label}</Button>)}</div>
      {a.ready && !REPORTS.some(report => canReadAssistantReport(report.kind, a.permissions)) && <p className="text-xs text-muted-foreground">Your current role has no access to these report summaries. Navigation remains available.</p>}
    </div>}

    {a.loading && <div role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Preparing your explanation…<Button variant="ghost" size="sm" onClick={a.cancel}>Cancel</Button></div>}
    {a.error && <p role="alert" className="rounded-lg border border-destructive/30 p-3 text-sm">{a.error}</p>}
    {a.result && <section aria-label="Report explanation" className="space-y-3 rounded-lg border border-primary/25 bg-card p-4">
      <h3 className="flex items-center gap-2 font-semibold"><Sparkles className="h-4 w-4 shrink-0 text-primary" />{a.result.title}</h3>
      <p className="break-words text-sm">{a.result.summary}</p>
      <ul className="list-disc space-y-1 pl-4 text-sm">{a.result.facts.map((fact, index) => <li key={index} className="break-words">{fact}</li>)}</ul>
      <div className="space-y-1 border-t pt-3 text-xs text-muted-foreground">
        <p>Computed from existing reports · {periodLabel(a.result.period)}</p>
        <p>Amounts are in INR (rupees). Preparation summaries do not confirm filing or settlement.</p>
        <p>Retrieved {new Date(a.result.fetchedAt).toLocaleTimeString("en-IN")}. Refresh after financial changes.</p>
        <a href={a.result.source.path} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-4">View source: {a.result.source.label}<ArrowUpRight className="h-3 w-3" /></a>
      </div>
    </section>}

    <p className="flex items-start gap-2 border-t pt-3 text-xs text-muted-foreground"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />The assistant cannot post entries, move money, send reminders, or change records. Existing forms enforce permissions and period locks.</p>
  </div>;
}
