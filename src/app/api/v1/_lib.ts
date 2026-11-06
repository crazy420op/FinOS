// finOS public API — simple API-key auth + read endpoints over the seed store.
// In production these would query the database via Prisma; here we use the
// same in-memory store the UI uses so the API is fully functional.
//
// Auth: pass `x-api-key` header (or `?api_key=...`). The "demo" key below
// is a constant; production issues per-business keys stored hashed in DB.

import { NextRequest, NextResponse } from "next/server";
import { getServerStoreSnapshot } from "./snapshot";

const DEMO_API_KEY = "finos_demo_a7b2c9d4e8f1";

export function authenticate(req: NextRequest): boolean {
  const key = req.headers.get("x-api-key") ?? new URL(req.url).searchParams.get("api_key");
  if (!key) return false;
  // Constant-time-ish comparison
  if (key.length !== DEMO_API_KEY.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) {
    diff |= key.charCodeAt(i) ^ DEMO_API_KEY.charCodeAt(i);
  }
  return diff === 0;
}

export function apiError(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}

export function apiOk(data: unknown, meta?: Record<string, unknown>) {
  return NextResponse.json({ data, meta });
}

export async function withAuth(
  req: NextRequest,
  handler: (snapshot: ReturnType<typeof getServerStoreSnapshot>) => Promise<Response> | Response,
): Promise<Response> {
  if (!authenticate(req)) {
    return apiError(401, "unauthorized", "Missing or invalid API key. Pass x-api-key header.");
  }
  try {
    const snap = getServerStoreSnapshot();
    return await handler(snap);
  } catch (e) {
    return apiError(500, "internal_error", e instanceof Error ? e.message : "Unknown error");
  }
}

// CORS preflight-friendly headers — accepts any Response-like object
export function setCors<T extends Response>(res: T): T {
  res.headers.set("Access-Control-Allow-Origin", "*");
  res.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.headers.set("Access-Control-Allow-Headers", "Content-Type, x-api-key");
  return res;
}
