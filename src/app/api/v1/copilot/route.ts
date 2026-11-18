import { NextResponse } from "next/server";
import { apiError, handleApiError, requireAuth } from "../_lib";

export const runtime = "nodejs";

// Legacy endpoint: removed in favour of the deterministic local assistant and
// the opt-in narration flow. Returns 410 Gone to signal permanent removal.
export async function POST(request: Request) {
  return apiError(410, "GONE", "This endpoint is deprecated. Use the local assistant surfaces or the consent-gated narration flow.");
}
