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
  Handshake,
  Code2,
} from "lucide-react";
import type { ModuleKey } from "@/lib/types";
import { useLocale } from "@/lib/useLocale";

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
      { key: "partner", labelKey: "nav.partner", icon: Handshake },
      { key: "settings", labelKey: "nav.settings", icon: Settings },
    ],
  },
];

export function Sidebar({ onClose }: { onClose?: () => void }) {
  const active = useStore((s) => s.activeModule);
  const setModule = useStore((s) => s.setModule);
  const { t } = useLocale();

  return (
    <aside className="flex h-full w-64 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div className="flex items-center gap-2 px-4 py-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div>
          <p className="text-sm font-bold tracking-tight">{t("app.name")}</p>
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
            {t("app.tagline")}
          </p>
        </div>
      </div>

      <nav className="scroll-slim flex-1 space-y-4 overflow-y-auto px-3 pb-4">
        {NAV.map((section) => (
          <div key={section.group}>
            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              {t(`nav.${section.group}`)}
            </p>
            <div className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const isActive = active === item.key;
                return (
                  <button
                    key={item.key}
                    onClick={() => {
                      setModule(item.key);
                      onClose?.();
                    }}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors",
                      isActive
                        ? "bg-sidebar-primary text-sidebar-primary-foreground font-medium"
                        : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {t(item.labelKey)}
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
          className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          <Code2 className="h-3.5 w-3.5" />
          Developer API
          <span className="ml-auto rounded bg-success/15 px-1.5 py-0.5 text-[9px] font-semibold text-success">
            v1
          </span>
        </a>
        <div className="mt-2 rounded-lg bg-sidebar-accent/50 p-2.5 text-xs">
          <p className="font-medium text-sidebar-accent-foreground">Period</p>
          <p className="text-muted-foreground">FY 2026-27 · Oct 2026</p>
          <p className="mt-1 text-[10px] text-muted-foreground">
            Open · 1 unposted adjustment
          </p>
        </div>
      </div>
    </aside>
  );
}
