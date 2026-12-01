import { NextRequest } from "next/server";
import { kolkataToday } from "@finos/domain/dates";
import { withAuth, apiOk, setCors } from "../_lib";
import { buildGstr1JSON } from "@/lib/gstr";

export async function GET(req: NextRequest) {
  return setCors(await withAuth(req, (snap) => {
    const period = new URL(req.url).searchParams.get("period") ?? kolkataToday().slice(0, 7);
    return apiOk(buildGstr1JSON(snap.business, snap.invoices, period));
  }, "gst.view"));
}
