import { authenticateRequest, AuthError } from "@/lib/server/auth";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return NextResponse.json({ data: (await authenticateRequest(request, undefined, { mutation: false })).view }); }
  catch (error) { const e = error instanceof AuthError ? error : new AuthError(401, "UNAUTHENTICATED", "Sign in to continue."); return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.status }); }
}
