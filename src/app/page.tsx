"use client";

import { useState, useCallback, useEffect } from "react";
import dynamic from "next/dynamic";
import { useStore } from "@/lib/store";
import { refreshWorkspace } from "@/lib/commandClient";
import { capture } from "@/lib/client/capture";
import { Sidebar } from "@/components/Sidebar";
import { Topbar } from "@/components/Topbar";
import { Dashboard } from "@/components/modules/Dashboard";
import { Sales } from "@/components/modules/Sales";
import { Purchases } from "@/components/modules/Purchases";
import { Inventory } from "@/components/modules/Inventory";
import { Parties } from "@/components/modules/Parties";
import { Collections } from "@/components/modules/Collections";
import { Accounting } from "@/components/modules/Accounting";
import { Operations } from "@/components/modules/Operations";
import { CommandPalette, useKeyboardChords } from "@/components/CommandPalette";
import { ShortcutsDialog } from "@/components/ShortcutsDialog";
import { useToast } from "@/hooks/use-toast";
import { usePersistence } from "@/hooks/usePersistence";
import { Button } from "@/components/ui/button";
import { AssistantHub } from "@/components/ai/AssistantHub";
import { AssistantBoundary } from "@/components/ai/AssistantBoundary";
import { AssistantBriefing } from "@/components/ai/AssistantBriefing";
import { ASSISTANT_FEATURES, type AssistantReportKind } from "@/lib/ai/types";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import type { CopilotAction } from "@/lib/copilot/types";

function ModuleLoading() {
  return (
    <div role="status" className="space-y-4 rounded-lg border border-border bg-card p-5">
      <div className="h-5 w-40 animate-pulse rounded bg-muted" />
      <div className="h-48 animate-pulse rounded bg-muted" />
      <span className="sr-only">Loading module</span>
    </div>
  );
}

const GST = dynamic(() => import("@/components/modules/GST").then((module) => module.GST), { loading: ModuleLoading });
const Reports = dynamic(() => import("@/components/modules/Reports").then((module) => module.Reports), { loading: ModuleLoading });
const Settings = dynamic(() => import("@/components/modules/Settings").then((module) => module.Settings), { loading: ModuleLoading });

export default function Home() {
  const activeModule = useStore((s) => s.activeModule);
  const workspaceRefreshError = useStore((s) => s.workspaceRefreshError);
  const setModule = useStore((s) => s.setModule);
  const bumpTrigger = useStore((s) => s.bumpTrigger);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [assistantWorkspace, setAssistantWorkspace] = useState(false);
  const [assistantEnabled, setAssistantEnabled] = useState<boolean>(ASSISTANT_FEATURES.workspace);
  const [assistantRequest, setAssistantRequest] = useState<{ kind: AssistantReportKind; id: number } | null>(null);
  const closeAssistant = () => { setCopilotOpen(false); setAssistantWorkspace(false); setAssistantRequest(null); };
  const disableAssistant = () => { closeAssistant(); setAssistantEnabled(false); };
  useEffect(() => { setAssistantWorkspace(false); setAssistantRequest(null); }, [activeModule]);

  const { toast } = useToast();

  const workspace = usePersistence();

  const goto = useCallback((m: typeof activeModule) => setModule(m), [setModule]);

  useKeyboardChords({
    onOpenPalette: () => setPaletteOpen(true),
    onOpenShortcuts: () => setShortcutsOpen(true),
    goto,
    newInvoice: () => bumpTrigger("newInvoice"),
    newBill: () => bumpTrigger("newBill"),
    newReceipt: () => bumpTrigger("newReceipt"),
  });

  // Export handlers
  const business = useStore((s) => s.business);
  const selectedPeriod = useStore((s) => s.selectedPeriod);

  const downloadFile = useCallback(
    (filename: string, content: string, mime: string) => {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast({ title: "Download started", description: filename });
    },
    [toast],
  );

  const downloadEndpoint = useCallback(async (path: string, filename: string, xml = false) => {
    try {
      const response = await fetch(path, { cache: "no-store" });
      if (!response.ok) throw new Error(`Export failed (${response.status})`);
      const content = xml ? await response.text() : JSON.stringify((await response.json()).data, null, 2);
      downloadFile(filename, content, xml ? "application/xml" : "application/json");
    } catch (error) { toast({ title: error instanceof Error ? error.message : "Export failed", variant: "destructive" }); }
  }, [downloadFile, toast]);
  const handleExportTally = useCallback(() => { void downloadEndpoint("/api/v1/tally?which=all", "finos_tally_all.xml", true); }, [downloadEndpoint]);
  const handleExportGstr1 = useCallback(() => { void downloadEndpoint(`/api/v1/gstr1?period=${encodeURIComponent(selectedPeriod)}`, `gstr1_${business.gstin}_${selectedPeriod}.json`); }, [business.gstin, selectedPeriod, downloadEndpoint]);
  const handleExportGstr3b = useCallback(() => { void downloadEndpoint(`/api/v1/gstr3b?period=${encodeURIComponent(selectedPeriod)}`, `gstr3b_${business.gstin}_${selectedPeriod}.json`); }, [business.gstin, selectedPeriod, downloadEndpoint]);

  const runCopilotAction = useCallback((action: CopilotAction) => {
    if (action.filter) useStore.getState().setCopilotFilter(action.filter);
    if (action.targetModule) setModule(action.targetModule);
    if (action.trigger) bumpTrigger(action.trigger);
    switch (action.id) {
      case "exp.tally": handleExportTally(); break;
      case "exp.gstr1": handleExportGstr1(); break;
      case "exp.gstr3b": handleExportGstr3b(); break;
      case "help.shortcuts": setShortcutsOpen(true); break;
      case "help.api": window.open("/api/docs", "_blank", "noopener,noreferrer"); break;
      case "help.lang": toast({ title: "Language", description: "Use the globe menu in the top bar to change language." }); break;
      default: break;
    }
  }, [bumpTrigger, handleExportGstr1, handleExportGstr3b, handleExportTally, setModule, toast]);

  return (
    <div className="flex min-h-screen bg-background">
      <a href="#main-content" className="sr-only z-[60] rounded-md bg-card p-3 text-foreground shadow-md focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to main content</a>
      {/* Desktop sidebar */}
      <div className="hidden lg:block">
        <div className="sticky top-0 h-screen">
          <Sidebar onClose={() => setAssistantWorkspace(false)} onOpenAssistant={assistantEnabled ? () => { setAssistantWorkspace(true); setCopilotOpen(false); } : undefined} assistantActive={assistantWorkspace} />
        </div>
      </div>

      {/* Mobile sidebar drawer */}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent side="left" onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.querySelector<HTMLButtonElement>('button[aria-label="Toggle menu"]')?.focus({ preventScroll: true });
        }} className="w-64 max-w-[calc(100vw-3rem)] gap-0 p-0 [&>aside]:w-full">
          <SheetTitle className="sr-only">Workspace navigation</SheetTitle>
          <SheetDescription className="sr-only">Choose a module to continue working.</SheetDescription>
          <Sidebar onClose={() => { setMobileNavOpen(false); setAssistantWorkspace(false); }} onOpenAssistant={assistantEnabled ? () => { setAssistantWorkspace(true); setCopilotOpen(false); } : undefined} assistantActive={assistantWorkspace} />
        </SheetContent>
      </Sheet>

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenuClick={() => setMobileNavOpen(true)} onOpenPalette={() => setPaletteOpen(true)} onOpenCopilot={assistantEnabled ? () => { setAssistantWorkspace(false); setCopilotOpen(true); } : undefined} />
        <main id="main-content" tabIndex={-1} className="flex-1 p-4 lg:p-6">
          <div className={`mx-auto max-w-7xl ${copilotOpen && !assistantWorkspace && assistantEnabled ? "xl:grid xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start xl:gap-4" : ""}`}>
            <div hidden={assistantWorkspace} className="min-w-0">
            {workspace.status === "loading" && <div role="status" className="rounded-md border bg-card p-6 text-sm">Loading workspace…</div>}
            {workspace.status === "error" && <div role="alert" className="space-y-3 rounded-md border border-destructive/30 bg-card p-6"><p className="font-medium">Unable to load the workspace</p><p className="text-sm text-muted-foreground">{workspace.error}</p><Button onClick={workspace.retry}>Try again</Button></div>}
            {workspace.status === "ready" && workspaceRefreshError && <div role="alert" className="mb-4 space-y-2 rounded-md border border-warning/30 p-3 text-sm"><p>{workspaceRefreshError} Any confirmed save was completed.</p><Button variant="outline" size="sm" onClick={() => void refreshWorkspace()}>Refresh workspace</Button></div>}
            {workspace.status === "ready" && workspace.saveError && <div role="alert" className="mb-4 space-y-2 rounded-md border border-destructive/30 p-3 text-sm"><p>{workspace.saveError}</p><Button variant="outline" size="sm" onClick={workspace.retrySave}>Retry settings save</Button></div>}
            {workspace.status === "ready" && <>
            {assistantEnabled && <AssistantBoundary onDisable={disableAssistant}><AssistantBriefing module={activeModule} period={selectedPeriod}
              onOpen={() => setCopilotOpen(true)} onBriefing={() => { setAssistantWorkspace(true); setCopilotOpen(false); setAssistantRequest({ kind: "profit-loss", id: Date.now() }); }} /></AssistantBoundary>}
            {activeModule === "dashboard" && <Dashboard />}
            {activeModule === "sales" && <Sales />}
            {activeModule === "purchases" && <Purchases />}
            {activeModule === "inventory" && <Inventory />}
            {activeModule === "parties" && <Parties />}
            {activeModule === "collections" && <Collections />}
            {activeModule === "accounting" && <Accounting />}
            {activeModule === "gst" && <GST />}
            {activeModule === "reports" && <Reports />}
            {activeModule === "operations" && <Operations />}
            {activeModule === "settings" && <Settings />}
            </>}
            </div>
            {workspace.status === "ready" && assistantEnabled && <AssistantBoundary onDisable={disableAssistant}>
              <AssistantHub open={copilotOpen} workspace={assistantWorkspace} onClose={closeAssistant} onDisable={disableAssistant} onAction={runCopilotAction} request={assistantRequest} />
            </AssistantBoundary>}
          </div>
        </main>
        <footer className="mt-auto border-t border-border bg-card px-4 py-3 lg:px-6">
          <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 text-xs text-muted-foreground sm:flex-row">
            <div className="flex items-center gap-2">
              <span className="font-medium text-foreground">finOS</span>
              <span>·</span>
              <span>Books, payments &amp; stock in one ledger</span>
            </div>
            <div className="flex items-center gap-3">
              <span>Region: India ({business.city || business.state || "—"})</span>
              <span>·</span>
              <span>Period: {selectedPeriod}</span>
              <span>·</span>
              <span className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-success" />
                {workspace.status === "ready" ? "Workspace loaded" : "Workspace unavailable"}
              </span>
            </div>
          </div>
        </footer>
      </div>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenSettings={() => setModule("settings")}
        onOpenApi={() => window.open("/api/docs", "_blank")}
        onNewInvoice={() => capture("newInvoice")}
        onNewBill={() => capture("newBill")}
        onNewReceipt={() => capture("newReceipt")}
        onNewParty={() => {
          setModule("parties");
          bumpTrigger("newParty");
        }}
        onNewItem={() => {
          setModule("inventory");
          bumpTrigger("newItem");
        }}
        onNewJournal={() => {
          setModule("accounting");
          bumpTrigger("newJournal");
        }}
        onExportTally={handleExportTally}
        onExportGstr1={handleExportGstr1}
        onExportGstr3b={handleExportGstr3b}
      />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  );
}
