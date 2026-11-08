"use client";

import { useState, useCallback } from "react";
import { useStore } from "@/lib/store";
import { Sidebar } from "@/components/Sidebar";
import { Topbar } from "@/components/Topbar";
import { Dashboard } from "@/components/modules/Dashboard";
import { Sales } from "@/components/modules/Sales";
import { Purchases } from "@/components/modules/Purchases";
import { Inventory } from "@/components/modules/Inventory";
import { Parties } from "@/components/modules/Parties";
import { Collections } from "@/components/modules/Collections";
import { Accounting } from "@/components/modules/Accounting";
import { GST } from "@/components/modules/GST";
import { Reports } from "@/components/modules/Reports";
import { Operations } from "@/components/modules/Operations";
import { Settings } from "@/components/modules/Settings";
import { CommandPalette, useKeyboardChords } from "@/components/CommandPalette";
import { ShortcutsDialog } from "@/components/ShortcutsDialog";
import { useToast } from "@/hooks/use-toast";
import { usePersistence } from "@/hooks/usePersistence";
import { Button } from "@/components/ui/button";
import { CopilotPanel } from "@/components/CopilotPanel";
import type { CopilotAction } from "@/lib/copilot/types";

export default function Home() {
  const activeModule = useStore((s) => s.activeModule);
  const setModule = useStore((s) => s.setModule);
  const bumpTrigger = useStore((s) => s.bumpTrigger);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);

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
      {/* Desktop sidebar */}
      <div className="hidden lg:block">
        <div className="sticky top-0 h-screen">
          <Sidebar />
        </div>
      </div>

      {/* Mobile sidebar drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-background/80 backdrop-blur-sm"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="absolute left-0 top-0 h-full">
            <Sidebar onClose={() => setMobileNavOpen(false)} />
          </div>
        </div>
      )}

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenuClick={() => setMobileNavOpen(true)} onOpenPalette={() => setPaletteOpen(true)} onOpenCopilot={() => setCopilotOpen(true)} />
        <main className="flex-1 p-4 lg:p-6">
          <div className="mx-auto max-w-7xl">
            {workspace.status === "loading" && <div role="status" className="rounded-md border bg-card p-6 text-sm">Loading workspace…</div>}
            {workspace.status === "error" && <div role="alert" className="space-y-3 rounded-md border border-destructive/30 bg-card p-6"><p className="font-medium">Unable to load the workspace</p><p className="text-sm text-muted-foreground">{workspace.error}</p><Button onClick={workspace.retry}>Try again</Button></div>}
            {workspace.status === "ready" && workspace.saveError && <p role="alert" className="mb-4 rounded-md border border-destructive/30 p-3 text-sm">{workspace.saveError}. Please try saving settings again.</p>}
            {workspace.status === "ready" && <>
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
        onNewInvoice={() => {
          setModule("sales");
          bumpTrigger("newInvoice");
        }}
        onNewBill={() => {
          setModule("purchases");
          bumpTrigger("newBill");
        }}
        onNewReceipt={() => {
          setModule("collections");
          bumpTrigger("newReceipt");
        }}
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
      <CopilotPanel open={copilotOpen} onOpenChange={setCopilotOpen} onAction={runCopilotAction} />
    </div>
  );
}
