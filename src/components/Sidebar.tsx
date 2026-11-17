"use client";

import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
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
  ShieldCheck,
  Settings,
  Code2,
  Sparkles,
} from "lucide-react";
import type { ModuleKey } from "@/lib/types";
import { useLocale } from "@/lib/useLocale";
import { periodLabel } from "@/lib/client/reports";

const NAV: {
  group: string; // i18n key suffix
  items: { key: ModuleKey; labelKey: string; icon: React.ComponentType<{ className?: string }> }[];
}[] = [
  {
    group: "overview",
    items: [{ key: "dashboard", labelKey: "nav.dashboard", icon: LayoutDashboard }],
  },
  {
    group: "commerce",
    items: [
      { key: "sales", labelKey: "nav.sales", icon: ReceiptText },
      { key: "purchases", labelKey: "nav.purchases", icon: ShoppingCart },
      { key: "inventory", labelKey: "nav.inventory", icon: Package },
      { key: "parties", labelKey: "nav.parties", icon: Users },
    ],
  },
  {
    group: "money",
    items: [{ key: "collections", labelKey: "nav.collections", icon: Wallet }],
  },
  {
    group: "books",
    items: [
      { key: "accounting", labelKey: "nav.accounting", icon: BookOpen },
      { key: "gst", labelKey: "nav.gst", icon: Landmark },
      { key: "reports", labelKey: "nav.reports", icon: BarChart3 },
    ],
  },
  {
    group: "operate",
    items: [
      { key: "operations", labelKey: "nav.operations", icon: Settings2 },
      { key: "settings", labelKey: "nav.settings", icon: Settings },
    ],
  },
];

export function Sidebar({ onClose, onOpenAssistant, assistantActive = false }: { onClose?: () => void; onOpenAssistant?: () => void; assistantActive?: boolean }) {
  const active = useStore((s) => s.activeModule);
  const setModule = useStore((s) => s.setModule);
  const selectedPeriod = useStore((s) => s.selectedPeriod);
  const business = useStore((s) => s.business);
  const { t } = useLocale();

  return (
    <aside className="flex h-full w-64 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div className="flex items-center gap-3 border-b border-sidebar-border px-5 py-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground shadow-2xs">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div>
          <p className="text-base font-bold tracking-tight text-sidebar-foreground">{t("app.name")}</p>
          <p className="text-xs text-muted-foreground leading-tight">
            {t("app.tagline")}
          </p>
        </div>
      </div>

      <nav aria-label="Main navigation" className="scroll-slim flex-1 space-y-4 overflow-y-auto px-3 py-4">
        {onOpenAssistant && (
          <button
            type="button"
            aria-current={assistantActive ? "page" : undefined}
            onClick={() => { onClose?.(); onOpenAssistant(); }}
            className={cn(
              "flex min-h-10 w-full items-center gap-3 rounded-lg border border-sidebar-primary/30 px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-sidebar-ring",
              assistantActive
                ? "bg-sidebar-accent text-sidebar-accent-foreground font-semibold shadow-[inset_3px_0_0_var(--sidebar-primary)]"
                : "text-sidebar-foreground/90 hover:bg-sidebar-accent/80 hover:text-sidebar-accent-foreground",
            )}
          >
            <Sparkles className={cn("h-4 w-4 shrink-0", assistantActive ? "text-sidebar-primary" : "text-primary")} />
            <span>{t("ai.workspace")}</span>
          </button>
        )}
        {NAV.map((section) => (
          <div key={section.group}>
            <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {t(`nav.${section.group}`)}
            </p>
            <div className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const isActive = !assistantActive && active === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => {
                      setModule(item.key);
                      onClose?.();
                    }}
                    className={cn(
                      "flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sidebar-ring",
                      isActive
                        ? "bg-sidebar-accent text-sidebar-accent-foreground font-semibold shadow-[inset_3px_0_0_var(--sidebar-primary)]"
                        : "text-sidebar-foreground/90 hover:bg-sidebar-accent/80 hover:text-sidebar-accent-foreground",
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", isActive ? "text-sidebar-primary" : "text-muted-foreground")} />
                    <span className="truncate">{t(item.labelKey)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <a
          href="/api/docs"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors"
        >
          <Code2 className="h-3.5 w-3.5" />
          Developer API
          <span className="ml-auto rounded bg-success/15 px-1.5 py-0.5 text-[9px] font-semibold text-success">
            v1
          </span>
        </a>
        <div className="mt-3 rounded-lg border border-sidebar-border bg-background/70 p-3 text-xs">
          <p className="truncate font-semibold text-sidebar-foreground">{business.name}</p>
          <p className="mt-1 text-muted-foreground">Selected period: <span className="font-medium text-foreground">{periodLabel(selectedPeriod)}</span></p>
        </div>
      </div>
    </aside>
  );
}
