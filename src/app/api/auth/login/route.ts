import { AuthError, csrfCookie, login, sameOrigin, sessionCookie } from "@/lib/server/auth";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) throw new AuthError(403, "FORBIDDEN", "Cross-origin sign-in is not allowed.");
    const body = await request.json() as { email?: unknown; password?: unknown; businessId?: unknown };
    if (typeof body.email !== "string" || typeof body.password !== "string") throw new AuthError(400, "BAD_REQUEST", "Email and password are required.");
    const result = await login(body.email, body.password, typeof body.businessId === "string" ? body.businessId : undefined, { ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(), userAgent: request.headers.get("user-agent") ?? undefined });
    const response = NextResponse.json({ data: { signedIn: true, expiresAt: result.expiresAt.toISOString() } });
    response.headers.append("Set-Cookie", sessionCookie(result.token));
    response.headers.append("Set-Cookie", csrfCookie(result.csrfToken));
    return response;
  } catch (error) {
    const e = error instanceof AuthError ? error : new AuthError(500, "BAD_REQUEST", "Unable to sign in.");
    const response = NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.status });
    if (e.retryAfterSeconds) response.headers.set("Retry-After", String(e.retryAfterSeconds));
    return response;
  }
}
