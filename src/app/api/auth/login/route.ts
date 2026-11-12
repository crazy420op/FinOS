import { AuthError, csrfCookie, login, sameOrigin, sessionCookie } from "@/lib/server/auth";
import { NextResponse } from "next/server";
import { PayloadTooLargeError, readLimitedText } from "@/lib/server/requestBody";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) throw new AuthError(403, "FORBIDDEN", "Cross-origin sign-in is not allowed.");
    const raw = await readLimitedText(request, 16_384);
    let body: { email?: unknown; password?: unknown; businessId?: unknown } | null;
    try { body = JSON.parse(raw); } catch { throw new AuthError(400, "BAD_REQUEST", "Email and password are required."); }
    if (!body || typeof body.email !== "string" || typeof body.password !== "string") throw new AuthError(400, "BAD_REQUEST", "Email and password are required.");
    // x-real-ip is set by the hosting platform and is the only server-derived
    // client IP we trust. x-forwarded-for is client-controlled, so it is never
    // used for security decisions (the login lockout keys on the email, see
    // auth.ts) and is kept only as session audit metadata.
    const ip = request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined;
    const result = await login(body.email, body.password, typeof body.businessId === "string" ? body.businessId : undefined, { ip, userAgent: request.headers.get("user-agent") ?? undefined });
    const response = NextResponse.json({ data: { signedIn: true, expiresAt: result.expiresAt.toISOString() } });
    response.headers.append("Set-Cookie", sessionCookie(result.token));
    response.headers.append("Set-Cookie", csrfCookie(result.csrfToken));
    return response;
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return NextResponse.json({ error: { code: "PAYLOAD_TOO_LARGE", message: error.message } }, { status: 413 });
    const e = error instanceof AuthError ? error : new AuthError(500, "BAD_REQUEST", "Unable to sign in.");
    const response = NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.status });
    if (e.retryAfterSeconds) response.headers.set("Retry-After", String(e.retryAfterSeconds));
    return response;
  }
}
