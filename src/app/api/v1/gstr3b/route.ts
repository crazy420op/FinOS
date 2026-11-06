import { NextRequest } from "next/server";
import { withAuth, apiOk, setCors } from "../_lib";
import { buildGstr3BJSON } from "@/lib/gstr";

export async function GET(req: NextRequest) {
  return setCors(await withAuth(req, (snap) => {
    const period = new URL(req.url).searchParams.get("period") ?? new Date().toISOString().slice(0, 7);
    return apiOk(buildGstr3BJSON(snap.business, snap.invoices, snap.bills, snap.journals, snap.accounts, period));
  }, "gst.view"));
}
