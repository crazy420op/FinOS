import { clearCsrfCookie, clearSessionCookie, cookieFromRequest, CSRF_COOKIE, csrfTokenFromRequest, revokeSession, sameOrigin, sessionTokenFromRequest } from "@/lib/server/auth";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const csrfCookie = cookieFromRequest(request, CSRF_COOKIE);
  if (!sameOrigin(request) || !csrfCookie || csrfCookie !== csrfTokenFromRequest(request)) {
    return NextResponse.json({ error: { code: "FORBIDDEN", message: "CSRF validation failed." } }, { status: 403 });
  }
  await revokeSession(sessionTokenFromRequest(request));
  const response = NextResponse.json({ data: { signedOut: true } });
  response.headers.append("Set-Cookie", clearSessionCookie());
  response.headers.append("Set-Cookie", clearCsrfCookie());
  return response;
}
