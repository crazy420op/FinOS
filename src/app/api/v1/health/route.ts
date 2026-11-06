import { NextResponse } from "next/server";
import { pg } from "@/lib/server/pg";

export async function GET() {
  try {
    await pg().pool.query("SELECT 1");
    return NextResponse.json({ status: "ok", service: "finOS Public API", time: new Date().toISOString() });
  } catch {
    return NextResponse.json({ status: "unavailable", service: "finOS Public API", time: new Date().toISOString() }, { status: 503 });
  }
}
