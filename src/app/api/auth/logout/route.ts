import { clearCsrfCookie, clearSessionCookie, csrfTokenFromRequest, revokeSession, sameOrigin, sessionTokenFromRequest } from "@/lib/server/auth";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const csrfCookie = request.headers.get("cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith("finos_csrf="))?.slice("finos_csrf=".length);
  if (!sameOrigin(request) || !csrfCookie || decodeURIComponent(csrfCookie) !== csrfTokenFromRequest(request)) {
    return NextResponse.json({ error: { code: "FORBIDDEN", message: "CSRF validation failed." } }, { status: 403 });
  }
  await revokeSession(sessionTokenFromRequest(request));
  const response = NextResponse.json({ data: { signedOut: true } });
  response.headers.append("Set-Cookie", clearSessionCookie());
  response.headers.append("Set-Cookie", clearCsrfCookie());
  return response;
}
