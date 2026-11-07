// POST /api/v1/reminders/send — WhatsApp / SMS reminder dispatch (simulated).
// Body: { invoiceId, channel: "whatsapp" | "sms" }
// Builds the message from the aging-appropriate template and returns a
// wa.me deep link (WhatsApp) so the demo can actually open WhatsApp with
// the message pre-filled. In production the WhatsApp Cloud API / MSG91
// adapters send server-side; the response shape is identical.
import { NextRequest, NextResponse } from "next/server";
import { apiError, handleApiError, requireApiOrSession } from "../../_lib";
import { optionalEnum } from "@/lib/server/commands";
import { loadWorkspace } from "@/lib/server/workspace";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { REMINDER_TEMPLATES, renderTemplate, buildWhatsAppDeepLink } from "@/lib/reminders";
import { invoiceOutstanding } from "@/lib/invoiceBalance";

export async function POST(req: NextRequest) {
  try {
  const { businessId, business } = await requireApiOrSession(req, "collect.record");
  if (process.env.NODE_ENV === "production") {
    return apiError(501, "REMINDER_PROVIDER_NOT_CONFIGURED", "Reminder delivery provider is not configured. No message was sent.");
  }
  const body = await req.json().catch(() => ({}));
  const invoiceId = body.invoiceId;
  const channel = (optionalEnum(body, "channel", ["WHATSAPP", "SMS"] as const) ?? "WHATSAPP").toLowerCase() as "whatsapp" | "sms";
  if (!invoiceId) {
    return apiError(400, "bad_request", "Body must be { invoiceId, channel? }");
  }
  const state = buildUiSnapshot(await loadWorkspace(businessId), business);
  const inv = state.invoices.find((i) => i.id === invoiceId || i.number === invoiceId);
  if (!inv) {
    return apiError(404, "not_found", `Invoice ${invoiceId} not found`);
  }
  const party = state.parties.find((p) => p.id === inv.partyId);
  if (!party) {
    return apiError(404, "not_found", `Party for invoice ${inv.number} not found`);
  }
  if (!party.phone) {
    return apiError(400, "bad_request", `Party ${party.name} has no phone number`);
  }

  // Pick template by aging (same logic as the reminder queue builder)
  const dueDate = inv.dueDate ?? inv.date;
  const diff = daysBetween(new Date().toISOString().slice(0, 10), dueDate);
  const tplId =
    diff > 0
      ? "wa_en_before"
      : diff === 0 || diff === -1
        ? "wa_en_on_due"
        : diff <= -7
          ? "wa_en_overdue_7"
          : "wa_en_overdue_3";
  const template = REMINDER_TEMPLATES.find((t) => t.id === tplId) ?? REMINDER_TEMPLATES[0];

  const dueAmt = invoiceOutstanding(inv);
  if (dueAmt === 0) return apiError(400, "already_settled", "Invoice has no remaining balance");
  const upiId = business.upiId ?? "";
  const upiLink = upiId ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(state.business.name)}&am=${(dueAmt / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(inv.number)}` : "";
  const { body: message } = renderTemplate(template, {
    name: party.name,
    invoice_no: inv.number,
    amount: `₹${(dueAmt / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`,
    due_date: dueDate,
    business_name: state.business.name,
    upi_link: upiLink,
  });

  const waLink = buildWhatsAppDeepLink(party.phone, message);

  return NextResponse.json({
    data: {
      ok: true,
      channel,
      party: party.name,
      phone: party.phone,
      invoice: inv.number,
      templateId: template.id,
      message,
      waLink,
      providerRef: `SIM-${Date.now().toString(36).toUpperCase()}`,
      sentAt: new Date().toISOString(),
      note: "Simulated dispatch — open waLink to send via WhatsApp for real",
    },
  });
  } catch (error) { return handleApiError(error); }
}

function daysBetween(a: string, b: string): number {
  const d1 = new Date(a + "T00:00:00").getTime();
  const d2 = new Date(b + "T00:00:00").getTime();
  return Math.round((d2 - d1) / 86_400_000);
}
