import { NextRequest } from "next/server";
import { kolkataToday } from "@finos/domain/dates";
import { withAuth, apiOk, setCors } from "../_lib";
import { buildGstr3BJSON } from "@/lib/gstr";

export async function GET(req: NextRequest) {
  return setCors(await withAuth(req, (snap) => {
    const period = new URL(req.url).searchParams.get("period") ?? kolkataToday().slice(0, 7);
    return apiOk(buildGstr3BJSON(snap.business, snap.invoices, snap.bills, snap.journals, snap.accounts, period));
  }, "gst.view"));
}
