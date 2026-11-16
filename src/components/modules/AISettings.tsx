"use client";

import { useSession } from "@/types/next-auth";
import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import type { AiConsent } from "@/lib/server/ai/consent";
import { SectionCard, Pill } from "@/components/fui";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { AlertTriangle, Check, Shield, X } from "lucide-react";

export function AISettings() {
  const { data: session } = useSession();
  const businessId = session?.user?.businessId;
  const isOwner = session?.user?.role === "OWNER";

  const [consent, setConsent] = useState<AiConsent | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [narrationEnabled, setNarrationEnabled] = useState(false);
  const [providerEnabled, setProviderEnabled] = useState(false);
  const [dataClasses, setDataClasses] = useState<string[]>([]);
  const [showProviderConfig, setShowProviderConfig] = useState(false);

  const allowedClasses = ["invoice", "party", "gst", "payment", "receipt", "bank"];

  useEffect(() => {
    if (!businessId) return;
    setLoading(true);
    fetch(`/api/v1/settings/ai`)
      .then((r) => r.json())
      .then((c) => {
        setConsent(c);
        setNarrationEnabled(c.narrationEnabled);
        setProviderEnabled(c.providerEnabled);
        setDataClasses(c.dataClasses);
      })
      .catch((e) => console.error("Failed to load AI consent", e))
      .finally(() => setLoading(false));
  }, [businessId]);

  const dirty = useMemo(() => {
    if (!consent) return false;
    return (
      narrationEnabled !== consent.narrationEnabled ||
      providerEnabled !== consent.providerEnabled ||
      JSON.stringify(dataClasses.sort()) !== JSON.stringify(consent.dataClasses.sort())
    );
  }, [consent, narrationEnabled, providerEnabled, dataClasses]);

  const save = async () => {
    if (!businessId) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/v1/settings/ai`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          narrationEnabled,
          providerEnabled,
          dataClasses,
        }),
      });
      if (!response.ok) throw new Error(`Save failed: ${response.status}`);
      const newConsent = await response.json();
      setConsent(newConsent);
      setNarrationEnabled(newConsent.narrationEnabled);
      setProviderEnabled(newConsent.providerEnabled);
      setDataClasses(newConsent.dataClasses);
      setShowProviderConfig(false);
    } catch (e) {
      console.error("Save failed", e);
    } finally {
      setSaving(false);
    }
  };

  const revoke = async () => {
    if (!businessId) return;
    if (!confirm("Revoke all AI consent? The assistant will stop showing narration and provider access will be disabled. This cannot be undone without re-enabling in Settings.")) return;
    setRevoking(true);
    try {
      const response = await fetch(`/api/v1/settings/ai`, { method: "DELETE" });
      if (!response.ok) throw new Error(`Revoke failed: ${response.status}`);
      setConsent(null);
      setNarrationEnabled(false);
      setProviderEnabled(false);
      setDataClasses([]);
    } catch (e) {
      console.error("Revoke failed", e);
    } finally {
      setRevoking(false);
    }
  };

  const toggleDataClass = (cls: string) => {
    setDataClasses((d) => {
      const next = d.includes(cls) ? d.filter((c) => c !== cls) : [...d, cls];
      return next;
    });
  };

  if (loading) {
    return <div className="flex items-center justify-center p-8">Loading...</div>;
  }

  if (!isOwner) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>AI & Data</CardTitle>
          <CardDescription>Owner permissions required to change AI settings.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-lg border border-border p-4">
              <div>
                <p className="font-medium">Local assistance</p>
                <p className="text-sm text-muted-foreground">
                  {consent?.narrationEnabled ? "Enabled" : "Disabled"}
                </p>
              </div>
              <Pill tone={consent?.narrationEnabled ? "info" : "neutral"}>
                {consent?.narrationEnabled ? "ON" : "OFF"}
              </Pill>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-border p-4">
              <div>
                <p className="font-medium">External provider</p>
                <p className="text-sm text-muted-foreground">Remote AI model access</p>
              </div>
              <Pill tone={consent?.providerEnabled ? "info" : "neutral"}>
                {consent?.providerEnabled ? "ENABLED" : "DISABLED"}
              </Pill>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Data classes consented</p>
              <div className="flex flex-wrap gap-1">
                {consent?.dataClasses.map((c) => (
                  <Pill key={c} tone="neutral" >
                    {c}
                  </Pill>
                ))}
                {consent?.dataClasses.length === 0 && (
                  <Pill tone="neutral" >
                    None
                  </Pill>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>AI & Data</CardTitle>
          <CardDescription>
            Control local AI assistance and external provider access. Changes are audited.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="ai-local" className="text-base font-medium">
                Local AI assistance
              </Label>
              <Switch
                id="ai-local"
                checked={narrationEnabled}
                onCheckedChange={setNarrationEnabled}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              Deterministic briefing and evidence cards. No external model calls.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="ai-provider" className="text-base font-medium">
                External AI provider
              </Label>
              <Switch
                id="ai-provider"
                checked={providerEnabled}
                onCheckedChange={(v) => {
                  setProviderEnabled(v);
                  if (v) setShowProviderConfig(true);
                }}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              Optional OpenAI-compatible model for narration. Requires separate consent.
            </p>
          </div>

          {showProviderConfig && (
            <div className="rounded-lg border border-border bg-muted/50 p-4">
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="provider-id">Provider identifier</Label>
                  <Input
                    id="provider-id"
                    value={consent?.providerId ?? "openai-" + Date.now()}
                    onChange={(e) => {
                      // Read-only in this build; placeholder for future config
                    }}
                    disabled
                    placeholder="Provider identifier"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Data classes to expose to provider</Label>
                  <p className="text-xs text-muted-foreground">
                    Select which data classes the provider may read for narration.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {allowedClasses.map((cls) => (
                      <button
                        key={cls}
                        type="button"
                        onClick={() => toggleDataClass(cls)}
                        className={cn(
                          "rounded-full border px-3 py-1 text-xs transition",
                          dataClasses.includes(cls)
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border hover:border-foreground"
                        )}
                      >
                        {cls}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label className="text-base font-medium">Data classes consented</Label>
            <p className="text-xs text-muted-foreground">
              These classes are visible to the assistant and, if enabled, the external provider.
            </p>
            <div className="flex flex-wrap gap-1">
              {allowedClasses.map((cls) => (
                <button
                  key={cls}
                  type="button"
                  onClick={() => toggleDataClass(cls)}
                  className={cn(
                    "flex items-center gap-1 rounded-full border px-3 py-1 text-xs transition",
                    dataClasses.includes(cls)
                      ? "border-primary bg-primary/50 text-primary-foreground"
                      : "border-border hover:border-foreground"
                  )}
                >
                  <Check className="h-3 w-3" />
                  {cls}
                </button>
              ))}
            </div>
          </div>
          {providerEnabled && dataClasses.length === 0 && (
            <div className="rounded-lg bg-yellow-50 p-3 text-yellow-900 dark:bg-yellow-900/20 dark:text-yellow-100">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="text-sm font-medium">Provider access warning</p>
                  <p className="text-xs">
                    Enable at least one data class before using the external provider.
                  </p>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Privacy & Compliance</CardTitle>
          <CardDescription>
            Your consent is stored per business, audited, and revocable at any time.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between rounded-lg border border-border p-4">
              <div>
                <p className="font-medium">Consent status</p>
                <p className="text-sm text-muted-foreground">
                  {consent?.narrationEnabled ? "Local AI: ON" : "Local AI: OFF"} | {consent?.providerEnabled ? "Provider: ENABLED" : "Provider: DISABLED"}
                </p>
              </div>
              <Pill tone={consent?.narrationEnabled || consent?.providerEnabled ? "info" : "neutral"}>
                {consent?.narrationEnabled || consent?.providerEnabled ? "ACTIVE" : "INACTIVE"}
              </Pill>
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => {
                if (!confirm("Save current settings?")) return;
                save();
              }}
              disabled={!dirty || saving}
            >
              {saving ? "Saving..." : "Save settings"}
            </Button>
            <Button
              variant="destructive"
              onClick={revoke}
              disabled={revoking}
            >
              {revoking ? "Revoking..." : "Revoke all consent"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// Add this to Settings.tsx tabs
// In src/components/modules/Settings.tsx, add to the tabs list:
// <TabsTrigger value="ai">AI & Data</TabsTrigger>
// And add new tab content:
// <TabsContent value="ai" className="mt-4">
//   <AISettings />
// </TabsContent>