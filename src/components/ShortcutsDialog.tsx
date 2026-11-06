"use client";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLocale } from "@/lib/useLocale";

interface ShortcutsDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

const SHORTCUTS: {
  group: string;
  keys: { key: string; label: string }[];
}[] = [
  {
    group: "kbd.global",
    keys: [
      { key: "⌘ / Ctrl + K", label: "kbd.openCommand" },
      { key: "?", label: "kbd.shortcuts" },
      { key: "Esc", label: "kbd.close" },
    ],
  },
  {
    group: "kbd.global",
    keys: [
      { key: "N I", label: "kbd.newInvoice" },
      { key: "N R", label: "kbd.newReceipt" },
    ],
  },
  {
    group: "kbd.global",
    keys: [
      { key: "G D", label: "kbd.gotoDashboard" },
      { key: "G S", label: "kbd.gotoSales" },
      { key: "G P", label: "kbd.gotoPurchases" },
      { key: "G I", label: "kbd.gotoInventory" },
      { key: "G C", label: "kbd.gotoCollections" },
      { key: "G A", label: "kbd.gotoAccounting" },
      { key: "G G", label: "kbd.gotoGst" },
      { key: "G R", label: "kbd.gotoReports" },
    ],
  },
];

export function ShortcutsDialog({ open, onOpenChange }: ShortcutsDialogProps) {
  const { t } = useLocale();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("kbd.title")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-5 max-h-[60vh] overflow-y-auto pr-1">
          {SHORTCUTS.map((section, i) => (
            <div key={i} className="space-y-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {t("kbd.global")}
              </p>
              <div className="grid gap-1.5">
                {section.keys.map((k) => (
                  <div
                    key={k.key}
                    className="flex items-center justify-between rounded-md border border-border bg-card px-3 py-2"
                  >
                    <span className="text-sm">{t(k.label)}</span>
                    <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                      {k.key}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">Two-key chords</p>
            <p className="mt-1">
              Press the first key (G or N), then the second within 1.2 s. If
              you pause, the chord resets — no action fires. This mirrors
              vim-style prefix operators and keeps single-key shortcuts free
              for inline editing.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
