import { type NextRequest, NextResponse } from "next/server";

const SESSION_COOKIE = "finos_session";

/**
 * Keep the authenticated app shell from mounting without a session. The API
 * still validates the opaque token against Postgres; this cheap boundary check
 * only prevents the dashboard from entering a permanent 401/loading state.
 */
export function proxy(request: NextRequest) {
  if (!request.cookies.has(SESSION_COOKIE)) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/"],
};
