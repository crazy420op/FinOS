import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (request.method === "OPTIONS" && path.startsWith("/api/")) {
    const response = new NextResponse(null, { status: 204 });
    response.headers.set("Access-Control-Allow-Origin", "*");
    response.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    response.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, x-api-key, x-csrf-token, x-business-id, idempotency-key");
    return response;
  }
  const staticAsset = /\.(?:ico|png|jpe?g|gif|webp|svg|css|js|woff2?|map|txt)$/i.test(path);
  if (path === "/login" || path.startsWith("/api/auth/") || path === "/api/v1/health" || path === "/api/docs" || path.startsWith("/_next/") || staticAsset) return NextResponse.next();
  if (!request.cookies.get("finos_session")) {
    const hasApiCredential = Boolean(request.headers.get("x-api-key") || request.headers.get("authorization")?.match(/^Bearer\s+\S+/i));
    if (path.startsWith("/api/") && !hasApiCredential) return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: "Sign in or provide an API key to continue." } }, { status: 401 });
    if (path.startsWith("/api/")) return NextResponse.next();
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
