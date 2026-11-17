"use client";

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
import { readApiResponse } from "@/lib/client/apiResponse";
import { csrfToken } from "@/lib/client/csrf";

interface SessionData {
  user?: { name: string; email: string; id: string };
  role?: string;
  permissions?: string[];
  business?: { id: string };
}

export function AISettings() {
  const businessId = useStore((state) => state.business.id);
  const [sessionData, setSessionData] = useState<SessionData | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);

  // Fetch session data similar to useSessionPermissions
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/auth/session", {
      cache: "no-store",
      credentials: "same-origin",
      headers: { "x-business-id": businessId },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
    })
      .then((response) => readApiResponse<SessionData>(response))
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (data.business?.id !== businessId || !Array.isArray(data.permissions)) {
          throw new Error("Session could not be verified for this business.");
        }
        setSessionData(data);
        setSessionError(null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSessionError("Session could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setSessionLoading(false);
      });
    return () => controller.abort();
  }, [businessId]);

  const isOwner = sessionData?.role === "OWNER";

  const [consent, setConsent] = useState<AiConsent | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [narrationEnabled, setNarrationEnabled] = useState(false);
  const [providerEnabled, setProviderEnabled] = useState(false);
  const [modelId, setModelId] = useState<string>("gpt-4o-mini");
  const [showProviderConfig, setShowProviderConfig] = useState(false);

  const isValidConsent = (c: any): c is AiConsent => {
    return (
      c != null &&
      typeof c === "object" &&
      typeof c.narrationEnabled === "boolean" &&
      typeof c.providerEnabled === "boolean"
    );
  };

  useEffect(() => {
    if (!businessId || sessionLoading) return;
    setLoading(true);
    setError(null);
    fetch(`/api/v1/settings/ai`, {
      cache: "no-store",
      credentials: "same-origin",
      headers: { "x-business-id": businessId },
    })
      .then((r) => readApiResponse<AiConsent>(r))
      .then(({ data: c }) => {
        if (!isValidConsent(c)) {
          throw new Error("Invalid AI consent data received from server.");
        }
        setConsent(c);
        setNarrationEnabled(c.narrationEnabled);
        setProviderEnabled(c.providerEnabled);
        setModelId(c.modelId ?? "gpt-4o-mini");
      })
      .catch((e) => {
        console.error("Failed to load AI consent", e);
        setError(e instanceof Error ? e.message : "Failed to load AI consent");
      })
      .finally(() => setLoading(false));
  }, [businessId, sessionLoading]);

  const dirty = useMemo(() => {
    if (!consent) return false;
    return (
      narrationEnabled !== consent.narrationEnabled ||
      providerEnabled !== consent.providerEnabled ||
      modelId !== (consent.modelId ?? "gpt-4o-mini")
    );
  }, [consent, narrationEnabled, providerEnabled, modelId]);

  const save = async () => {
    if (!businessId || saving || revoking) return;
    setSaving(true);
    setError(null);
    const token = csrfToken();
    try {
      const response = await fetch(`/api/v1/settings/ai`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "x-business-id": businessId,
          ...(token ? { "x-csrf-token": token } : {}),
        },
        body: JSON.stringify({
          narrationEnabled,
          providerEnabled,
          modelId: providerEnabled ? modelId : null,
        }),
      });
      const { data: newConsent } = await readApiResponse<AiConsent>(response);
      if (!isValidConsent(newConsent)) {
        throw new Error("Invalid AI consent data received after saving.");
      }
      setConsent(newConsent);
      setNarrationEnabled(newConsent.narrationEnabled);
      setProviderEnabled(newConsent.providerEnabled);
      setModelId(newConsent.modelId ?? "gpt-4o-mini");
      setShowProviderConfig(false);
    } catch (e) {
      console.error("Save failed", e);
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const revoke = async () => {
    if (!businessId) return;
    if (!confirm("Revoke all AI consent? The assistant will stop showing narration and provider access will be disabled. This cannot be undone without re-enabling in Settings.")) return;
    setRevoking(true);
    setError(null);
    const token = csrfToken();
    try {
      const response = await fetch(`/api/v1/settings/ai`, {
        method: "DELETE",
        headers: {
          "x-business-id": businessId,
          ...(token ? { "x-csrf-token": token } : {}),
        },
      });
      const { data: newConsent } = await readApiResponse<AiConsent>(response);
      if (!isValidConsent(newConsent)) {
        throw new Error("Invalid AI consent data received after revoking.");
      }
      setConsent(newConsent);
      setNarrationEnabled(newConsent.narrationEnabled);
      setProviderEnabled(newConsent.providerEnabled);
      setModelId(newConsent.modelId ?? "gpt-4o-mini");
    } catch (e) {
      console.error("Revoke failed", e);
      setError(e instanceof Error ? e.message : "Revoke failed");
    } finally {
      setRevoking(false);
    }
  };

  if (sessionLoading || loading) {
    return <div className="flex items-center justify-center p-8">Loading...</div>;
  }

  if (sessionError) {
    return (
      <Card>
        <CardContent className="p-4">
          <p className="text-sm text-destructive">{sessionError}</p>
        </CardContent>
      </Card>
    );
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
              <p className="text-sm font-medium">Egress classes consented</p>
              <div className="flex flex-wrap gap-1">
                {consent?.egressClasses.map((c) => (
                  <Pill key={c} tone="neutral">
                    {c}
                  </Pill>
                ))}
                {consent?.egressClasses.length === 0 && (
                  <Pill tone="neutral">None</Pill>
                )}
              </div>
            </div>
            {consent?.modelId && (
              <div className="space-y-2">
                <p className="text-sm font-medium">Pinned model</p>
                <Pill tone="neutral">{consent.modelId}</Pill>
              </div>
            )}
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
        {error && (
          <div className="mx-6 mb-4 flex items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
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
              Optional OpenAI-compatible model for narration. Requires narration consent and a pinned model.
            </p>
          </div>

          {showProviderConfig && (
            <div className="rounded-lg border border-border bg-muted/50 p-4">
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="provider-model">Pinned model ID</Label>
                  <Input
                    id="provider-model"
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    placeholder="e.g., gpt-4o-mini"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Egress classes (provider only)</Label>
                  <p className="text-xs text-muted-foreground">
                    The provider only receives category and locale — never amounts, names, or PII.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {["category", "locale"].map((cls) => (
                      <Pill key={cls} tone="info">
                        {cls}
                      </Pill>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label className="text-base font-medium">Current consent state</Label>
            <p className="text-xs text-muted-foreground">
              Egress: {consent?.egressClasses.join(", ") || "none"} · Model: {consent?.modelId || "none"}
            </p>
          </div>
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
              disabled={!dirty || saving || revoking}
            >
              {saving ? "Saving..." : "Save settings"}
            </Button>
            <Button
              variant="destructive"
              onClick={revoke}
              disabled={saving || revoking}
            >
              {revoking ? "Revoking..." : "Revoke all consent"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}