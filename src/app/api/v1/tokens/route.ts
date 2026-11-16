import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/types/next-auth-next";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { getTokenBudget, consumeTokens, checkCapabilityLimit, recordUsage } from "@/lib/server/tokeneconomizer";
import { getAiConsent } from "@/lib/server/ai/consent";

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const businessId = session.user.businessId;
  if (!businessId) {
    return NextResponse.json({ error: "No business context" }, { status: 400 });
  }

  const budget = await getTokenBudget(businessId);
  const consent = await getAiConsent(businessId);

  return NextResponse.json({
    budget,
    consent,
    canUseNarration: consent.narrationEnabled,
    canUseProvider: consent.providerEnabled,
  });
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const businessId = session.user.businessId;
  if (!businessId) {
    return NextResponse.json({ error: "No business context" }, { status: 400 });
  }

  const { capability, tokens, simulate = false } = await request.json();
  if (!capability || typeof tokens !== 'number' || tokens <= 0) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const consent = await getAiConsent(businessId);
  const capabilityAlloc = await checkCapabilityLimit(businessId, capability, 1);

  if (!capabilityAlloc.allowed) {
    return NextResponse.json({
      error: "Capability limit exceeded",
      remaining: capabilityAlloc.remaining,
      resetIn: capabilityAlloc.resetIn,
    }, { status: 403 });
  }

  if (!simulate) {
    const budgetCheck = await consumeTokens(businessId, capability, tokens);
    if (!budgetCheck.allowed) {
      return NextResponse.json({
        error: "Token budget exceeded",
        remaining: budgetCheck.remaining,
        resetIn: budgetCheck.resetIn,
      }, { status: 403 });
    }
  }

  await recordUsage(businessId, capability, tokens, true);

  return NextResponse.json({ success: true });
}