// /api/v1/state — workspace snapshot persistence.
//   GET: full snapshot from SQLite (auto-seeds on first run). No API key needed
//        so the client store can hydrate on boot.
//   PUT: replaces the whole snapshot (client auto-sync). Requires x-api-key.
import { NextRequest, NextResponse } from "next/server";
import { authenticate, apiError } from "../_lib";
import { loadState, saveState, type PersistedState } from "@/lib/server/stateRepo";

export async function GET() {
  try {
    const state = await loadState();
    return NextResponse.json({ data: state });
  } catch (e) {
    return NextResponse.json(
      { error: { code: "internal_error", message: e instanceof Error ? e.message : "Unknown" } },
      { status: 500 },
    );
  }
}

export async function PUT(req: NextRequest) {
  if (!authenticate(req)) {
    return apiError(401, "unauthorized", "Missing or invalid API key. Pass x-api-key header.");
  }
  try {
    const body = (await req.json()) as { data?: PersistedState };
    if (!body?.data?.business) {
      return apiError(400, "bad_request", "Body must be { data: PersistedState }");
    }
    await saveState(body.data);
    return NextResponse.json({ data: { saved: true } });
  } catch (e) {
    return apiError(500, "internal_error", e instanceof Error ? e.message : "Unknown");
  }
}
