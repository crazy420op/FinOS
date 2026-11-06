"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { useStore } from "@/lib/store";
import { useLocale } from "@/lib/useLocale";
import type { Locale } from "@/lib/i18n";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import {
  LayoutDashboard,
  ReceiptText,
  ShoppingCart,
  Package,
  Users,
  Wallet,
  BookOpen,
  Landmark,
  BarChart3,
  Settings2,
  Plus,
  Send,
  Download,
  QrCode,
  Link2,
  ShieldCheck,
  Keyboard,
  Search,
  FileSpreadsheet,
  Languages,
  type LucideIcon,
} from "lucide-react";
import type { ModuleKey } from "@/lib/types";

export interface CommandAction {
  id: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  section: "navigation" | "actions" | "export" | "help";
  shortcut?: string;
  run: () => void;
  keywords?: string;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onOpenShortcuts: () => void;
  onOpenSettings: () => void;
  onOpenApi: () => void;
  onOpenPartner: () => void;
  // Module-level action callbacks (the parent wires these to dialogs).
  onNewInvoice: () => void;
  onNewBill: () => void;
  onNewReceipt: () => void;
  onNewParty: () => void;
  onNewItem: () => void;
  onNewJournal: () => void;
  onExportTally: () => void;
  onExportGstr1: () => void;
  onExportGstr3b: () => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  const { t } = useLocale();
  const setModule = useStore((s) => s.setModule);
  const { locale, setLocale } = useLocale();

  const goto = useCallback(
    (m: ModuleKey) => {
      setModule(m);
      props.onOpenChange(false);
    },
    [setModule, props],
  );

  const actions: CommandAction[] = useMemo(
    () => [
      // Navigation
      {
        id: "nav.dashboard",
        label: t("nav.dashboard"),
        icon: LayoutDashboard,
        section: "navigation",
        shortcut: "G D",
        run: () => goto("dashboard"),
      },
      {
        id: "nav.sales",
        label: t("nav.sales"),
        icon: ReceiptText,
        section: "navigation",
        shortcut: "G S",
        run: () => goto("sales"),
      },
      {
        id: "nav.purchases",
        label: t("nav.purchases"),
        icon: ShoppingCart,
        section: "navigation",
        shortcut: "G P",
        run: () => goto("purchases"),
      },
      {
        id: "nav.inventory",
        label: t("nav.inventory"),
        icon: Package,
        section: "navigation",
        shortcut: "G I",
        run: () => goto("inventory"),
      },
      {
        id: "nav.parties",
        label: t("nav.parties"),
        icon: Users,
        section: "navigation",
        run: () => goto("parties"),
      },
      {
        id: "nav.collections",
        label: t("nav.collections"),
        icon: Wallet,
        section: "navigation",
        shortcut: "G C",
        run: () => goto("collections"),
      },
      {
        id: "nav.accounting",
        label: t("nav.accounting"),
        icon: BookOpen,
        section: "navigation",
        shortcut: "G A",
        run: () => goto("accounting"),
      },
      {
        id: "nav.gst",
        label: t("nav.gst"),
        icon: Landmark,
        section: "navigation",
        shortcut: "G G",
        run: () => goto("gst"),
      },
      {
        id: "nav.reports",
        label: t("nav.reports"),
        icon: BarChart3,
        section: "navigation",
        shortcut: "G R",
        run: () => goto("reports"),
      },
      {
        id: "nav.operations",
        label: t("nav.operations"),
        icon: Settings2,
        section: "navigation",
        run: () => goto("operations"),
      },
      // Actions
      {
        id: "act.newInvoice",
        label: t("action.newInvoice"),
        icon: Plus,
        section: "actions",
        shortcut: "N I",
        run: () => {
          props.onNewInvoice();
          props.onOpenChange(false);
        },
      },
      {
        id: "act.newBill",
        label: t("action.newBill"),
        icon: Plus,
        section: "actions",
        shortcut: "N B",
        run: () => {
          props.onNewBill();
          props.onOpenChange(false);
        },
      },
      {
        id: "act.newReceipt",
        label: t("action.newReceipt"),
        icon: Wallet,
        section: "actions",
        shortcut: "N R",
        run: () => {
          props.onNewReceipt();
          props.onOpenChange(false);
        },
      },
      {
        id: "act.newParty",
        label: t("action.newParty"),
        icon: Users,
        section: "actions",
        shortcut: "N P",
        run: () => {
          props.onNewParty();
          props.onOpenChange(false);
        },
      },
      {
        id: "act.newItem",
        label: t("action.newItem"),
        icon: Package,
        section: "actions",
        shortcut: "N M",
        run: () => {
          props.onNewItem();
          props.onOpenChange(false);
        },
      },
      {
        id: "act.newJournal",
        label: t("action.newJournal"),
        icon: BookOpen,
        section: "actions",
        shortcut: "N J",
        run: () => {
          props.onNewJournal();
          props.onOpenChange(false);
        },
      },
      // Export & compliance
      {
        id: "exp.tally",
        label: t("action.exportTally"),
        icon: Download,
        section: "export",
        run: () => {
          props.onExportTally();
          props.onOpenChange(false);
        },
      },
      {
        id: "exp.gstr1",
        label: t("action.exportGstr1"),
        icon: FileSpreadsheet,
        section: "export",
        run: () => {
          props.onExportGstr1();
          props.onOpenChange(false);
        },
      },
      {
        id: "exp.gstr3b",
        label: t("action.exportGstr3b"),
        icon: FileSpreadsheet,
        section: "export",
        run: () => {
          props.onExportGstr3b();
          props.onOpenChange(false);
        },
      },
      {
        id: "exp.irn",
        label: t("action.generateIrn"),
        icon: QrCode,
        section: "export",
        keywords: "e-invoice irn gst",
        run: () => {
          setModule("sales");
          props.onOpenChange(false);
        },
      },
      {
        id: "exp.upi",
        label: t("action.generateUpiLink"),
        icon: Link2,
        section: "export",
        keywords: "upi payment link qr",
        run: () => {
          setModule("collections");
          props.onOpenChange(false);
        },
      },
      // Help / system
      {
        id: "help.shortcuts",
        label: t("kbd.shortcuts"),
        icon: Keyboard,
        section: "help",
        shortcut: "?",
        run: () => {
          props.onOpenShortcuts();
          props.onOpenChange(false);
        },
      },
      {
        id: "help.settings",
        label: t("nav.settings"),
        icon: Settings2,
        section: "help",
        run: () => {
          props.onOpenSettings();
          props.onOpenChange(false);
        },
      },
      {
        id: "help.api",
        label: t("nav.api"),
        icon: Search,
        section: "help",
        keywords: "developer rest api keys",
        run: () => {
          props.onOpenApi();
          props.onOpenChange(false);
        },
      },
      {
        id: "help.partner",
        label: t("nav.partner"),
        icon: ShieldCheck,
        section: "help",
        keywords: "ca partner referral distributor",
        run: () => {
          props.onOpenPartner();
          props.onOpenChange(false);
        },
      },
      {
        id: "help.lang",
        label: `Language: ${locale.toUpperCase()} — switch`,
        icon: Languages,
        section: "help",
        keywords: "language i18n hindi tamil marathi",
        run: () => {
          const order: Locale[] = ["en", "hi", "ta", "mr"];
          const next = order[(order.indexOf(locale) + 1) % order.length];
          setLocale(next);
          props.onOpenChange(false);
        },
      },
    ],
    [t, goto, props, locale, setLocale, setModule],
  );

  return (
    <CommandDialog open={props.open} onOpenChange={props.onOpenChange}>
      <CommandInput placeholder={t("kbar.placeholder")} />
      <CommandList>
        <CommandEmpty>{t("kbar.empty")}</CommandEmpty>
        <CommandGroup heading={t("kbar.section.navigation")}>
          {actions
            .filter((a) => a.section === "navigation")
            .map((a) => (
              <PaletteItem key={a.id} a={a} />
            ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading={t("kbar.section.actions")}>
          {actions
            .filter((a) => a.section === "actions")
            .map((a) => (
              <PaletteItem key={a.id} a={a} />
            ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading={t("kbar.section.export")}>
          {actions
            .filter((a) => a.section === "export")
            .map((a) => (
              <PaletteItem key={a.id} a={a} />
            ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading={t("kbar.section.help")}>
          {actions
            .filter((a) => a.section === "help")
            .map((a) => (
              <PaletteItem key={a.id} a={a} />
            ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

function PaletteItem({ a }: { a: CommandAction }) {
  const Icon = a.icon;
  return (
    <CommandItem
      value={`${a.label} ${a.keywords ?? ""}`}
      onSelect={() => a.run()}
    >
      <Icon className="mr-2 h-4 w-4" />
      <span>{a.label}</span>
      {a.shortcut && <CommandShortcut>{a.shortcut}</CommandShortcut>}
    </CommandItem>
  );
}

// ---- Two-key chord handling (G then D, etc.) ----
// Returns nothing; parent wires a global keydown listener instead.
// (We keep this in the same file for cohesion.)

interface ChordState {
  firstKey?: string;
  timer?: ReturnType<typeof setTimeout>;
}

export function useKeyboardChords(handlers: {
  onOpenPalette: () => void;
  onOpenShortcuts: () => void;
  goto: (m: ModuleKey) => void;
  newInvoice: () => void;
  newBill: () => void;
  newReceipt: () => void;
}) {
  const [chord, setChord] = useState<ChordState>({});
  const {
    onOpenPalette,
    onOpenShortcuts,
    goto,
    newInvoice,
    newBill,
    newReceipt,
  } = handlers;

  useEffect(() => {
    function handler(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isTyping =
        tag === "input" ||
        tag === "textarea" ||
        target?.isContentEditable ||
        target?.getAttribute("role") === "combobox" ||
        target?.getAttribute("role") === "option";

      // Cmd/Ctrl+K always works.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenPalette();
        return;
      }

      // "?" opens shortcuts (shift+/). Allow even when typing is false.
      if (e.shiftKey && e.key === "/" && !isTyping) {
        e.preventDefault();
        onOpenShortcuts();
        return;
      }

      if (isTyping) return;

      const key = e.key.toLowerCase();

      // Two-key chord: G <letter>, N <letter>
      if (chord.firstKey === "g") {
        const map: Record<string, () => void> = {
          d: () => goto("dashboard"),
          s: () => goto("sales"),
          p: () => goto("purchases"),
          i: () => goto("inventory"),
          c: () => goto("collections"),
          a: () => goto("accounting"),
          g: () => goto("gst"),
          r: () => goto("reports"),
        };
        if (map[key]) {
          e.preventDefault();
          map[key]();
        }
        clearChord();
        return;
      }
      if (chord.firstKey === "n") {
        const map: Record<string, () => void> = {
          i: newInvoice,
          b: newBill,
          r: newReceipt,
        };
        if (map[key]) {
          e.preventDefault();
          map[key]();
        }
        clearChord();
        return;
      }

      // First key of a chord.
      if (key === "g" || key === "n") {
        setChord({ firstKey: key, timer: setTimeout(clearChord, 1200) });
        return;
      }

      // Single-key direct shortcuts.
      if (key === "?") {
        e.preventDefault();
        onOpenShortcuts();
      }
    }

    function clearChord() {
      setChord((prev) => {
        if (prev.timer) clearTimeout(prev.timer);
        return {};
      });
    }

    window.addEventListener("keydown", handler);
    // Cleanup: remove the listener AND clear any pending chord timer so it
    // doesn't fire setChord on an unmounted component.
    return () => {
      window.removeEventListener("keydown", handler);
      if (chord.timer) clearTimeout(chord.timer);
    };
  }, [
    chord.firstKey,
    chord.timer,
    onOpenPalette,
    onOpenShortcuts,
    goto,
    newInvoice,
    newBill,
    newReceipt,
  ]);
}
