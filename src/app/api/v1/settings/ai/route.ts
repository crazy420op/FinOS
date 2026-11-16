import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/types/next-auth-next";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { getAiConsent, setAiConsent, revokeAiConsent } from "@/lib/server/ai/consent";
import { db } from "@/lib/server/db";
import { AuditEvent } from "@/lib/server/audit";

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
  return NextResponse.json(consent);
}

export async function PUT(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner permission required" }, { status: 403 });
  }

  const businessId = session.user.businessId;
  if (!businessId) {
    return NextResponse.json({ error: "No business context" }, { status: 400 });
  }

  const { narrationEnabled, providerEnabled, dataClasses } = await request.json();

  // Validate data classes against allowed set
  const allowedClasses = ["invoice", "party", "gst", "payment", "receipt", "bank"];
  const validClasses = dataClasses.filter((c: string) => allowedClasses.includes(c));

  const consent = await setAiConsent(
    businessId,
    Boolean(narrationEnabled),
    Boolean(providerEnabled),
    validClasses,
    session.user.id,
  );

  return NextResponse.json(consent);
}

export async function DELETE(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Owner permission required" }, { status: 403 });
  }

  const businessId = session.user.businessId;
  if (!businessId) {
    return NextResponse.json({ error: "No business context" }, { status: 400 });
  }

  await revokeAiConsent(businessId, session.user.id);

  return NextResponse.json({ message: "Consent revoked" });
}