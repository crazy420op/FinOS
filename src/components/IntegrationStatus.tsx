"use client";

import { useEffect, useState } from "react";
import { readApiResponse } from "@/lib/client/apiResponse";
import { SectionCard } from "@/components/fui";

interface Status {
  irn: { liveAvailable: boolean };
  eway: { liveAvailable: boolean };
  assistant: { mode: "LOCAL" | "EXTERNAL_CONFIGURED"; connectionVerified: boolean };
  simulationAvailable: boolean;
}

export function IntegrationStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/integrations/status", { cache: "no-store", signal: controller.signal })
      .then(readApiResponse<Status>)
      .then(({ data }) => { if (!controller.signal.aborted) setStatus(data); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, []);

  return <SectionCard title="Provider connections" description="Availability in this deployment.">
    {error ? <p role="alert" className="text-sm text-destructive">Connection status could not be loaded. Reopen this tab to retry.</p>
      : !status ? <p role="status" className="text-sm text-muted-foreground">Loading connection status...</p>
        : <div className="space-y-3 text-sm">
          <p><strong>Live IRN and e-way bills:</strong> Not connected. A NIC/GSP account, verified API integration and sandbox approval are required before live issuance.</p>
          <p><strong>Navigation assistant:</strong> {status.assistant.mode === "LOCAL" ? "Local navigation is available. No external AI provider is configured." : "An external AI provider is configured; connectivity has not been verified. Local navigation remains available if it fails."}</p>
          <p className="text-muted-foreground">{status.simulationAvailable ? "Test IRNs are available in development only and are not legal documents." : "Test IRN generation is disabled in production."}</p>
        </div>}
  </SectionCard>;
}
