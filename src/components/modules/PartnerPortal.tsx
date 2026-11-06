"use client";

/**
 * finOS · Partner Portal module (Task 10)
 *
 * Turns finOS into a platform: CAs, bookkeeping firms and resellers get a
 * single console for all their client workspaces, a referral code that earns
 * them commission on every signed-up client, team management and a one-click
 * bulk GSTR/Tally export across all clients.
 *
 * Mock data is module-level so it is stable across renders. The partner
 * identity card is backed by the Zustand `partner` slice so other modules (or
 * the sidebar) can read/update it.
 */

import { useMemo, useState, useEffect, useRef } from "react";
import { useStore } from "@/lib/store";
import { SectionCard, KpiCard, Pill } from "@/components/fui";
import { formatINR, formatINRShort, formatDate, formatDateTime } from "@/lib/money";
import { useToast } from "@/hooks/use-toast";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Progress } from "@/components/ui/progress";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
} from "recharts";
import {
  Building2,
  Users,
  Wallet,
  FileClock,
  HeartPulse,
  Copy,
  Check,
  Gift,
  Link2,
  Download,
  FileArchive,
  ShieldCheck,
  Clock,
  Mail,
  Phone,
  MapPin,
  Briefcase,
  Award,
  Crown,
  UserCog,
  Loader2,
  CheckCircle2,
  FileJson,
  FileSpreadsheet,
  FileCode2,
} from "lucide-react";

// ---------------------------------------------------------------------------
// Mock data — module level so it is stable across renders and identical on
// server / client (no Math.random, no Date.now).
// ---------------------------------------------------------------------------

type ClientHealth = "green" | "amber" | "red";
type FilingStatus = "filed" | "in_progress" | "pending" | "overdue";
type Plan = "Starter" | "Growth" | "Pro";

interface ClientWorkspace {
  id: string;
  name: string;
  city: string;
  state: string;
  stateCode: string;
  gstin: string;
  plan: Plan;
  mrr: number; // paise
  health: ClientHealth;
  healthScore: number; // 0-100
  lastActivity: string; // ISO datetime
  filingStatus: FilingStatus;
  nextFilingDue: string; // ISO date
  onboardedAt: string; // ISO date
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  monthlyTurnover: number; // paise
  invoicesThisMonth: number;
  openReceivable: number; // paise
}

const CLIENTS: ClientWorkspace[] = [
  {
    id: "ws_anand",
    name: "Anand Traders",
    city: "Pune",
    state: "Maharashtra",
    stateCode: "27",
    gstin: "27ABCDE1234F1Z5",
    plan: "Growth",
    mrr: 750000, // ₹7,500
    health: "green",
    healthScore: 82,
    lastActivity: "2026-10-31T10:24:00",
    filingStatus: "filed",
    nextFilingDue: "2026-11-11",
    onboardedAt: "2025-03-14",
    contactName: "Rakesh Anand",
    contactPhone: "+91 98220 14523",
    contactEmail: "rakesh@anandtraders.in",
    monthlyTurnover: 48200000, // ₹4.82 L
    invoicesThisMonth: 142,
    openReceivable: 6200000,
  },
  {
    id: "ws_sharma",
    name: "Sharma Wholesale",
    city: "Nagpur",
    state: "Maharashtra",
    stateCode: "27",
    gstin: "27PQRSX5678K1Z2",
    plan: "Pro",
    mrr: 1500000, // ₹15,000
    health: "amber",
    healthScore: 65,
    lastActivity: "2026-10-30T17:48:00",
    filingStatus: "in_progress",
    nextFilingDue: "2026-11-11",
    onboardedAt: "2024-07-02",
    contactName: "Suresh Sharma",
    contactPhone: "+91 98900 76543",
    contactEmail: "suresh@sharmawholesale.in",
    monthlyTurnover: 124500000, // ₹1.245 Cr
    invoicesThisMonth: 318,
    openReceivable: 18400000,
  },
  {
    id: "ws_meenakshi",
    name: "Meenakshi Distributors",
    city: "Chennai",
    state: "Tamil Nadu",
    stateCode: "33",
    gstin: "33MNPQR9012L1Z7",
    plan: "Growth",
    mrr: 600000, // ₹6,000
    health: "green",
    healthScore: 88,
    lastActivity: "2026-10-31T09:12:00",
    filingStatus: "filed",
    nextFilingDue: "2026-11-20",
    onboardedAt: "2024-11-21",
    contactName: "Karthik Iyer",
    contactPhone: "+91 94440 22118",
    contactEmail: "karthik@meenakshidist.in",
    monthlyTurnover: 36800000,
    invoicesThisMonth: 96,
    openReceivable: 4100000,
  },
  {
    id: "ws_patel",
    name: "Patel Mart",
    city: "Surat",
    state: "Gujarat",
    stateCode: "24",
    gstin: "24GHJKL3456M1Z9",
    plan: "Starter",
    mrr: 250000, // ₹2,500
    health: "red",
    healthScore: 42,
    lastActivity: "2026-10-24T14:05:00",
    filingStatus: "overdue",
    nextFilingDue: "2026-10-20",
    onboardedAt: "2026-01-08",
    contactName: "Hardik Patel",
    contactPhone: "+91 97250 88410",
    contactEmail: "hardik@patelmart.in",
    monthlyTurnover: 9400000,
    invoicesThisMonth: 41,
    openReceivable: 2800000,
  },
  {
    id: "ws_khan",
    name: "Khan Imports",
    city: "Hyderabad",
    state: "Telangana",
    stateCode: "36",
    gstin: "36STUVW7890N1Z4",
    plan: "Pro",
    mrr: 1200000, // ₹12,000
    health: "amber",
    healthScore: 70,
    lastActivity: "2026-10-31T08:30:00",
    filingStatus: "pending",
    nextFilingDue: "2026-11-11",
    onboardedAt: "2024-09-18",
    contactName: "Imran Khan",
    contactPhone: "+91 90100 33214",
    contactEmail: "imran@khanimports.in",
    monthlyTurnover: 87600000,
    invoicesThisMonth: 204,
    openReceivable: 12300000,
  },
  {
    id: "ws_bose",
    name: "Bose & Sons",
    city: "Kolkata",
    state: "West Bengal",
    stateCode: "19",
    gstin: "19XYZAB4567P1Z3",
    plan: "Growth",
    mrr: 450000, // ₹4,500
    health: "green",
    healthScore: 78,
    lastActivity: "2026-10-29T16:20:00",
    filingStatus: "filed",
    nextFilingDue: "2026-11-20",
    onboardedAt: "2025-05-27",
    contactName: "Sourav Bose",
    contactPhone: "+91 98300 61247",
    contactEmail: "sourav@bosesons.in",
    monthlyTurnover: 21400000,
    invoicesThisMonth: 73,
    openReceivable: 3500000,
  },
];

// MRR trajectory — last 6 months (in paise, converted to ₹ for chart ticks).
const MRR_TRAJECTORY: { month: string; mrr: number }[] = [
  { month: "May", mrr: 320000 },
  { month: "Jun", mrr: 355000 },
  { month: "Jul", mrr: 380000 },
  { month: "Aug", mrr: 420000 },
  { month: "Sep", mrr: 450000 },
  { month: "Oct", mrr: 475000 },
];

// Lifetime commission earned per month — used for the YTD / lifetime totals.
const COMMISSION_HISTORY: { month: string; commission: number }[] = [
  { month: "Jan", commission: 50000 },
  { month: "Feb", commission: 54000 },
  { month: "Mar", commission: 58000 },
  { month: "Apr", commission: 60000 },
  { month: "May", commission: 64000 },
  { month: "Jun", commission: 71000 },
  { month: "Jul", commission: 76000 },
  { month: "Aug", commission: 84000 },
  { month: "Sep", commission: 90000 },
  { month: "Oct", commission: 95000 },
];

interface ReferralLead {
  id: string;
  businessName: string;
  contactName: string;
  city: string;
  state: string;
  appliedAt: string; // ISO date
  stage: "Awaiting KYC" | "GSTIN verification" | "Awaiting payment" | "Onboarding call";
  estMrr: number; // paise
}

const REFERRAL_LEADS: ReferralLead[] = [
  {
    id: "ref_verma",
    businessName: "Verma Electronics",
    contactName: "Anil Verma",
    city: "Indore",
    state: "Madhya Pradesh",
    appliedAt: "2026-10-28",
    stage: "Awaiting KYC",
    estMrr: 600000,
  },
  {
    id: "ref_iyer",
    businessName: "Iyer & Co.",
    contactName: "Vijay Iyer",
    city: "Coimbatore",
    state: "Tamil Nadu",
    appliedAt: "2026-10-24",
    stage: "GSTIN verification",
    estMrr: 750000,
  },
  {
    id: "ref_reddy",
    businessName: "Reddy Retail",
    contactName: "Kiran Reddy",
    city: "Warangal",
    state: "Telangana",
    appliedAt: "2026-10-20",
    stage: "Awaiting payment",
    estMrr: 450000,
  },
  {
    id: "ref_gupta",
    businessName: "Gupta Steel",
    contactName: "Mohit Gupta",
    city: "Jaipur",
    state: "Rajasthan",
    appliedAt: "2026-10-18",
    stage: "Onboarding call",
    estMrr: 900000,
  },
];

type TeamRole = "Owner" | "Senior Accountant" | "Junior Accountant";

interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: TeamRole;
  permissions: string[];
  lastLogin: string; // ISO datetime
  initials: string;
  activeClients: number;
}

const TEAM: TeamMember[] = [
  {
    id: "tm_rahul",
    name: "Rahul Anand",
    email: "rahul@anandco.in",
    role: "Owner",
    permissions: ["Full access", "Billing", "Manage team", "All clients"],
    lastLogin: "2026-10-31T11:14:00",
    initials: "RA",
    activeClients: 6,
  },
  {
    id: "tm_priya",
    name: "Priya Nair",
    email: "priya@anandco.in",
    role: "Senior Accountant",
    permissions: ["GST filing", "Reports", "Parties", "5 clients"],
    lastLogin: "2026-10-31T09:42:00",
    initials: "PN",
    activeClients: 4,
  },
  {
    id: "tm_amit",
    name: "Amit Kumar",
    email: "amit@anandco.in",
    role: "Junior Accountant",
    permissions: ["Invoice entry", "Receipts", "3 clients"],
    lastLogin: "2026-10-30T18:20:00",
    initials: "AK",
    activeClients: 3,
  },
];

type ExportFormat = "gstr1" | "tally" | "excel";

const EXPORT_FORMATS: {
  value: ExportFormat;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    value: "gstr1",
    label: "GSTR-1 JSON",
    description: "Government portal-ready JSON · per client × per return period",
    icon: FileJson,
  },
  {
    value: "tally",
    label: "Tally XML",
    description: "Daybook + masters XML · Tally Prime 3.x & 4.x compatible",
    icon: FileCode2,
  },
  {
    value: "excel",
    label: "Excel workbook",
    description: "Multi-sheet .xlsx · sales, purchases, HSN summary, party ledger",
    icon: FileSpreadsheet,
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function healthTone(h: ClientHealth): "success" | "warning" | "danger" {
  return h === "green" ? "success" : h === "amber" ? "warning" : "danger";
}

function healthLabel(h: ClientHealth): string {
  return h === "green" ? "Healthy" : h === "amber" ? "Watch" : "At risk";
}

function filingStatusBadge(s: FilingStatus) {
  switch (s) {
    case "filed":
      return <Pill tone="success">Filed</Pill>;
    case "in_progress":
      return <Pill tone="info">In progress</Pill>;
    case "pending":
      return <Pill tone="warning">Pending</Pill>;
    case "overdue":
      return <Pill tone="danger">Overdue</Pill>;
  }
}

function planPill(p: Plan) {
  const tone = p === "Pro" ? "info" : p === "Growth" ? "success" : "neutral";
  return <Pill tone={tone}>{p}</Pill>;
}

function tierTone(tier: "Associate" | "Partner" | "Principal"): "info" | "success" | "warning" {
  if (tier === "Principal") return "warning";
  if (tier === "Partner") return "success";
  return "info";
}

// ---------------------------------------------------------------------------
// Main module
// ---------------------------------------------------------------------------

export function PartnerPortal() {
  const [tab, setTab] = useState("overview");
  const partner = useStore((s) => s.partner);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Partner Portal</h1>
          <p className="text-sm text-muted-foreground">
            One console for all your client workspaces. Refer firms, earn commission, manage your team and export returns in bulk.
          </p>
        </div>
      </div>

      <PartnerHeaderCard />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="clients">Clients</TabsTrigger>
          <TabsTrigger value="referrals">Referrals</TabsTrigger>
          <TabsTrigger value="team">Team</TabsTrigger>
          <TabsTrigger value="export">Bulk export</TabsTrigger>
        </TabsList>

        <TabsContent value="overview"><OverviewTab /></TabsContent>
        <TabsContent value="clients"><ClientsTab /></TabsContent>
        <TabsContent value="referrals"><ReferralsTab /></TabsContent>
        <TabsContent value="team"><TeamTab /></TabsContent>
        <TabsContent value="export"><BulkExportTab /></TabsContent>
      </Tabs>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Header card — backed by Zustand partner slice
// ---------------------------------------------------------------------------

function PartnerHeaderCard() {
  const partner = useStore((s) => s.partner);
  const joinDate = formatDate(partner.joinedAt);
  // tenure in months (rough) — purely for the badge, not authoritative.
  const tenureMonths = Math.max(
    1,
    Math.round(
      (new Date("2026-10-31").getTime() - new Date(partner.joinedAt).getTime()) /
        (86_400_000 * 30),
    ),
  );

  return (
    <div className="rounded-xl border border-border bg-gradient-to-br from-card to-emerald-50/40 p-5 shadow-sm dark:to-emerald-950/10">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-primary/10 text-primary">
            {partner.tier === "Principal" && <Crown className="h-7 w-7" />}
            {partner.tier === "Partner" && <Award className="h-7 w-7" />}
            {partner.tier === "Associate" && <Briefcase className="h-7 w-7" />}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight">Anand &amp; Co. — Chartered Accountants</h2>
              <Pill tone={tierTone(partner.tier)}>{partner.tier} partner</Pill>
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Partner since {joinDate} · {tenureMonths} months · Referral code{" "}
              <span className="font-mono font-medium text-foreground">{partner.code}</span>
            </p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-4 md:gap-6">
          <HeaderStat label="Commission rate" value={`${partner.commissionRatePct}%`} sub="of client MRR · 12 mo" />
          <HeaderStat label="Active clients" value={String(CLIENTS.length)} sub="across 6 states" />
          <HeaderStat
            label="Lifetime commission"
            value={formatINRShort(
              COMMISSION_HISTORY.reduce((s, m) => s + m.commission, 0) * 100,
            )}
            sub="FY 2026-27 YTD"
          />
        </div>
      </div>
    </div>
  );
}

function HeaderStat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div>
      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-xl font-semibold tracking-tight tnum">{value}</p>
      <p className="text-[10px] text-muted-foreground">{sub}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Overview tab
// ---------------------------------------------------------------------------

function OverviewTab() {
  const partner = useStore((s) => s.partner);

  const totalMrr = useMemo(() => CLIENTS.reduce((s, c) => s + c.mrr, 0), []);
  const commissionYtdPaise = useMemo(
    () => COMMISSION_HISTORY.reduce((s, m) => s + m.commission, 0) * 100,
    [],
  );
  const dueThisMonth = useMemo(
    () =>
      CLIENTS.filter(
        (c) =>
          c.filingStatus !== "filed" &&
          c.nextFilingDue >= "2026-10-01" &&
          c.nextFilingDue <= "2026-11-30",
      ).length,
    [],
  );
  const avgHealth = useMemo(
    () => Math.round(CLIENTS.reduce((s, c) => s + c.healthScore, 0) / CLIENTS.length),
    [],
  );
  const avgHealthTone: "success" | "warning" | "danger" =
    avgHealth >= 80 ? "success" : avgHealth >= 60 ? "warning" : "danger";

  const topClients = useMemo(
    () => [...CLIENTS].sort((a, b) => b.mrr - a.mrr).slice(0, 5),
    [],
  );

  const chartData = MRR_TRAJECTORY.map((m) => ({
    month: m.month,
    mrr: Math.round(m.mrr / 100), // ₹ for axis readability
  }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <KpiCard
          label="Active clients"
          value={String(CLIENTS.length)}
          delta="+1 this quarter"
          deltaTone="success"
          icon={Building2}
        />
        <KpiCard
          label="MRR"
          value={formatINR(totalMrr)}
          delta="+₹2,500 MoM"
          deltaTone="success"
          icon={Wallet}
        />
        <KpiCard
          label={`Commission YTD @ ${partner.commissionRatePct}%`}
          value={formatINR(commissionYtdPaise)}
          delta={`${partner.tier} tier`}
          deltaTone="neutral"
          icon={Gift}
        />
        <KpiCard
          label="Filing due this month"
          value={String(dueThisMonth)}
          delta={dueThisMonth > 0 ? "Action needed" : "All filed"}
          deltaTone={dueThisMonth > 0 ? "warning" : "success"}
          icon={FileClock}
        />
        <KpiCard
          label="Avg client health"
          value={`${avgHealth}/100`}
          delta={avgHealthTone === "success" ? "Healthy" : avgHealthTone === "warning" ? "Watch" : "At risk"}
          deltaTone={avgHealthTone}
          icon={HeartPulse}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <SectionCard
          title="MRR trajectory"
          description="Recurring revenue from managed client workspaces · last 6 months (₹)"
          className="lg:col-span-3"
        >
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={chartData} margin={{ top: 12, right: 12, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis dataKey="month" stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis
                stroke="var(--muted-foreground)"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => `₹${(v / 1000).toFixed(0)}k`}
              />
              <Tooltip
                contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
                formatter={(v: number) => [`₹${v.toLocaleString("en-IN")}`, "MRR"]}
                cursor={{ fill: "var(--muted)", opacity: 0.4 }}
              />
              <Bar dataKey="mrr" radius={[6, 6, 0, 0]}>
                {chartData.map((_, i) => (
                  <Cell key={i} fill={i === chartData.length - 1 ? "var(--chart-2)" : "var(--chart-1)"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </SectionCard>

        <SectionCard
          title="Commission ledger"
          description="Monthly commission recognised · 20% of client MRR (first 12 months)"
          className="lg:col-span-2"
          bodyClassName="p-0"
        >
          <div className="max-h-72 overflow-y-auto scroll-slim">
            <Table>
              <TableHeader className="sticky top-0 bg-card">
                <TableRow>
                  <TableHead>Month</TableHead>
                  <TableHead className="text-right">MRR</TableHead>
                  <TableHead className="text-right">Commission</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {MRR_TRAJECTORY.map((m, i) => {
                  const commission = Math.round((m.mrr * 20) / 100);
                  return (
                    <TableRow key={m.month}>
                      <TableCell className="text-sm font-medium">{m.month} 2026</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(m.mrr)}</TableCell>
                      <TableCell className="text-right text-sm tnum font-medium text-success">
                        {formatINR(commission)}
                      </TableCell>
                    </TableRow>
                  );
                })}
                <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
                  <TableCell>YTD total</TableCell>
                  <TableCell className="text-right text-sm tnum">{formatINR(MRR_TRAJECTORY.reduce((s, m) => s + m.mrr, 0))}</TableCell>
                  <TableCell className="text-right text-sm tnum text-success">
                    {formatINR(MRR_TRAJECTORY.reduce((s, m) => s + Math.round((m.mrr * 20) / 100), 0))}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </SectionCard>
      </div>

      <SectionCard
        title="Top clients by revenue"
        description="Highest MRR contributors across your book"
        bodyClassName="p-0"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Client</TableHead>
              <TableHead>Location</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead className="text-right">MRR</TableHead>
              <TableHead className="text-right">Est. annual</TableHead>
              <TableHead className="text-right">Commission / mo</TableHead>
              <TableHead>Health</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {topClients.map((c) => {
              const commission = Math.round((c.mrr * 20) / 100);
              return (
                <TableRow key={c.id}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <div className="flex h-7 w-7 items-center justify-center rounded-md bg-muted text-[10px] font-semibold text-muted-foreground">
                        {c.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <p className="text-sm font-medium leading-tight">{c.name}</p>
                        <p className="font-mono text-[10px] text-muted-foreground">{c.gstin}</p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {c.city}, {c.stateCode}
                  </TableCell>
                  <TableCell>{planPill(c.plan)}</TableCell>
                  <TableCell className="text-right text-sm tnum font-medium">{formatINR(c.mrr)}</TableCell>
                  <TableCell className="text-right text-xs tnum text-muted-foreground">
                    {formatINRShort(c.mrr * 12)}
                  </TableCell>
                  <TableCell className="text-right text-sm tnum text-success">{formatINR(commission)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${c.health === "green" ? "bg-success" : c.health === "amber" ? "bg-warning" : "bg-destructive"}`} />
                      <span className="text-xs text-muted-foreground">{c.healthScore}/100</span>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </SectionCard>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Clients tab — table + side sheet detail
// ---------------------------------------------------------------------------

function ClientsTab() {
  const [openId, setOpenId] = useState<string | null>(null);
  const active = CLIENTS.find((c) => c.id === openId) ?? null;

  return (
    <SectionCard
      title="Client workspaces"
      description="All businesses you manage — click a row for full detail"
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Client</TableHead>
              <TableHead>GSTIN</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead className="text-right">MRR</TableHead>
              <TableHead>Health</TableHead>
              <TableHead>Last activity</TableHead>
              <TableHead>Filing</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {CLIENTS.map((c) => (
              <TableRow
                key={c.id}
                onClick={() => setOpenId(c.id)}
                className="cursor-pointer hover:bg-accent/40"
              >
                <TableCell>
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-md bg-muted text-[11px] font-semibold text-muted-foreground">
                      {c.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <p className="text-sm font-medium leading-tight">{c.name}</p>
                      <p className="text-[10px] text-muted-foreground">
                        {c.city}, {c.state}
                      </p>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs">{c.gstin}</TableCell>
                <TableCell>{planPill(c.plan)}</TableCell>
                <TableCell className="text-right text-sm tnum font-medium">{formatINR(c.mrr)}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        c.health === "green" ? "bg-success" : c.health === "amber" ? "bg-warning" : "bg-destructive"
                      }`}
                    />
                    <span className="text-xs">{healthLabel(c.health)}</span>
                    <span className="text-[10px] text-muted-foreground tnum">{c.healthScore}</span>
                  </div>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">{formatDateTime(c.lastActivity)}</TableCell>
                <TableCell>{filingStatusBadge(c.filingStatus)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Sheet open={!!active} onOpenChange={(o) => !o && setOpenId(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          {active && <ClientDetail client={active} />}
        </SheetContent>
      </Sheet>
    </SectionCard>
  );
}

function ClientDetail({ client }: { client: ClientWorkspace }) {
  const commission = Math.round((client.mrr * 20) / 100);
  const monthsActive = Math.max(
    1,
    Math.round(
      (new Date("2026-10-31").getTime() - new Date(client.onboardedAt).getTime()) /
        (86_400_000 * 30),
    ),
  );
  return (
    <div className="flex h-full flex-col">
      <SheetHeader className="border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Building2 className="h-6 w-6" />
          </div>
          <div>
            <SheetTitle className="text-base">{client.name}</SheetTitle>
            <SheetDescription className="flex items-center gap-2">
              <span>{client.city}, {client.state}</span>
              <span>·</span>
              {planPill(client.plan)}
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {/* Identity */}
        <div className="grid grid-cols-2 gap-3 text-sm">
          <DetailRow icon={ShieldCheck} label="GSTIN" value={<span className="font-mono">{client.gstin}</span>} />
          <DetailRow icon={MapPin} label="State code" value={client.stateCode} />
          <DetailRow icon={Briefcase} label="Onboarded" value={`${formatDate(client.onboardedAt)} · ${monthsActive} mo`} />
          <DetailRow icon={Clock} label="Last activity" value={formatDateTime(client.lastActivity)} />
          <DetailRow icon={Users} label="Contact" value={client.contactName} />
          <DetailRow icon={Phone} label="Phone" value={client.contactPhone} />
          <DetailRow icon={Mail} label="Email" value={client.contactEmail} />
          <DetailRow icon={FileClock} label="Next filing due" value={formatDate(client.nextFilingDue)} />
        </div>

        {/* Financial snapshot */}
        <div className="rounded-lg border border-border bg-muted/30 p-3">
          <p className="mb-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            Financial snapshot · Oct 2026
          </p>
          <div className="grid grid-cols-2 gap-3">
            <MiniStat label="MRR" value={formatINR(client.mrr)} />
            <MiniStat label="Commission / mo" value={formatINR(commission)} tone="success" />
            <MiniStat label="Monthly turnover" value={formatINRShort(client.monthlyTurnover)} />
            <MiniStat label="Open receivable" value={formatINR(client.openReceivable)} tone="warning" />
            <MiniStat label="Invoices (month)" value={String(client.invoicesThisMonth)} />
            <MiniStat label="Filing status" value={filingStatusLabel(client.filingStatus)} />
          </div>
        </div>

        {/* Health */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              Client health score
            </p>
            <span className="text-xs font-medium tnum">{client.healthScore}/100</span>
          </div>
          <Progress value={client.healthScore} className="h-2" />
          <div className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Books last reconciled 28 Oct</span>
            <span>GSTR-1 filed through Sep 2026</span>
          </div>
        </div>

        {/* Quick actions */}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" size="sm">
            <FileClock className="h-3.5 w-3.5" />
            File GSTR-1
          </Button>
          <Button variant="outline" size="sm">
            <Download className="h-3.5 w-3.5" />
            Export ledger
          </Button>
          <Button variant="outline" size="sm">
            <Wallet className="h-3.5 w-3.5" />
            Reconcile
          </Button>
          <Button variant="outline" size="sm">
            <Users className="h-3.5 w-3.5" />
            Reassign
          </Button>
        </div>
      </div>
    </div>
  );
}

function DetailRow({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2">
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="truncate text-sm">{value}</p>
      </div>
    </div>
  );
}

function MiniStat({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: React.ReactNode;
  tone?: "neutral" | "success" | "warning" | "danger";
}) {
  const toneCls =
    tone === "success"
      ? "text-success"
      : tone === "warning"
      ? "text-warning-foreground"
      : tone === "danger"
      ? "text-destructive"
      : "text-foreground";
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`text-sm font-semibold tnum ${toneCls}`}>{value}</p>
    </div>
  );
}

function filingStatusLabel(s: FilingStatus): string {
  switch (s) {
    case "filed":
      return "Filed";
    case "in_progress":
      return "In progress";
    case "pending":
      return "Pending";
    case "overdue":
      return "Overdue";
  }
}

// ---------------------------------------------------------------------------
// Referrals tab
// ---------------------------------------------------------------------------

function ReferralsTab() {
  const partner = useStore((s) => s.partner);
  const { toast } = useToast();
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const signupLink = `https://finos.in/join/${partner.code}`;

  const copy = async (text: string, which: "code" | "link") => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // clipboard may be unavailable in sandbox; toast still fires for UX
    }
    if (which === "code") {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } else {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    }
    toast({ title: "Copied to clipboard", description: text });
  };

  const lifetimeCommission = COMMISSION_HISTORY.reduce((s, m) => s + m.commission, 0) * 100;
  const pipelineMrr = REFERRAL_LEADS.reduce((s, r) => s + r.estMrr, 0);
  const pipelineCommission = Math.round((pipelineMrr * partner.commissionRatePct) / 100);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Referral code card */}
        <SectionCard
          title="Your referral code"
          description="Share this code or link — every client who signs up earns you commission"
        >
          <div className="space-y-4">
            <div className="rounded-lg border border-dashed border-primary/40 bg-primary/5 p-4">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Referral code
              </p>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="font-mono text-2xl font-bold tracking-tight text-foreground">
                  {partner.code}
                </span>
                <Button variant="outline" size="sm" onClick={() => copy(partner.code, "code")}>
                  {copiedCode ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedCode ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>

            <div className="rounded-lg border border-border p-4">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Sign-up link
              </p>
              <div className="mt-1 flex items-center justify-between gap-2">
                <code className="truncate text-sm text-foreground">{signupLink}</code>
                <Button variant="outline" size="sm" onClick={() => copy(signupLink, "link")}>
                  {copiedLink ? <Check className="h-3.5 w-3.5 text-success" /> : <Link2 className="h-3.5 w-3.5" />}
                  {copiedLink ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <ReferralStat label="Commission rate" value={`${partner.commissionRatePct}%`} />
              <ReferralStat label="Earns for" value="12 mo" />
              <ReferralStat label="Tier" value={partner.tier} />
            </div>
          </div>
        </SectionCard>

        {/* Earnings summary */}
        <SectionCard
          title="Commission earnings"
          description="Lifetime vs current pipeline"
        >
          <div className="space-y-3">
            <div className="rounded-lg border border-success/30 bg-success/5 p-4">
              <div className="flex items-center gap-2">
                <Gift className="h-4 w-4 text-success" />
                <p className="text-xs font-medium uppercase tracking-wide text-success">
                  Lifetime commission earned
                </p>
              </div>
              <p className="mt-1 text-3xl font-bold tracking-tight tnum text-foreground">
                {formatINR(lifetimeCommission)}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Across {CLIENTS.length} active clients · {COMMISSION_HISTORY.length} months recognised
              </p>
            </div>

            <div className="rounded-lg border border-info/30 bg-info/5 p-4">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-info" />
                <p className="text-xs font-medium uppercase tracking-wide text-info">
                  Pipeline from {REFERRAL_LEADS.length} pending referrals
                </p>
              </div>
              <div className="mt-1 flex items-baseline gap-3">
                <p className="text-2xl font-bold tracking-tight tnum text-foreground">
                  {formatINR(pipelineCommission)}
                </p>
                <p className="text-xs text-muted-foreground">
                  / mo once onboarded · on {formatINRShort(pipelineMrr)} est. MRR
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
              <strong className="text-foreground">How it works:</strong> when a business signs up via your
              link, your partner code is stamped on their workspace. You earn{" "}
              {partner.commissionRatePct}% of their paid MRR for the first 12 months, paid out monthly to
              your registered bank account.
            </div>
          </div>
        </SectionCard>
      </div>

      <SectionCard
        title="Pending referrals"
        description="Leads who signed up via your link but haven't completed onboarding"
        bodyClassName="p-0"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Business</TableHead>
              <TableHead>Contact</TableHead>
              <TableHead>Location</TableHead>
              <TableHead>Applied</TableHead>
              <TableHead className="text-right">Est. MRR</TableHead>
              <TableHead className="text-right">Est. comm / mo</TableHead>
              <TableHead>Stage</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {REFERRAL_LEADS.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="text-sm font-medium">{r.businessName}</TableCell>
                <TableCell className="text-sm">
                  <p className="leading-tight">{r.contactName}</p>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">{r.city}, {r.state}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{formatDate(r.appliedAt)}</TableCell>
                <TableCell className="text-right text-sm tnum">{formatINR(r.estMrr)}</TableCell>
                <TableCell className="text-right text-sm tnum text-success">
                  {formatINR(Math.round((r.estMrr * 20) / 100))}
                </TableCell>
                <TableCell>
                  <Pill tone="warning">{r.stage}</Pill>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </SectionCard>
    </div>
  );
}

function ReferralStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-muted/30 px-2 py-1.5">
      <p className="text-[9px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="text-sm font-semibold">{value}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Team tab
// ---------------------------------------------------------------------------

function TeamTab() {
  return (
    <div className="space-y-4">
      <SectionCard
        title="Team members"
        description={`${TEAM.length} seats · ${TEAM.length} active · owner can invite more`}
        bodyClassName="p-0"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Member</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Permissions</TableHead>
              <TableHead className="text-right">Clients</TableHead>
              <TableHead>Last login</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {TEAM.map((m) => (
              <TableRow key={m.id}>
                <TableCell>
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                      {m.initials}
                    </div>
                    <div>
                      <p className="text-sm font-medium leading-tight">{m.name}</p>
                      <p className="text-[10px] text-muted-foreground">{m.email}</p>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <Pill
                    tone={m.role === "Owner" ? "warning" : m.role === "Senior Accountant" ? "success" : "info"}
                  >
                    {m.role}
                  </Pill>
                </TableCell>
                <TableCell>
                  <div className="flex max-w-md flex-wrap gap-1">
                    {m.permissions.map((p) => (
                      <span
                        key={p}
                        className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
                      >
                        {p}
                      </span>
                    ))}
                  </div>
                </TableCell>
                <TableCell className="text-right text-sm tnum">{m.activeClients}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{formatDateTime(m.lastLogin)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard title="Owner controls">
          <div className="space-y-2 text-sm">
            <ControlRow icon={UserCog} label="Manage seats" value={`${TEAM.length} / 10 used`} />
            <ControlRow icon={ShieldCheck} label="2FA enforcement" value="Owner + Senior" />
            <ControlRow icon={Clock} label="Session timeout" value="60 min idle" />
            <ControlRow icon={Briefcase} label="Audit log retention" value="7 years" />
          </div>
        </SectionCard>
        <SectionCard title="Role matrix">
          <div className="space-y-2 text-sm">
            <RoleMatrixRow role="Owner" scope="All clients · billing · team" />
            <RoleMatrixRow role="Senior" scope="GST · reports · 5 clients" />
            <RoleMatrixRow role="Junior" scope="Entry · receipts · 3 clients" />
          </div>
        </SectionCard>
        <SectionCard title="Pending invites">
          <div className="flex h-full flex-col items-center justify-center gap-2 py-6 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Mail className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium">No pending invites</p>
            <p className="text-xs text-muted-foreground">Invite a junior accountant to grow your team.</p>
            <Button variant="outline" size="sm" className="mt-1">
              <Mail className="h-3.5 w-3.5" />
              Invite member
            </Button>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}

function ControlRow({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="flex items-center gap-2 text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </span>
      <span className="text-xs font-medium">{value}</span>
    </div>
  );
}

function RoleMatrixRow({ role, scope }: { role: string; scope: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border pb-2 last:border-0 last:pb-0">
      <span className="text-sm font-medium">{role}</span>
      <span className="text-right text-xs text-muted-foreground">{scope}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bulk export tab
// ---------------------------------------------------------------------------

function BulkExportTab() {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(CLIENTS.map((c) => c.id)));
  const [from, setFrom] = useState("2026-10-01");
  const [to, setTo] = useState("2026-10-31");
  const [format, setFormat] = useState<ExportFormat>("gstr1");
  const [phase, setPhase] = useState<"idle" | "running" | "done">("idle");
  const [progress, setProgress] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = selected.size === CLIENTS.length;
  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(CLIENTS.map((c) => c.id)));
  };

  const generate = () => {
    if (selected.size === 0) {
      toast({ title: "Select at least one client", variant: "destructive" });
      return;
    }
    if (from > to) {
      toast({ title: "Date range is invalid", variant: "destructive" });
      return;
    }
    setPhase("running");
    setProgress(0);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setProgress((p) => {
        const next = Math.min(100, p + Math.random() * 14 + 6);
        if (next >= 100) {
          if (timerRef.current) clearInterval(timerRef.current);
          setPhase("done");
          toast({
            title: "Export ready",
            description: `${selected.size} client${selected.size === 1 ? "" : "s"} · ${formatLabel(format)}`,
          });
          return 100;
        }
        return next;
      });
    }, 280);
  };

  const reset = () => {
    setPhase("idle");
    setProgress(0);
  };

  const selectedClients = CLIENTS.filter((c) => selected.has(c.id));
  const totalInvoices = selectedClients.reduce((s, c) => s + c.invoicesThisMonth, 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        {/* Configurator */}
        <SectionCard
          title="Export configuration"
          description="Generate a single archive with all selected clients' returns"
          className="lg:col-span-2"
        >
          <div className="space-y-4">
            {/* Client selection */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Clients ({selected.size}/{CLIENTS.length} selected)
                </p>
                <Button variant="ghost" size="sm" onClick={toggleAll} className="h-7 text-xs">
                  {allSelected ? "Clear all" : "Select all"}
                </Button>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {CLIENTS.map((c) => {
                  const checked = selected.has(c.id);
                  return (
                    <label
                      key={c.id}
                      className={`flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 transition-colors ${
                        checked
                          ? "border-primary/40 bg-primary/5"
                          : "border-border hover:bg-accent/40"
                      }`}
                    >
                      <Checkbox checked={checked} onCheckedChange={() => toggle(c.id)} />
                      <div className="flex-1 min-w-0">
                        <p className="truncate text-sm font-medium leading-tight">{c.name}</p>
                        <p className="font-mono text-[10px] text-muted-foreground">{c.gstin}</p>
                      </div>
                      <span className="text-[10px] text-muted-foreground">{c.city}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Date range */}
            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Return period
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-auto" />
                <span className="text-muted-foreground">→</span>
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-auto" />
                <Pill tone="neutral">{monthsBetween(from, to)} month(s)</Pill>
              </div>
            </div>

            {/* Format */}
            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Export format
              </p>
              <RadioGroup
                value={format}
                onValueChange={(v) => setFormat(v as ExportFormat)}
                className="grid gap-2 sm:grid-cols-3"
              >
                {EXPORT_FORMATS.map((f) => {
                  const Icon = f.icon;
                  return (
                    <label
                      key={f.value}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-3 transition-colors ${
                        format === f.value
                          ? "border-primary/40 bg-primary/5"
                          : "border-border hover:bg-accent/40"
                      }`}
                    >
                      <RadioGroupItem value={f.value} className="mt-0.5" />
                      <div className="flex-1">
                        <div className="flex items-center gap-1.5">
                          <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                          <span className="text-sm font-medium">{f.label}</span>
                        </div>
                        <p className="mt-0.5 text-[10px] leading-tight text-muted-foreground">
                          {f.description}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </RadioGroup>
            </div>

            {/* Generate / progress */}
            {phase === "idle" && (
              <Button onClick={generate} className="w-full sm:w-auto">
                <FileArchive className="h-4 w-4" />
                Generate archive ({selected.size})
              </Button>
            )}

            {phase === "running" && (
              <div className="rounded-lg border border-border bg-muted/30 p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <Loader2 className="h-4 w-4 animate-spin text-primary" />
                    Generating archive…
                  </span>
                  <span className="tnum text-xs text-muted-foreground">{Math.round(progress)}%</span>
                </div>
                <Progress value={progress} className="h-2" />
                <p className="mt-2 text-[10px] text-muted-foreground">
                  Compiling {formatLabel(format)} for {selected.size} client
                  {selected.size === 1 ? "" : "s"} · {totalInvoices} invoices in range
                </p>
              </div>
            )}

            {phase === "done" && (
              <div className="rounded-lg border border-success/30 bg-success/5 p-4">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 text-success" />
                  <div className="flex-1">
                    <p className="text-sm font-medium text-foreground">Archive ready</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      <span className="font-mono">finos-export-{from}-to-{to}.zip</span> ·{" "}
                      {selected.size} clients · {formatLabel(format)} · {(0.4 * selected.size).toFixed(1)} MB
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button size="sm">
                        <Download className="h-3.5 w-3.5" />
                        Download .zip
                      </Button>
                      <Button variant="outline" size="sm" onClick={reset}>
                        Generate another
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </SectionCard>

        {/* Summary side panel */}
        <SectionCard title="Export summary" description="What will be included">
          <div className="space-y-3 text-sm">
            <SummaryRow label="Clients" value={String(selected.size)} />
            <SummaryRow label="Format" value={formatLabel(format)} />
            <SummaryRow label="Period" value={`${formatDate(from)} → ${formatDate(to)}`} />
            <SummaryRow label="Months" value={String(monthsBetween(from, to))} />
            <SummaryRow label="Est. invoices" value={String(totalInvoices)} />
            <SummaryRow
              label="Est. size"
              value={`${(0.4 * selected.size).toFixed(1)} MB`}
            />
            <div className="mt-3 rounded-md border border-border bg-muted/30 p-3 text-[10px] text-muted-foreground">
              <ShieldCheck className="mr-1 inline h-3 w-3" />
              Generated server-side with row-level security. Each client's data
              is sealed in its own folder within the zip and signed with the
              partner's GSP credentials.
            </div>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}

function formatLabel(f: ExportFormat): string {
  return EXPORT_FORMATS.find((x) => x.value === f)?.label ?? f;
}

function monthsBetween(from: string, to: string): number {
  if (!from || !to || from > to) return 0;
  const a = new Date(from + "T00:00:00");
  const b = new Date(to + "T00:00:00");
  return Math.max(
    1,
    (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + 1,
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-sm font-medium">{value}</span>
    </div>
  );
}
