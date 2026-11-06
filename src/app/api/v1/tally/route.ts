import { NextRequest } from "next/server";
import { withAuth, apiOk, setCors } from "../_lib";
import { buildTallyMastersXML, buildTallyVouchersXML, buildTallyDaybookXML } from "@/lib/tally";

export async function GET(req: NextRequest) {
  return setCors(await withAuth(req, (snap) => {
    const which = new URL(req.url).searchParams.get("which") ?? "all";
    let xml: string;
    if (which === "masters") {
      xml = buildTallyMastersXML(snap.parties, snap.accounts, snap.business);
    } else if (which === "vouchers") {
      xml = buildTallyVouchersXML({
        invoices: snap.invoices,
        bills: snap.bills,
        receipts: snap.receipts,
        payments: snap.payments,
        journals: snap.journals,
        parties: snap.parties,
        accounts: snap.accounts,
      });
    } else if (which === "daybook") {
      const from = new URL(req.url).searchParams.get("from") ?? "2026-10-01";
      const to = new URL(req.url).searchParams.get("to") ?? "2026-10-31";
      xml = buildTallyDaybookXML({
        journals: snap.journals,
        accounts: snap.accounts,
        fromDate: from,
        toDate: to,
      });
    } else {
      // all: masters + vouchers concatenated
      xml =
        buildTallyMastersXML(snap.parties, snap.accounts, snap.business) +
        "\n" +
        buildTallyVouchersXML({
          invoices: snap.invoices,
          bills: snap.bills,
          receipts: snap.receipts,
          payments: snap.payments,
          journals: snap.journals,
          parties: snap.parties,
          accounts: snap.accounts,
        });
    }
    return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
  }));
}
