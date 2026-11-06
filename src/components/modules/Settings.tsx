"use client";

import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import type {
  CustomField,
  CustomFieldEntity,
  CustomFieldType,
  InvoiceTemplate,
  SettingsState,
} from "@/lib/store";
import type { Business } from "@/lib/types";
import { SectionCard, Pill } from "@/components/fui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  Building2,
  Palette,
  ListPlus,
  Globe,
  ShieldCheck,
  Lock,
  Plus,
  Pencil,
  Trash2,
  Save,
  RotateCcw,
  Info,
  Check,
} from "lucide-react";

// ---------- shared helpers ----------

const ACCENT_SWATCHES: { name: string; value: string }[] = [
  { name: "Teal", value: "#0d9488" },
  { name: "Emerald", value: "#059669" },
  { name: "Deep teal", value: "#0f766e" },
  { name: "Slate", value: "#475569" },
  { name: "Mist", value: "#64748b" },
];

function isEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Two-column form row: label + hint on the left, control on the right. */
function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[200px_1fr] sm:items-center sm:gap-4">
      <div className="space-y-0.5">
        <Label htmlFor={htmlFor} className="text-sm font-medium text-foreground">
          {label}
        </Label>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div>{children}</div>
    </div>
  );
}

function SaveBar({
  dirty,
  onSave,
  onReset,
}: {
  dirty: boolean;
  onSave: () => void;
  onReset: () => void;
}) {
  return (
    <div className="sticky bottom-0 z-10 mt-4 flex items-center justify-between gap-2 rounded-lg border border-border bg-card/95 px-4 py-3 shadow-sm backdrop-blur">
      <p className="text-xs text-muted-foreground">
        {dirty ? "You have unsaved changes" : "All changes saved"}
      </p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={onReset}
          disabled={!dirty}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset
        </Button>
        <Button size="sm" onClick={onSave} disabled={!dirty}>
          <Save className="h-3.5 w-3.5" />
          Save changes
        </Button>
      </div>
    </div>
  );
}

// ---------- main component ----------

export function Settings() {
  const [tab, setTab] = useState("profile");

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">
          Settings &amp; customization
        </h1>
        <p className="text-sm text-muted-foreground">
          Configure your business profile, invoice template, custom fields,
          localization, compliance and security.
        </p>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="profile">
            <Building2 className="h-3.5 w-3.5" />
            Business profile
          </TabsTrigger>
          <TabsTrigger value="template">
            <Palette className="h-3.5 w-3.5" />
            Invoice template
          </TabsTrigger>
          <TabsTrigger value="fields">
            <ListPlus className="h-3.5 w-3.5" />
            Custom fields
          </TabsTrigger>
          <TabsTrigger value="locale">
            <Globe className="h-3.5 w-3.5" />
            Localization &amp; UX
          </TabsTrigger>
          <TabsTrigger value="compliance">
            <ShieldCheck className="h-3.5 w-3.5" />
            Compliance
          </TabsTrigger>
          <TabsTrigger value="audit">
            <Lock className="h-3.5 w-3.5" />
            Audit &amp; security
          </TabsTrigger>
        </TabsList>

        <TabsContent value="profile" className="mt-4">
          <BusinessProfileTab />
        </TabsContent>
        <TabsContent value="template" className="mt-4">
          <InvoiceTemplateTab />
        </TabsContent>
        <TabsContent value="fields" className="mt-4">
          <CustomFieldsTab />
        </TabsContent>
        <TabsContent value="locale" className="mt-4">
          <LocalizationTab />
        </TabsContent>
        <TabsContent value="compliance" className="mt-4">
          <ComplianceTab />
        </TabsContent>
        <TabsContent value="audit" className="mt-4">
          <AuditSecurityTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ====================== Business profile ======================

function BusinessProfileTab() {
  const business = useStore((s) => s.business);
  const updateBusiness = useStore((s) => s.updateBusiness);
  const { toast } = useToast();

  const [draft, setDraft] = useState<Business>(business);
  useEffect(() => setDraft(business), [business]);

  const dirty = !isEqual(draft, business);

  function save() {
    updateBusiness(draft);
    toast({ title: "Business profile saved" });
  }
  function reset() {
    setDraft(business);
  }

  function set<K extends keyof Business>(key: K, value: Business[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Business profile"
        description="Legal identity and tax details shown on invoices, reports and filings."
      >
        <div className="space-y-4">
          <Field label="Business name" htmlFor="biz-name">
            <Input
              id="biz-name"
              value={draft.name}
              onChange={(e) => set("name", e.target.value)}
            />
          </Field>
          <Field label="Legal name" htmlFor="biz-legal">
            <Input
              id="biz-legal"
              value={draft.legalName}
              onChange={(e) => set("legalName", e.target.value)}
            />
          </Field>
          <Field
            label="GSTIN"
            htmlFor="biz-gstin"
            hint="15-character GST identification number."
          >
            <Input
              id="biz-gstin"
              value={draft.gstin}
              onChange={(e) =>
                set("gstin", e.target.value.toUpperCase().slice(0, 15))
              }
              className="font-mono"
              maxLength={15}
            />
          </Field>
          <Field label="City" htmlFor="biz-city">
            <Input
              id="biz-city"
              value={draft.city}
              onChange={(e) => set("city", e.target.value)}
            />
          </Field>
          <Field label="State" htmlFor="biz-state">
            <Input
              id="biz-state"
              value={draft.state}
              onChange={(e) => set("state", e.target.value)}
            />
          </Field>
          <Field
            label="Place of supply"
            htmlFor="biz-pos"
            hint="State code as used for GST. e.g. 27-Maharashtra."
          >
            <Input
              id="biz-pos"
              value={draft.placeOfSupply}
              onChange={(e) => set("placeOfSupply", e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label="Financial year" htmlFor="biz-fy">
            <Input
              id="biz-fy"
              value={draft.fy}
              onChange={(e) => set("fy", e.target.value)}
            />
          </Field>
          <Field
            label="Currency"
            hint="finOS is INR-only in this build."
          >
            <Select value={draft.currency} disabled>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="INR">INR — Indian Rupee</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>
      </SectionCard>

      <SaveBar dirty={dirty} onSave={save} onReset={reset} />
    </div>
  );
}

// ====================== Invoice template ======================

function InvoiceTemplateTab() {
  const template = useStore((s) => s.invoiceTemplate);
  const update = useStore((s) => s.updateInvoiceTemplate);
  const { toast } = useToast();

  const [draft, setDraft] = useState<InvoiceTemplate>(template);
  useEffect(() => setDraft(template), [template]);

  const dirty = !isEqual(draft, template);

  function save() {
    update(draft);
    toast({ title: "Invoice template saved" });
  }
  function reset() {
    setDraft(template);
  }

  function set<K extends keyof InvoiceTemplate>(
    key: K,
    value: InvoiceTemplate[K],
  ) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Invoice template"
        description="Defaults applied to every new invoice. A live preview reflects your choices."
      >
        <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
          <div className="space-y-4">
            <Field label="Accent color" hint="Used for headers and totals.">
              <div className="flex flex-wrap items-center gap-2">
                {ACCENT_SWATCHES.map((s) => {
                  const active = draft.accentColor.toLowerCase() === s.value.toLowerCase();
                  return (
                    <button
                      key={s.value}
                      type="button"
                      onClick={() => set("accentColor", s.value)}
                      title={s.name}
                      className={cn(
                        "flex h-9 w-9 items-center justify-center rounded-full border-2 transition",
                        active
                          ? "border-foreground"
                          : "border-transparent hover:border-border",
                      )}
                      style={{ backgroundColor: s.value }}
                    >
                      {active && (
                        <Check className="h-4 w-4 text-white drop-shadow" />
                      )}
                    </button>
                  );
                })}
                <Input
                  type="color"
                  value={draft.accentColor}
                  onChange={(e) => set("accentColor", e.target.value)}
                  className="h-9 w-12 cursor-pointer border border-border p-1"
                  aria-label="Custom accent color"
                />
              </div>
            </Field>

            <Field label="Font" htmlFor="tpl-font">
              <Select
                value={draft.font}
                onValueChange={(v) => set("font", v as InvoiceTemplate["font"])}
              >
                <SelectTrigger id="tpl-font" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Inter">Inter</SelectItem>
                  <SelectItem value="Roboto">Roboto</SelectItem>
                  <SelectItem value="System">System UI</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <ToggleRow
              label="Show logo"
              description="Render the business logo in the header."
              checked={draft.showLogo}
              onCheckedChange={(v) => set("showLogo", v)}
            />
            <ToggleRow
              label="Show QR code"
              description="Embed a UPI QR for quick collection on the invoice."
              checked={draft.showQR}
              onCheckedChange={(v) => set("showQR", v)}
            />
            <ToggleRow
              label="Show payment terms"
              description="Print the due-date and credit-days line."
              checked={draft.showPaymentTerms}
              onCheckedChange={(v) => set("showPaymentTerms", v)}
            />

            <Field
              label="Default payment terms"
              htmlFor="tpl-terms"
              hint="Credit days applied to new invoices."
            >
              <div className="flex items-center gap-2">
                <Input
                  id="tpl-terms"
                  type="number"
                  min={0}
                  max={365}
                  value={draft.defaultPaymentTermsDays}
                  onChange={(e) =>
                    set(
                      "defaultPaymentTermsDays",
                      Math.max(0, Number(e.target.value) || 0),
                    )
                  }
                  className="w-28"
                />
                <span className="text-sm text-muted-foreground">days</span>
              </div>
            </Field>
          </div>

          <InvoicePreview draft={draft} />
        </div>
      </SectionCard>

      <SaveBar dirty={dirty} onSave={save} onReset={reset} />
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onCheckedChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[200px_1fr] sm:items-center sm:gap-4">
      <div className="space-y-0.5">
        <Label className="text-sm font-medium text-foreground">{label}</Label>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <div>
        <Switch checked={checked} onCheckedChange={onCheckedChange} />
      </div>
    </div>
  );
}

function InvoicePreview({ draft }: { draft: InvoiceTemplate }) {
  const business = useStore((s) => s.business);
  const fontStack =
    draft.font === "Inter"
      ? "Inter, system-ui, sans-serif"
      : draft.font === "Roboto"
        ? "Roboto, system-ui, sans-serif"
        : "system-ui, sans-serif";
  return (
    <div>
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Live preview
      </p>
      <div
        className="overflow-hidden rounded-lg border border-border bg-white shadow-sm"
        style={{ fontFamily: fontStack }}
      >
        <div
          className="flex items-center justify-between px-4 py-3"
          style={{ backgroundColor: draft.accentColor }}
        >
          <div className="text-sm font-semibold text-white">
            {business.name}
          </div>
          {draft.showLogo && (
            <div className="flex h-7 w-7 items-center justify-center rounded bg-white/20 text-[10px] font-bold text-white">
              AT
            </div>
          )}
        </div>
        <div className="space-y-2 p-4">
          <p className="text-xs text-slate-500">Tax Invoice</p>
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-900">
              INV-2627-0009
            </span>
            {draft.showPaymentTerms && (
              <span className="text-[10px] text-slate-500">
                Due in {draft.defaultPaymentTermsDays} days
              </span>
            )}
          </div>
          <div className="space-y-1 border-t border-slate-200 pt-2">
            <div className="flex justify-between text-[11px] text-slate-600">
              <span>Atta 5kg × 80</span>
              <span>₹22,800</span>
            </div>
            <div className="flex justify-between text-[11px] text-slate-600">
              <span>Oil 15L × 25</span>
              <span>₹49,500</span>
            </div>
          </div>
          <div
            className="flex items-center justify-between border-t-2 pt-2 text-sm font-semibold"
            style={{ borderColor: draft.accentColor, color: draft.accentColor }}
          >
            <span>Total</span>
            <span>₹85,193</span>
          </div>
          {draft.showQR && (
            <div className="flex items-center gap-2 border-t border-slate-200 pt-2">
              <div className="grid h-12 w-12 grid-cols-4 grid-rows-4 gap-px overflow-hidden rounded bg-slate-900 p-0.5">
                {Array.from({ length: 16 }).map((_, i) => (
                  <div
                    key={i}
                    className={i % 3 === 0 ? "bg-white" : "bg-slate-900"}
                  />
                ))}
              </div>
              <span className="text-[10px] text-slate-500">
                Scan to pay via UPI
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ====================== Custom fields ======================

const ENTITY_LABELS: Record<CustomFieldEntity, string> = {
  party: "Party",
  item: "Item",
  invoice: "Invoice",
};

const TYPE_LABELS: Record<CustomFieldType, string> = {
  text: "Text",
  number: "Number",
  date: "Date",
  select: "Select",
};

function CustomFieldsTab() {
  const fields = useStore((s) => s.customFields);
  const addField = useStore((s) => s.addCustomField);
  const updateField = useStore((s) => s.updateCustomField);
  const removeField = useStore((s) => s.removeCustomField);
  const { toast } = useToast();

  const [editing, setEditing] = useState<CustomField | null>(null);
  const [open, setOpen] = useState(false);

  function openNew() {
    setEditing(null);
    setOpen(true);
  }
  function openEdit(f: CustomField) {
    setEditing(f);
    setOpen(true);
  }

  function handleSubmit(field: Omit<CustomField, "id">) {
    if (editing) {
      updateField(editing.id, field);
      toast({ title: "Custom field updated" });
    } else {
      addField(field);
      toast({ title: "Custom field added" });
    }
    setOpen(false);
    setEditing(null);
  }

  function handleDelete(f: CustomField) {
    removeField(f.id);
    toast({ title: "Custom field removed" });
  }

  const grouped = useMemo(() => {
    const g: Record<CustomFieldEntity, CustomField[]> = {
      party: [],
      item: [],
      invoice: [],
    };
    for (const f of fields) g[f.entity].push(f);
    return g;
  }, [fields]);

  return (
    <div className="space-y-4">
      <SectionCard
        title="Custom fields"
        description="Extend parties, items and invoices with your own attributes."
        right={
          <Button size="sm" onClick={openNew}>
            <Plus className="h-3.5 w-3.5" />
            Add field
          </Button>
        }
        bodyClassName="p-0"
      >
        <div className="border-b border-border bg-muted/40 px-4 py-2.5">
          <div className="flex items-start gap-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <p>
              Custom fields appear on the respective entity forms and exports.
              Required fields block posting until filled.
            </p>
          </div>
        </div>

        {fields.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <ListPlus className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-medium text-foreground">
                No custom fields yet
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Add fields to capture extra details on parties, items or
                invoices.
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={openNew}>
              <Plus className="h-3.5 w-3.5" />
              Add your first field
            </Button>
          </div>
        ) : (
          <div className="max-h-[28rem] overflow-y-auto scroll-slim">
            <Table>
              <TableHeader className="sticky top-0 bg-card">
                <TableRow>
                  <TableHead>Label</TableHead>
                  <TableHead>Entity</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Required</TableHead>
                  <TableHead>Options</TableHead>
                  <TableHead className="w-[80px] text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(["party", "item", "invoice"] as CustomFieldEntity[]).flatMap(
                  (entity) =>
                    grouped[entity].map((f) => (
                      <TableRow key={f.id}>
                        <TableCell className="text-sm font-medium">
                          {f.label}
                        </TableCell>
                        <TableCell>
                          <Pill tone="neutral">{ENTITY_LABELS[f.entity]}</Pill>
                        </TableCell>
                        <TableCell className="text-sm">
                          {TYPE_LABELS[f.type]}
                        </TableCell>
                        <TableCell>
                          {f.required ? (
                            <Pill tone="info">Required</Pill>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              Optional
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {f.type === "select"
                            ? f.options.length > 0
                              ? f.options.join(", ")
                              : "—"
                            : "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0"
                              onClick={() => openEdit(f)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                              onClick={() => handleDelete(f)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    )),
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>

      <CustomFieldDialog
        open={open}
        editing={editing}
        onClose={() => {
          setOpen(false);
          setEditing(null);
        }}
        onSubmit={handleSubmit}
      />
    </div>
  );
}

function CustomFieldDialog({
  open,
  editing,
  onClose,
  onSubmit,
}: {
  open: boolean;
  editing: CustomField | null;
  onClose: () => void;
  onSubmit: (field: Omit<CustomField, "id">) => void;
}) {
  const [label, setLabel] = useState("");
  const [entity, setEntity] = useState<CustomFieldEntity>("party");
  const [type, setType] = useState<CustomFieldType>("text");
  const [required, setRequired] = useState(false);
  const [optionsText, setOptionsText] = useState("");

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setLabel(editing.label);
      setEntity(editing.entity);
      setType(editing.type);
      setRequired(editing.required);
      setOptionsText(editing.options.join("\n"));
    } else {
      setLabel("");
      setEntity("party");
      setType("text");
      setRequired(false);
      setOptionsText("");
    }
  }, [open, editing]);

  function submit() {
    const trimmed = label.trim();
    if (!trimmed) return;
    const options =
      type === "select"
        ? optionsText
            .split("\n")
            .map((o) => o.trim())
            .filter(Boolean)
        : [];
    onSubmit({ label: trimmed, entity, type, required, options });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {editing ? "Edit custom field" : "Add custom field"}
          </DialogTitle>
          <DialogDescription>
            Configure how this field appears on its entity form.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="cf-label">Label</Label>
            <Input
              id="cf-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. PAN, GST category, Batch no."
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cf-entity">Entity</Label>
              <Select
                value={entity}
                onValueChange={(v) => setEntity(v as CustomFieldEntity)}
              >
                <SelectTrigger id="cf-entity" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="party">Party</SelectItem>
                  <SelectItem value="item">Item</SelectItem>
                  <SelectItem value="invoice">Invoice</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cf-type">Type</Label>
              <Select
                value={type}
                onValueChange={(v) => setType(v as CustomFieldType)}
              >
                <SelectTrigger id="cf-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="text">Text</SelectItem>
                  <SelectItem value="number">Number</SelectItem>
                  <SelectItem value="date">Date</SelectItem>
                  <SelectItem value="select">Select</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {type === "select" && (
            <div className="space-y-1.5">
              <Label htmlFor="cf-options">Options (one per line)</Label>
              <Textarea
                id="cf-options"
                value={optionsText}
                onChange={(e) => setOptionsText(e.target.value)}
                placeholder={"Option A\nOption B\nOption C"}
                className="min-h-20"
              />
            </div>
          )}

          <div className="flex items-center justify-between rounded-md border border-border p-3">
            <div>
              <p className="text-sm font-medium">Required field</p>
              <p className="text-xs text-muted-foreground">
                Block posting until this field is filled.
              </p>
            </div>
            <Switch checked={required} onCheckedChange={setRequired} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!label.trim()}>
            {editing ? "Save changes" : "Add field"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ====================== Localization & UX ======================

function LocalizationTab() {
  const settings = useStore((s) => s.settings);
  const update = useStore((s) => s.updateSettings);
  const { toast } = useToast();

  const [draft, setDraft] = useState<SettingsState>(settings);
  useEffect(() => setDraft(settings), [settings]);

  const dirty = !isEqual(draft, settings);

  function save() {
    update(draft);
    toast({ title: "Localization & UX preferences saved" });
  }
  function reset() {
    setDraft(settings);
  }

  function set<K extends keyof SettingsState>(
    key: K,
    value: SettingsState[K],
  ) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Localization & UX"
        description="Language, formatting and interaction preferences for the workspace."
      >
        <div className="space-y-4">
          <Field
            label="Language"
            htmlFor="set-lang"
            hint="Informational only — the active locale is wired separately."
          >
            <Select
              value={draft.language}
              onValueChange={(v) =>
                set("language", v as SettingsState["language"])
              }
            >
              <SelectTrigger id="set-lang" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="en">English</SelectItem>
                <SelectItem value="hi">हिन्दी (Hindi)</SelectItem>
                <SelectItem value="ta">தமிழ் (Tamil)</SelectItem>
                <SelectItem value="mr">मराठी (Marathi)</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field label="Date format" htmlFor="set-date">
            <Select
              value={draft.dateFormat}
              onValueChange={(v) =>
                set("dateFormat", v as SettingsState["dateFormat"])
              }
            >
              <SelectTrigger id="set-date" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DD/MM/YYYY">DD/MM/YYYY</SelectItem>
                <SelectItem value="YYYY-MM-DD">YYYY-MM-DD</SelectItem>
                <SelectItem value="DD-MMM-YYYY">DD-MMM-YYYY</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field label="Number format" htmlFor="set-num">
            <Select
              value={draft.numberFormat}
              onValueChange={(v) =>
                set("numberFormat", v as SettingsState["numberFormat"])
              }
            >
              <SelectTrigger id="set-num" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="indian">
                  Indian grouping (1,00,000.00)
                </SelectItem>
                <SelectItem value="international">
                  International grouping (1,000,000.00)
                </SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field label="Theme" htmlFor="set-theme">
            <Select
              value={draft.theme}
              onValueChange={(v) => set("theme", v as SettingsState["theme"])}
            >
              <SelectTrigger id="set-theme" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">Light</SelectItem>
                <SelectItem value="dark">Dark</SelectItem>
                <SelectItem value="system">System</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <div className="border-t border-border pt-2">
            <ToggleRow
              label="Keyboard shortcuts"
              description="Enable global hotkeys (e.g. g then s for Sales)."
              checked={draft.keyboardShortcuts}
              onCheckedChange={(v) => set("keyboardShortcuts", v)}
            />
          </div>
          <ToggleRow
            label="Command palette"
            description="Open with ⌘K / Ctrl+K to jump to any module or action."
            checked={draft.commandPalette}
            onCheckedChange={(v) => set("commandPalette", v)}
          />
        </div>
      </SectionCard>

      <SaveBar dirty={dirty} onSave={save} onReset={reset} />
    </div>
  );
}

// ====================== Compliance ======================

function ComplianceTab() {
  const settings = useStore((s) => s.settings);
  const update = useStore((s) => s.updateSettings);
  const { toast } = useToast();

  const [draft, setDraft] = useState<SettingsState>(settings);
  useEffect(() => setDraft(settings), [settings]);

  const dirty = !isEqual(draft, settings);

  function save() {
    update(draft);
    toast({ title: "Compliance settings saved" });
  }
  function reset() {
    setDraft(settings);
  }

  function set<K extends keyof SettingsState>(
    key: K,
    value: SettingsState[K],
  ) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  // einvoiceThreshold is stored as paise; the UI works in rupees.
  const thresholdRupees = Math.round(draft.einvoiceThreshold / 100);

  return (
    <div className="space-y-4">
      <SectionCard
        title="Compliance"
        description="GST e-invoicing, filing reminders and period-close automations."
      >
        <div className="space-y-4">
          <Field
            label="E-invoicing threshold"
            htmlFor="cmp-einv"
            hint="Invoices at or above this amount trigger IRN generation."
          >
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">₹</span>
              <Input
                id="cmp-einv"
                type="number"
                min={0}
                step={10000}
                value={thresholdRupees}
                onChange={(e) =>
                  set(
                    "einvoiceThreshold",
                    Math.max(0, (Number(e.target.value) || 0) * 100),
                  )
                }
                className="w-40"
              />
              <span className="text-xs text-muted-foreground">
                (default ₹5,00,000)
              </span>
            </div>
          </Field>

          <Field
            label="Auto-cancel drafts after"
            htmlFor="cmp-cancel"
            hint="Draft invoices older than this are voided automatically."
          >
            <div className="flex items-center gap-2">
              <Input
                id="cmp-cancel"
                type="number"
                min={1}
                max={365}
                value={draft.autoCancelDraftDays}
                onChange={(e) =>
                  set(
                    "autoCancelDraftDays",
                    Math.max(1, Number(e.target.value) || 1),
                  )
                }
                className="w-28"
              />
              <span className="text-sm text-muted-foreground">days</span>
            </div>
          </Field>

          <Field
            label="GSTR-1 due-day reminder"
            htmlFor="cmp-gstr"
            hint="Day of the month to surface the GSTR-1 filing reminder (1–31)."
          >
            <div className="flex items-center gap-2">
              <Input
                id="cmp-gstr"
                type="number"
                min={1}
                max={31}
                value={draft.gstr1ReminderDay}
                onChange={(e) =>
                  set(
                    "gstr1ReminderDay",
                    Math.min(31, Math.max(1, Number(e.target.value) || 1)),
                  )
                }
                className="w-28"
              />
              <span className="text-sm text-muted-foreground">
                of each month
              </span>
            </div>
          </Field>

          <div className="border-t border-border pt-2">
            <ToggleRow
              label="Tally auto-export on month close"
              description="Push a Tally XML on the last day of every period."
              checked={draft.tallyAutoExport}
              onCheckedChange={(v) => set("tallyAutoExport", v)}
            />
          </div>
        </div>
      </SectionCard>

      <SaveBar dirty={dirty} onSave={save} onReset={reset} />
    </div>
  );
}

// ====================== Audit & security ======================

// Placeholder audit entries — the store does not yet expose a dedicated
// `auditLog` slice, so we show representative rows until the audit service is
// connected. Mirrors the structure (actor · action · target · time) used by
// the Operations module's derived log.
const PLACEHOLDER_AUDIT: {
  id: string;
  actor: string;
  action: string;
  target: string;
  time: string;
}[] = [
  { id: "au_1", actor: "Rahul Anand", action: "auth.login", target: "—", time: "2026-10-31T10:30:00" },
  { id: "au_2", actor: "Rahul Anand", action: "sales.post", target: "INV-2627-0009", time: "2026-10-31T10:15:00" },
  { id: "au_3", actor: "Priya Menon", action: "payments.receipt", target: "RCT-2627-0004", time: "2026-10-31T09:48:00" },
  { id: "au_4", actor: "Rahul Anand", action: "settings.update", target: "invoiceTemplate", time: "2026-10-30T17:22:00" },
  { id: "au_5", actor: "System", action: "gst.workpaper", target: "GSTR-1 · Oct", time: "2026-10-30T23:00:00" },
  { id: "au_6", actor: "Priya Menon", action: "purchase.post", target: "BILL-2627-0005", time: "2026-10-30T14:05:00" },
  { id: "au_7", actor: "Rahul Anand", action: "payments.payout", target: "PMT-2627-0002", time: "2026-10-30T11:40:00" },
  { id: "au_8", actor: "System", action: "recon.eod", target: "30 Oct 2026", time: "2026-10-30T08:00:00" },
  { id: "au_9", actor: "Rahul Anand", action: "auth.login", target: "—", time: "2026-10-30T08:02:00" },
  { id: "au_10", actor: "Priya Menon", action: "inventory.adjust", target: "i_oil_15l", time: "2026-10-29T16:18:00" },
];

function AuditSecurityTab() {
  const settings = useStore((s) => s.settings);
  const update = useStore((s) => s.updateSettings);
  const { toast } = useToast();

  const [draft, setDraft] = useState<SettingsState>(settings);
  useEffect(() => setDraft(settings), [settings]);

  const dirty = !isEqual(draft, settings);

  function save() {
    update(draft);
    toast({ title: "Security settings saved" });
  }
  function reset() {
    setDraft(settings);
  }

  function set<K extends keyof SettingsState>(
    key: K,
    value: SettingsState[K],
  ) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Audit log"
        description="Last 10 workspace events. Placeholder rows — connect the audit service to populate live."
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
              </TableRow>
            </TableHeader>
            <TableBody>
              {PLACEHOLDER_AUDIT.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatTime(e.time)}
                  </TableCell>
                  <TableCell className="text-sm">{e.actor}</TableCell>
                  <TableCell>
                    <Pill tone="neutral">{e.action}</Pill>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {e.target}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </SectionCard>

      <SectionCard
        title="Security"
        description="Session and posting controls for the workspace."
      >
        <div className="space-y-4">
          <Field
            label="Session timeout"
            htmlFor="sec-timeout"
            hint="Idle minutes before the user is signed out."
          >
            <div className="flex items-center gap-2">
              <Input
                id="sec-timeout"
                type="number"
                min={1}
                max={480}
                value={draft.sessionTimeoutMins}
                onChange={(e) =>
                  set(
                    "sessionTimeoutMins",
                    Math.max(1, Number(e.target.value) || 1),
                  )
                }
                className="w-28"
              />
              <span className="text-sm text-muted-foreground">minutes</span>
            </div>
          </Field>

          <div className="border-t border-border pt-2">
            <ToggleRow
              label="Require 2FA for journal postings"
              description="Manual journal entries need a second factor before they post."
              checked={draft.require2FA}
              onCheckedChange={(v) => set("require2FA", v)}
            />
          </div>
        </div>
      </SectionCard>

      <SaveBar dirty={dirty} onSave={save} onReset={reset} />
    </div>
  );
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
