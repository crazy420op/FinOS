// Reminders — WhatsApp + SMS + email templates for collection follow-up.
// Sends via WhatsApp Business API (production), WhatsApp deep links (demo / mobile),
// or any SMS gateway (MSG91, TextLocal, Kaleyra — adapters stubbed).
//
// For demo / local: we generate wa.me deep links that open WhatsApp with a
// pre-filled message. For production: drop in credentials + use the queue.

import type { Business, Invoice, Party } from "./types";
import { formatINR } from "./money";
import { invoiceOutstanding } from "./invoiceBalance";

export type ReminderChannel = "whatsapp" | "sms" | "email";

export interface ReminderTemplate {
  id: string;
  channel: ReminderChannel;
  language: "en" | "hi" | "ta" | "mr";
  trigger: "before_due" | "on_due" | "after_due_3d" | "after_due_7d" | "after_due_15d" | "manual";
  subject?: string;
  body: string; // may contain {{name}}, {{invoice_no}}, {{amount}}, {{due_date}}, {{business_name}}, {{upi_link}}
}

export interface ReminderQueueItem {
  id: string;
  partyId: string;
  invoiceId: string;
  channel: ReminderChannel;
  scheduledAt: string;
  status: "queued" | "sent" | "failed" | "delivered" | "read";
  templateId: string;
  variables: Record<string, string>;
}

// --- Templates ---

export const REMINDER_TEMPLATES: ReminderTemplate[] = [
  {
    id: "wa_en_before",
    channel: "whatsapp",
    language: "en",
    trigger: "before_due",
    body: `Hi {{name}}, this is a friendly reminder that invoice {{invoice_no}} for {{amount}} is due on {{due_date}}. Pay via {{upi_link}}. Thank you! — {{business_name}}`,
  },
  {
    id: "wa_en_on_due",
    channel: "whatsapp",
    language: "en",
    trigger: "on_due",
    body: `Hello {{name}}, your invoice {{invoice_no}} of {{amount}} is due today. Kindly arrange payment. UPI: {{upi_link}} — {{business_name}}`,
  },
  {
    id: "wa_en_overdue_3",
    channel: "whatsapp",
    language: "en",
    trigger: "after_due_3d",
    body: `Dear {{name}}, invoice {{invoice_no}} for {{amount}} was due on {{due_date}} (3 days ago). Please arrange payment at your earliest. UPI: {{upi_link}} — {{business_name}}`,
  },
  {
    id: "wa_en_overdue_7",
    channel: "whatsapp",
    language: "en",
    trigger: "after_due_7d",
    body: `Dear {{name}}, invoice {{invoice_no}} for {{amount}} is now 7 days overdue. Request immediate payment to avoid late fees. UPI: {{upi_link}} — {{business_name}}`,
  },
  {
    id: "sms_en_overdue",
    channel: "sms",
    language: "en",
    trigger: "after_due_7d",
    body: `Reminder: Invoice {{invoice_no}} of {{amount}} is overdue. Pay now: {{upi_link}} - {{business_name}}`,
  },
  {
    id: "wa_hi_overdue",
    channel: "whatsapp",
    language: "hi",
    trigger: "after_due_3d",
    body: `प्रिय {{name}}, चालान {{invoice_no}} की राशि {{amount}} देय थी {{due_date}} को (3 दिन पहले)। कृपया शीघ्र भुगतान करें। UPI: {{upi_link}} — {{business_name}}`,
  },
  {
    id: "wa_en_manual",
    channel: "whatsapp",
    language: "en",
    trigger: "manual",
    body: `Hi {{name}}, gentle reminder about invoice {{invoice_no}} ({{amount}}) due {{due_date}}. Thanks for your business! — {{business_name}}`,
  },
];

// --- Variable interpolation ---

export function renderTemplate(
  tpl: ReminderTemplate,
  vars: {
    name: string;
    invoice_no: string;
    amount: string; // already formatted
    due_date: string;
    business_name: string;
    upi_link?: string;
  },
): { subject?: string; body: string } {
  const subject = tpl.subject?.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k as keyof typeof vars] ?? "");
  const body = tpl.body.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k as keyof typeof vars] ?? "");
  return { subject, body };
}

// --- WhatsApp deep link (works on mobile & web.whatsapp.com) ---

export function buildWhatsAppDeepLink(phone: string, message: string): string {
  // Normalize phone: strip +, spaces, leading 0 (replace with 91)
  const cleaned = phone.replace(/[^\d]/g, "").replace(/^0/, "91");
  return `https://wa.me/${cleaned}?text=${encodeURIComponent(message)}`;
}

// --- SMS gateway stubs ---

export interface SmsAdapter {
  send(to: string, message: string): Promise<{ id: string; status: "sent" | "failed" }>;
}

export class MSG91Adapter implements SmsAdapter {
  constructor(private authKey: string, private senderId: string = "FINOSM") {}
  async send(to: string, message: string) {
    // Real implementation: POST https://api.msg91.com/api/v5/flow/
    console.warn("MSG91Adapter.send called but credentials are stubs");
    return { id: `stub_${Date.now()}`, status: "sent" as const };
  }
}

export class TextLocalAdapter implements SmsAdapter {
  constructor(private apiKey: string, private sender: string = "FINOSM") {}
  async send(to: string, message: string) {
    console.warn("TextLocalAdapter.send called but credentials are stubs");
    return { id: `stub_${Date.now()}`, status: "sent" as const };
  }
}

// --- WhatsApp Business API adapter ---

export interface WhatsAppAdapter {
  send(to: string, templateName: string, language: string, params: Record<string, string>): Promise<{ id: string; status: "sent" | "failed" }>;
}

export class WhatsAppCloudAdapter implements WhatsAppAdapter {
  constructor(
    private phoneNumberId: string,
    private accessToken: string,
  ) {}
  async send(to: string, templateName: string, language: string, params: Record<string, string>) {
    // Real implementation: POST https://graph.facebook.com/v18.0/{phoneNumberId}/messages
    console.warn("WhatsAppCloudAdapter.send called but credentials are stubs");
    return { id: `stub_${Date.now()}`, status: "sent" as const };
  }
}

// --- Queue builder: given invoices + business, produce reminder queue ---

export function buildReminderQueue(args: {
  invoices: Invoice[];
  parties: Party[];
  business: Business;
  today: string; // YYYY-MM-DD
  upiId: string;
}): ReminderQueueItem[] {
  const { invoices, parties, business, today, upiId } = args;
  const partyById = new Map(parties.map((p) => [p.id, p]));
  const queue: ReminderQueueItem[] = [];

  for (const inv of invoices) {
    if (inv.status !== "posted") continue;
    const outstanding = invoiceOutstanding(inv);
    if (outstanding <= 0) continue;
    const party = partyById.get(inv.partyId);
    if (!party || !party.phone) continue;

    const dueDate = inv.dueDate ?? inv.date;
    const diff = daysBetween(today, dueDate); // negative = overdue

    // Pick the right template
    let template: ReminderTemplate | undefined;
    if (diff === 1) {
      // Due tomorrow — the on_due template would say "due today", so use the
      // pre-due template ("due on <date>"), which otherwise never got picked.
      template = REMINDER_TEMPLATES.find((t) => t.id === "wa_en_before");
    } else if (diff === 0 || diff === -1) {
      // Due today or 1 day past due — on_due template
      template = REMINDER_TEMPLATES.find((t) => t.id === "wa_en_on_due");
    } else if (diff <= -7) {
      template = REMINDER_TEMPLATES.find((t) => t.id === "wa_en_overdue_7");
    } else if (diff <= -3) {
      template = REMINDER_TEMPLATES.find((t) => t.id === "wa_en_overdue_3");
    }
    if (!template) continue;

    const amount = formatINR(outstanding);
    // pa must be encoded just like the reminder send route does
    const upiLink = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(business.name)}&am=${(outstanding / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(inv.number)}`;

    const vars = {
      name: party.name,
      invoice_no: inv.number,
      amount,
      due_date: dueDate,
      business_name: business.name,
      upi_link: upiLink,
    };

    const rendered = renderTemplate(template, vars);

    queue.push({
      id: `rem_${inv.id}_${template.id}`,
      partyId: party.id,
      invoiceId: inv.id,
      channel: template.channel,
      scheduledAt: today,
      status: "queued",
      templateId: template.id,
      variables: { ...vars, body: rendered.body },
    });
  }

  return queue;
}

// --- Helpers ---

function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string): number {
  const d1 = new Date(a + "T00:00:00").getTime();
  const d2 = new Date(b + "T00:00:00").getTime();
  return Math.round((d2 - d1) / 86_400_000);
}
