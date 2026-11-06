import { clearCsrfCookie, clearSessionCookie, revokeSession, sessionTokenFromRequest } from "@/lib/server/auth";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  await revokeSession(sessionTokenFromRequest(request));
  const response = NextResponse.json({ data: { signedOut: true } });
  response.headers.append("Set-Cookie", clearSessionCookie());
  response.headers.append("Set-Cookie", clearCsrfCookie());
  return response;
}
