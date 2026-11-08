"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { accountBalance } from "@/lib/store";
import { formatINR, formatINRShort, formatDate } from "@/lib/money";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Bell, Menu, Search, ChevronDown, Building2, Globe, Command as CommandIcon, Sparkles } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/lib/useLocale";
import { LOCALES, type Locale } from "@/lib/i18n";
import { ThemeToggle } from "@/components/ThemeToggle";

export function Topbar({ onMenuClick, onOpenPalette, onOpenCopilot }: { onMenuClick?: () => void; onOpenPalette?: () => void; onOpenCopilot?: () => void }) {
  const router = useRouter();
  const [session, setSession] = useState<{ user: { name: string; email: string }; role: string } | null>(null);
  useEffect(() => {
    void fetch("/api/auth/session", { cache: "no-store" }).then((response) => response.ok ? response.json() : null)
      .then((body) => setSession(body?.data ?? null)).catch(() => setSession(null));
  }, []);
  const signOut = async () => { await fetch("/api/auth/logout", { method: "POST" }); router.replace("/login"); };
  const business = useStore((s) => s.business);
  const accounts = useStore((s) => s.accounts);
  const journals = useStore((s) => s.journals);
  const setPeriod = useStore((s) => s.setPeriod);
  const selectedPeriod = useStore((s) => s.selectedPeriod);
  const { locale, setLocale } = useLocale();

  const bank = accountBalance(accounts, journals, "1100");
  const cash = accountBalance(accounts, journals, "1000");
  const receivables = accountBalance(accounts, journals, "1300");
  const payables = -accountBalance(accounts, journals, "2100");

  return (
    // suppressHydrationWarning: password-manager extensions (e.g. ProtonPass)
    // inject attributes like data-protonpass-form into this header before React
    // hydrates, which triggers a false-positive hydration mismatch warning.
    <header
      suppressHydrationWarning
      className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80"
    >
      <button
        onClick={onMenuClick}
        className="rounded-md p-1.5 text-muted-foreground hover:bg-muted lg:hidden"
        aria-label="Toggle menu"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Workspace switcher */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="h-9 gap-2 px-2 font-medium">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Building2 className="h-4 w-4" />
            </div>
            <div className="hidden text-left sm:block">
              <p className="text-sm leading-tight">{business.name}</p>
              <p className="text-[10px] text-muted-foreground leading-tight">
                GSTIN {business.gstin}
              </p>
            </div>
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground text-xs font-semibold">
              {business.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium">{business.name}</p>
              <p className="text-xs text-muted-foreground">Active</p>
            </div>
            <Badge variant="outline" className="bg-success/10 text-success border-success/20">
              {session?.role ?? "Member"}
            </Badge>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Quick balances */}
      <div className="hidden items-center gap-1.5 md:flex">
        <BalanceChip label="Bank" value={bank} tone="info" />
        <BalanceChip label="Cash" value={cash} tone="success" />
        <BalanceChip label="Receivables" value={receivables} tone="warning" />
        <BalanceChip label="Payables" value={payables} tone="danger" />
      </div>

      {/* Search — opens command palette */}
      <button
        onClick={onOpenPalette}
        className="relative ml-auto hidden max-w-xs flex-1 md:block"
      >
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <div className="flex h-9 items-center rounded-md border border-input bg-background pl-8 pr-2 text-sm text-muted-foreground hover:bg-muted/40">
          <span className="flex-1 text-left">Search or run a command…</span>
          <kbd className="ml-2 hidden items-center gap-0.5 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground sm:flex">
            <CommandIcon className="h-2.5 w-2.5" />K
          </kbd>
        </div>
      </button>

      {/* Language switcher */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Switch language">
            <Globe className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuLabel>Language · भाषा</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {LOCALES.map((l) => (
            <DropdownMenuItem
              key={l.code}
              onClick={() => setLocale(l.code as Locale)}
              className={locale === l.code ? "bg-muted font-medium" : ""}
            >
              <span className="flex-1">{l.native}</span>
              <span className="text-[10px] uppercase text-muted-foreground">{l.code}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <ThemeToggle />

      <Button variant="outline" size="sm" className="hidden gap-1.5 sm:flex" onClick={onOpenCopilot}>
        <Sparkles className="h-4 w-4 text-primary" />
        Ask AI
      </Button>

      {/* Period selector */}
      <Select value={selectedPeriod} onValueChange={setPeriod}>
        <SelectTrigger className="h-9 w-[150px] text-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={new Date().toISOString().slice(0, 7)}>{new Date().toLocaleString("en-IN", { month: "long", year: "numeric" })}</SelectItem>
          {selectedPeriod !== new Date().toISOString().slice(0, 7) && !["2026-09", "2026-08", "2026-07"].includes(selectedPeriod) && <SelectItem value={selectedPeriod}>{selectedPeriod}</SelectItem>}
          <SelectItem value="2026-09">September 2026</SelectItem>
          <SelectItem value="2026-08">August 2026</SelectItem>
          <SelectItem value="2026-07">July 2026</SelectItem>
        </SelectContent>
      </Select>

      {/* Notifications */}
      <Button variant="ghost" size="icon" className="h-9 w-9 relative">
        <Bell className="h-4 w-4" />
        <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-destructive" />
      </Button>

      {/* User */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="flex items-center gap-2 rounded-md p-1 hover:bg-muted">
            <Avatar className="h-8 w-8">
              <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                {session?.user.name.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase() ?? "U"}
              </AvatarFallback>
            </Avatar>
            <div className="hidden text-left sm:block">
              <p className="text-xs font-medium leading-tight">{session?.user.name ?? "Account"}</p>
              <p className="text-[10px] text-muted-foreground leading-tight">{session?.role ?? "Member"}</p>
            </div>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel>
            <div>
              <p className="text-sm font-medium">{session?.user.name ?? "Account"}</p>
              <p className="text-xs text-muted-foreground">{session?.user.email ?? ""}</p>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem>Profile & preferences</DropdownMenuItem>
          <DropdownMenuItem>Workspace settings</DropdownMenuItem>
          <DropdownMenuItem>Members & permissions</DropdownMenuItem>
          <DropdownMenuItem>Audit log</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-destructive" onClick={signOut}>Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}

function BalanceChip({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "info" | "success" | "warning" | "danger";
}) {
  const toneCls: Record<string, string> = {
    info: "text-info",
    success: "text-success",
    warning: "text-warning",
    danger: "text-destructive",
  };
  return (
    <div className="flex items-baseline gap-1 rounded-md border border-border bg-card px-2.5 py-1">
      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className={`text-xs font-semibold tnum ${toneCls[tone]}`}>
        {formatINRShort(value)}
      </span>
    </div>
  );
}
