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
import { PartnerPortal } from "@/components/modules/PartnerPortal";
import { CommandPalette, useKeyboardChords } from "@/components/CommandPalette";
import { ShortcutsDialog } from "@/components/ShortcutsDialog";
import { useToast } from "@/hooks/use-toast";
import { usePersistence } from "@/hooks/usePersistence";
import { buildGstr1JSON, buildGstr3BJSON } from "@/lib/gstr";
import { buildTallyMastersXML, buildTallyVouchersXML } from "@/lib/tally";

export default function Home() {
  const activeModule = useStore((s) => s.activeModule);
  const setModule = useStore((s) => s.setModule);
  const bumpTrigger = useStore((s) => s.bumpTrigger);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const { toast } = useToast();

  // Persistence: hydrate from server on mount + debounced push-sync on change.
  usePersistence();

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
  const invoices = useStore((s) => s.invoices);
  const bills = useStore((s) => s.bills);
  const receipts = useStore((s) => s.receipts);
  const payments = useStore((s) => s.payments);
  const journals = useStore((s) => s.journals);
  const parties = useStore((s) => s.parties);
  const accounts = useStore((s) => s.accounts);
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

  const handleExportTally = useCallback(() => {
    const xml =
      buildTallyMastersXML(parties, accounts, business) +
      "\n" +
      buildTallyVouchersXML({
        invoices,
        bills,
        receipts,
        payments,
        journals,
        parties,
        accounts,
      });
    downloadFile(`finos_tally_${selectedPeriod}.xml`, xml, "application/xml");
  }, [business, parties, accounts, invoices, bills, receipts, payments, journals, downloadFile, selectedPeriod]);

  const handleExportGstr1 = useCallback(() => {
    const json = buildGstr1JSON(business, invoices, selectedPeriod);
    downloadFile(
      `gstr1_${business.gstin}_${selectedPeriod}.json`,
      JSON.stringify(json, null, 2),
      "application/json",
    );
  }, [business, invoices, selectedPeriod, downloadFile]);

  const handleExportGstr3b = useCallback(() => {
    const json = buildGstr3BJSON(business, invoices, bills, journals, accounts, selectedPeriod);
    downloadFile(
      `gstr3b_${business.gstin}_${selectedPeriod}.json`,
      JSON.stringify(json, null, 2),
      "application/json",
    );
  }, [business, invoices, bills, journals, accounts, selectedPeriod, downloadFile]);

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
        <Topbar onMenuClick={() => setMobileNavOpen(true)} onOpenPalette={() => setPaletteOpen(true)} />
        <main className="flex-1 p-4 lg:p-6">
          <div className="mx-auto max-w-7xl">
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
            {activeModule === "partner" && <PartnerPortal />}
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
              <span>Region: India (Mumbai)</span>
              <span>·</span>
              <span>Period: October 2026</span>
              <span>·</span>
              <span className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-success" />
                All systems healthy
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
        onOpenPartner={() => setModule("partner")}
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
    </div>
  );
}
