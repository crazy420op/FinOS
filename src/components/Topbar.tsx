"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { accountBalance } from "@/lib/store";
import { usePeriodOptions, periodLabel, type PeriodOption } from "@/lib/client/reports";
import { capture } from "@/lib/client/capture";
import { csrfToken } from "@/lib/client/csrf";
import { readApiResponse } from "@/lib/client/apiResponse";
import { toast } from "sonner";
import { formatINRShort } from "@/lib/money";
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
import { Menu, Search, ChevronDown, Building2, Globe, Command as CommandIcon, Sparkles, Plus } from "lucide-react";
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
  const signOut = async () => {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", headers: { "x-csrf-token": csrfToken() } });
      await readApiResponse(response);
      router.replace("/login");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Unable to sign out. Try again."); }
  };
  const business = useStore((s) => s.business);
  const accounts = useStore((s) => s.accounts);
  const journals = useStore((s) => s.journals);
  const setPeriod = useStore((s) => s.setPeriod);
  const setModule = useStore((s) => s.setModule);
  const selectedPeriod = useStore((s) => s.selectedPeriod);
  const { locale, setLocale, t } = useLocale();

  // Period options come from GET /api/v1/periods. The hook keeps the selected
  // period in the list (derived fallback) and surfaces load errors so the
  // selector stays usable even when the API is unreachable.
  const { options: periodOptions, error: periodError } = usePeriodOptions(selectedPeriod);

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
      className="sticky top-0 z-20 flex min-h-14 max-w-full min-w-0 flex-wrap items-center gap-1.5 border-b border-border bg-background/95 px-2.5 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:gap-3 sm:px-4"
    >
      <button
        onClick={onMenuClick}
        className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
        aria-label="Toggle menu"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Fast capture: opens the module, then bumps its create-dialog trigger */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-9 shrink-0 gap-1 px-2 font-medium sm:gap-1.5 sm:px-2.5" aria-label="New record">
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">New</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          <DropdownMenuItem onClick={() => capture("newInvoice")}>New invoice</DropdownMenuItem>
          <DropdownMenuItem onClick={() => capture("newBill")}>New bill</DropdownMenuItem>
          <DropdownMenuItem onClick={() => capture("newReceipt")}>Record receipt</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Workspace switcher */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="h-9 shrink-0 gap-2 px-2 font-medium" aria-label={`Workspace: ${business.name}`}>
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-2xs">
              <Building2 className="h-4 w-4" />
            </div>
            <div className="hidden min-w-0 text-left sm:block">
              <p className="max-w-40 truncate text-sm font-semibold leading-tight text-foreground">{business.name}</p>
              <p className="text-[10px] text-muted-foreground leading-tight font-medium">
                GSTIN {business.gstin}
              </p>
            </div>
            <ChevronDown className="hidden h-4 w-4 text-muted-foreground sm:inline" />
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
            <Badge variant="outline" className="bg-success/15 text-success border-success/30 font-semibold">
              {session?.role ?? "Member"}
            </Badge>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Quick balances */}
      <div className="order-last hidden basis-full flex-wrap items-center gap-1.5 md:flex 2xl:order-none 2xl:basis-auto">
        <BalanceChip label="Bank" value={bank} tone="info" />
        <BalanceChip label="Cash" value={cash} tone="success" />
        <BalanceChip label="Receivables" value={receivables} tone="warning" />
        <BalanceChip label="Payables" value={payables} tone="danger" />
      </div>

      {/* Search — opens command palette */}
      <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0 xl:hidden" onClick={onOpenPalette} aria-label="Search or run a command">
        <Search className="h-4 w-4" />
      </Button>
      <button
        onClick={onOpenPalette}
        className="relative ml-auto hidden min-w-28 max-w-xs flex-1 xl:block"
      >
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <div className="flex h-9 items-center rounded-md border border-input bg-background pl-8 pr-2 text-sm text-muted-foreground hover:bg-muted/40 transition-colors">
          <span className="min-w-0 flex-1 truncate text-left">Search or run a command…</span>
          <kbd className="ml-2 hidden items-center gap-0.5 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground sm:flex">
            <CommandIcon className="h-2.5 w-2.5" />K
          </kbd>
        </div>
      </button>

      {/* Actions & utilities cluster */}
      <div className="ml-auto flex items-center gap-1 sm:gap-2 shrink-0">
        {/* Language switcher */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label="Switch language">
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
                <span className="text-[10px] uppercase text-muted-foreground font-semibold">{l.code}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <ThemeToggle />

        {onOpenCopilot && (
          <Button variant="outline" size="sm" className="h-9 gap-1.5 font-medium" onClick={onOpenCopilot} aria-label="AI assistant" data-assistant-launcher>
            <Sparkles className="h-4 w-4 text-primary" />
            <span className="hidden sm:inline">{t("ai.assistant")}</span>
          </Button>
        )}

        {/* Period selector — options from GET /api/v1/periods */}
        <div className="relative shrink-0">
          <Select value={selectedPeriod} onValueChange={setPeriod}>
            <SelectTrigger
              className={`h-9 w-[120px] text-xs font-medium sm:w-[150px] sm:text-sm xl:w-[190px] px-2 sm:px-3 ${periodError ? "border-destructive/50" : ""}`}
              title={periodError ?? undefined}
              aria-label="Accounting period"
              aria-describedby={periodError ? "period-load-error" : undefined}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {periodOptions.map((option) => (
                <SelectItem key={option.periodKey} value={option.periodKey}>
                  {periodOptionLabel(option)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {periodError && (
            <>
              <span id="period-load-error" role="status" className="sr-only">Period list unavailable: {periodError}. The selected period is still available.</span>
            </>
          )}
        </div>

        {/* User */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button aria-label="Account menu" className="flex shrink-0 items-center gap-2 rounded-md p-1 hover:bg-muted transition-colors">
              <Avatar className="h-8 w-8">
                <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                  {session?.user.name.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase() ?? "U"}
                </AvatarFallback>
              </Avatar>
              <div className="hidden min-w-0 text-left sm:block">
                <p className="max-w-40 truncate text-xs font-semibold leading-tight text-foreground">{session?.user.name ?? "Account"}</p>
                <p className="text-[10px] text-muted-foreground leading-tight font-medium">{session?.role ?? "Member"}</p>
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
            <DropdownMenuItem onClick={() => setModule("settings")}>Workspace settings</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setModule("operations")}>Audit log</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive" onClick={signOut}>Sign out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

/** Show the shared period label and any server-confirmed closed status. */
function periodOptionLabel(option: PeriodOption): string {
  const name = periodLabel(option.periodKey);
  if (option.status === "CLOSED") return `${name} (closed)`;
  return name;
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
    <div className="flex items-baseline gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 shadow-2xs">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</span>
      <span className={`text-xs font-semibold tnum ${toneCls[tone]}`}>
        {formatINRShort(value)}
      </span>
    </div>
  );
}
