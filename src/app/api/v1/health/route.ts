import { NextResponse } from "next/server";
import { pg } from "@/lib/server/pg";
import { authPool } from "@/lib/server/authDb";
import { assertRuntimeRole } from "@finos/database";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    if (process.env.NODE_ENV === "production") {
      await Promise.all([assertRuntimeRole(pg().pool, "workspace"), assertRuntimeRole(authPool(), "identity")]);
    } else {
      await pg().pool.query("SELECT 1");
    }
    return NextResponse.json({ status: "ok", service: "finOS Public API", time: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ status: "unavailable", service: "finOS Public API", time: new Date().toISOString() }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
