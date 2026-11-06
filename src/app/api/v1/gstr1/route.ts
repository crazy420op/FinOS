import { NextRequest } from "next/server";
import { withAuth, apiOk, setCors } from "../_lib";
import { buildGstr1JSON } from "@/lib/gstr";

export async function GET(req: NextRequest) {
  return setCors(await withAuth(req, (snap) => {
    const period = new URL(req.url).searchParams.get("period") ?? "2026-10";
    return apiOk(buildGstr1JSON(snap.business, snap.invoices, period));
  }));
}
