import { apiError, apiOk, handleApiError, requireAuth, setCors } from "../../_lib";

import { buildAttentionSignals, isValidPeriod, kolkataToday } from "@/lib/server/ai/signals";

export const runtime = "nodejs";

// The merchant briefing is a session surface. API keys do not get it: a card is
// for a human who can open the source, not for a machine integration.
// TokenEconomizer integration: enforce per-business token budget before serving signals
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { loadWorkspace } from "@/lib/server/workspace";


import { getAiConsent } from "@/lib/server/ai/consent";
import { checkCapabilityLimit, recordUsage } from "@/lib/server/tokeneconomizer";

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const businessId = session.user.businessId;
  if (!businessId) {
    return NextResponse.json({ error: "No business context" }, { status: 400 });
  }

  const consent = await getAiConsent(businessId);
  if (!consent.narrationEnabled && !consent.providerEnabled) {
    return NextResponse.json({ error: "AI disabled for this business" }, { status: 403 });
  }

  // TokenEconomizer: check capability limit before expensive report reads
  const capabilityCheck = await checkCapabilityLimit(businessId, "signals", 1);
  if (!capabilityCheck.allowed) {
    return NextResponse.json({
      error: "Signal capability limit exceeded",
      remaining: capabilityCheck.remaining,
      resetIn: capabilityCheck.resetIn,
    }, { status: 403 });
  }

  const url = new URL(request.url);
  const period = url.searchParams.get("period");
  if (!period || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    return NextResponse.json({ error: "Invalid period format" }, { status: 400 });
  }

  const workspace = await loadWorkspace(businessId, session.user.id);
  if (!workspace) {
    return NextResponse.json({ error: "Workspace not found" }, { status: 400 });
  }

  try {
    const signals = buildAttentionSignals(workspace, period);
    await recordUsage(businessId, "signals", 10, true);
    return NextResponse.json(signals);
  } catch (e) {
    console.error("Signal generation failed", e);
    await recordUsage(businessId, "signals", 10, false);
    return NextResponse.json({ error: "Signal generation failed" }, { status: 500 });
  }
}