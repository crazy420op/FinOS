import { NextRequest } from "next/server";
import { withAuth, apiOk, setCors } from "../_lib";
import { buildReminderQueue } from "@/lib/reminders";

export async function GET(req: NextRequest) {
  return setCors(await withAuth(req, (snap) => {
    const today = new URL(req.url).searchParams.get("today") ?? new Date().toISOString().slice(0, 10);
    const upiId = new URL(req.url).searchParams.get("upi_id") ?? snap.business.upiId ?? "";
    const queue = buildReminderQueue({
      invoices: snap.invoices,
      parties: snap.parties,
      business: snap.business,
      today,
      upiId,
    });
    return apiOk(queue, { count: queue.length });
  }, "collect.view"));
}
