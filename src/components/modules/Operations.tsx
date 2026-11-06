"use client";

import { useStore } from "@/lib/store";
import { SectionCard, StatusBadge, Pill } from "@/components/fui";
import { formatDateTime } from "@/lib/money";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Activity,
  ShieldCheck,
  Database,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Settings2,
  Webhook,
  Upload,
  FileDown,
} from "lucide-react";

export function Operations() {
  const state = useStore();

  // Mock jobs, audit log, and alerts based on real data
  const jobs = [
    { id: "job_1", name: "PDF render · INV-2627-0009", type: "pdf", status: "running" as const, started: "2026-10-31T10:42:00", progress: 60 },
    { id: "job_2", name: "Bank statement import · HDFC 28-31 Oct", type: "import", status: "pending" as const, started: null, progress: 0 },
    { id: "job_3", name: "Settlement poll · Razorpay", type: "poll", status: "completed" as const, started: "2026-10-31T09:30:00", progress: 100 },
    { id: "job_4", name: "End-of-day reconciliation", type: "recon", status: "completed" as const, started: "2026-10-31T08:00:00", progress: 100 },
    { id: "job_5", name: "GSTR-1 workpaper build", type: "report", status: "completed" as const, started: "2026-10-31T07:15:00", progress: 100 },
  ];

  const alerts = [
    { id: "a1", level: "warning" as const, message: "Bank statement for 28-31 Oct not yet imported", time: "2026-10-31T11:00:00" },
    { id: "a2", level: "info" as const, message: "Webhook signature rotation due in 14 days", time: "2026-10-30T15:00:00" },
    { id: "a3", level: "danger" as const, message: "1 overdue invoice requires follow-up", time: "2026-10-31T08:00:00" },
  ];

  // Audit log from recent journals
  const auditLog = [...state.journals]
    .sort((a, b) => b.postedAt.localeCompare(a.postedAt))
    .slice(0, 12)
    .map((j) => ({
      id: j.id,
      actor: "Rahul Anand",
      action: j.source,
      target: j.number,
      time: j.postedAt,
      correlation: "trc_" + j.id.slice(-6),
    }));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Operations</h1>
        <p className="text-sm text-muted-foreground">
          Jobs, audit trail, integrations and platform health. All actions are append-only for runtime roles.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatusTile label="Service health" value="Healthy" tone="success" icon={Activity} />
        <StatusTile label="Background jobs" value={`${jobs.filter((j) => j.status === "running").length} running`} tone="info" icon={Clock} />
        <StatusTile label="Alerts" value={`${alerts.length} active`} tone="warning" icon={AlertTriangle} />
        <StatusTile label="Database" value="In sync" tone="success" icon={Database} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard
          title="Background jobs"
          description="PostgreSQL-backed queue with leases and retry limits"
          className="lg:col-span-2"
          bodyClassName="p-0"
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Job</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Started</TableHead>
                <TableHead>Progress</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.map((j) => (
                <TableRow key={j.id}>
                  <TableCell className="text-sm font-medium">{j.name}</TableCell>
                  <TableCell>
                    <Pill tone="neutral">{j.type}</Pill>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {j.started ? formatDateTime(j.started) : "—"}
                  </TableCell>
                  <TableCell className="w-32">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{ width: `${j.progress}%` }}
                        />
                      </div>
                      <span className="tnum text-[10px] text-muted-foreground">{j.progress}%</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={j.status === "running" ? "pending" : j.status === "completed" ? "verified" : "pending"} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>

        <SectionCard title="Alerts" description="Operational notifications">
          <div className="space-y-2">
            {alerts.map((a) => (
              <div
                key={a.id}
                className={`rounded-md border p-3 text-sm ${
                  a.level === "danger"
                    ? "border-destructive/20 bg-destructive/5"
                    : a.level === "warning"
                    ? "border-warning/30 bg-warning/5"
                    : "border-info/20 bg-info/5"
                }`}
              >
                <div className="flex items-start gap-2">
                  {a.level === "danger" ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                  ) : a.level === "warning" ? (
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 text-warning-foreground" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-info" />
                  )}
                  <div className="flex-1">
                    <p className="text-foreground">{a.message}</p>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">{formatDateTime(a.time)}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard
          title="Audit log"
          description="Append-only · actor · business · action · target · reason · timestamp · correlation"
          className="lg:col-span-2"
          bodyClassName="p-0"
        >
          <div className="max-h-96 overflow-y-auto scroll-slim">
            <Table>
              <TableHeader className="sticky top-0 bg-card">
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Target</TableHead>
                  <TableHead>Correlation</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {auditLog.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="text-xs text-muted-foreground">{formatDateTime(e.time)}</TableCell>
                    <TableCell className="text-sm">{e.actor}</TableCell>
                    <TableCell>
                      <Pill tone="neutral">{e.action}</Pill>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{e.target}</TableCell>
                    <TableCell className="font-mono text-[10px] text-muted-foreground">{e.correlation}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </SectionCard>

        <SectionCard title="Integrations" description="Connected providers and services">
          <div className="space-y-3">
            <IntegrationRow
              name="Razorpay"
              description="Collections + settlement polling"
              status="connected"
              icon={Webhook}
            />
            <IntegrationRow
              name="HDFC Bank"
              description="Statement import (CSV/MT940)"
              status="connected"
              icon={Upload}
            />
            <IntegrationRow
              name="Tally XML"
              description="Migration import (v1.0)"
              status="connected"
              icon={FileDown}
            />
            <IntegrationRow
              name="IRP / GSP"
              description="E-invoicing (when applicable)"
              status="pending"
              icon={ShieldCheck}
            />
          </div>
        </SectionCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Security</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <SecurityRow label="Tenant isolation (RLS)" value="Enforced" tone="success" />
            <SecurityRow label="MFA for privileged users" value="Owner enrolled" tone="success" />
            <SecurityRow label="Audit records" value="Append-only" tone="success" />
            <SecurityRow label="Backup (PITR)" value="Last: 31 Oct 09:00" tone="success" />
            <SecurityRow label="Webhook signature" value="Validating" tone="success" />
            <SecurityRow label="India region" value="Mumbai (ap-south-1)" tone="success" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Period control</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Current period</span>
              <span className="font-medium">October 2026</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Status</span>
              <Pill tone="warning">Open</Pill>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Soft close target</span>
              <span className="font-medium">5 Nov 2026</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Hard close target</span>
              <span className="font-medium">20 Nov 2026 (with GSTR-3B)</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Reopen requires</span>
              <span className="text-xs">Specific permission + reason + audit</span>
            </div>
            <div className="mt-3 flex gap-2">
              <Button variant="outline" size="sm" className="flex-1">
                <Settings2 className="h-3.5 w-3.5" />
                Soft close
              </Button>
              <Button variant="outline" size="sm" className="flex-1">
                Lock period
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function StatusTile({
  label,
  value,
  tone,
  icon: Icon,
}: {
  label: string;
  value: string;
  tone: "success" | "warning" | "danger" | "info";
  icon: React.ComponentType<{ className?: string }>;
}) {
  const toneCls: Record<string, string> = {
    success: "text-success bg-success/10",
    warning: "text-warning-foreground bg-warning/15",
    danger: "text-destructive bg-destructive/10",
    info: "text-info bg-info/10",
  };
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
          <p className="mt-1 text-lg font-semibold">{value}</p>
        </div>
        <div className={`flex h-9 w-9 items-center justify-center rounded-lg ${toneCls[tone]}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </div>
  );
}

function IntegrationRow({
  name,
  description,
  status,
  icon: Icon,
}: {
  name: string;
  description: string;
  status: "connected" | "pending";
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border p-3">
      <div className="flex h-9 w-9 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Icon className="h-4 w-4" />
      </div>
      <div className="flex-1">
        <p className="text-sm font-medium">{name}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Pill tone={status === "connected" ? "success" : "warning"}>
        {status === "connected" ? "Connected" : "Pending"}
      </Pill>
    </div>
  );
}

function SecurityRow({ label, value, tone }: { label: string; value: string; tone: "success" | "warning" }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <Pill tone={tone}>{value}</Pill>
    </div>
  );
}
