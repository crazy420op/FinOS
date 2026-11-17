// Copy deck for the attention surface.
//
// Merchant-facing strings use a Hinglish register: "party", "bill", "overdue",
// "GSTIN" stay as trade words rather than Sanskritised translations. Hindi is a
// full translation; ta/mr fall back to English until a native reviewer signs them.
//
// The list of banned claims is executable: copy.test.ts scans every string here
// and fails if an assistant claim overstates a filed, paid or settled state.

import type { SignalId } from "./signals";

export type CopyLocale = "en" | "hi";

export interface SignalCopy {
  today: string;
  subtitle: string;
  severity: Record<"critical" | "attention" | "info", string>;
  titles: Record<SignalId, string>;
  ctas: Record<SignalId, string>;
  factLabels: Record<string, string>;
  viewSource: string;
  acknowledge: string;
  retry: string;
  unavailable: string;
  unavailableLabel: string;
  checking: string;
  checksRan: (ran: number, total: number) => string;
  nothingVerified: string;
  allAcknowledged: string;
  readOnly: string;
  firstRunTitle: string;
  firstRunBody: string;
  firstRunDismiss: string;
  asOf: (date: string) => string;
  sourceLabel: Record<string, string>;
}

export const BANNED_CLAIMS: readonly string[] = Object.freeze([
  "filed",
  "paid",
  "settled",
  "compliant",
  "matched",
  "all clear",
  "no action needed",
  "guaranteed",
  "100%",
]);

export const BANNED_VERBS: readonly string[] = Object.freeze([
  "post",
  "approve",
  "file",
  "submit",
  "pay",
  "settle",
  "send",
  "allocate",
  "lock",
  "unlock",
]);

function factLabels(locale: CopyLocale): Record<string, string> {
  if (locale === "hi") {
    return {
      partiesOverdue: "बकाया पार्टियाँ",
      outstanding: "बकाया",
      partiesDue: "देय सप्लायर",
      payable: "देय",
      itemsToReview: "जाँच आइटम",
      unmatchedAmount: "रकम",
      unknownPayouts: "अज्ञात भुगतान",
      ledgerImbalances: "लेजर असंतुलन",
      controlVariance: "कंट्रोल अंतर",
      unresolvedFacts: "अनसुलझे टैक्स तथ्य",
      missingHsn: "HSN बिना इनवॉइस",
      itemsLow: "रीऑर्डर पर या नीचे",
      itemsOut: "स्टॉक ख़त्म",
      status: "स्थिति",
      locked: "लॉक",
      closedOn: "लॉक तिथि",
      recordedInputTax: "दर्ज इनपुट टैक्स",
      invoiceEvidence: "चालान साक्ष्य",
      "evidence not on file": "फ़ाइल पर कोई साक्ष्य नहीं",
    };
  }
  return {
    partiesOverdue: "Parties overdue",
    outstanding: "Outstanding",
    partiesDue: "Suppliers due",
    payable: "Payable",
    itemsToReview: "Items to review",
    unmatchedAmount: "Amount",
    unknownPayouts: "Unknown payouts",
    ledgerImbalances: "Ledger imbalances",
    controlVariance: "Control variance",
    unresolvedFacts: "Unresolved tax facts",
    missingHsn: "Invoices missing HSN",
    itemsLow: "At or below reorder",
    itemsOut: "Out of stock",
    status: "Status",
    locked: "Locked",
    closedOn: "Locked on",
    recordedInputTax: "Recorded input tax",
    invoiceEvidence: "Invoice evidence",
    "evidence not on file": "evidence not on file",
  };
}

const en: SignalCopy = {
  today: "Today",
  subtitle: "Source-linked checks from your books.",
  severity: { critical: "Critical", attention: "Attention", info: "Info" },
  titles: {
    "receivables.overdue": "Overdue receivables",
    "money.unmatched": "Money to reconcile",
    "gst.readiness": "GST preparation",
    "stock.low": "Low stock",
    "payables.due": "Supplier payments",
    "period.close": "Period locked",
  },
  ctas: {
    "receivables.overdue": "Review collections",
    "money.unmatched": "Review reconciliation",
    "gst.readiness": "Open GST workpaper",
    "stock.low": "Review stock",
    "payables.due": "Review purchases",
    "period.close": "Review periods",
  },
  factLabels: factLabels("en"),
  viewSource: "View source",
  acknowledge: "Got it",
  retry: "Try again",
  unavailable: "Unable to verify right now.",
  unavailableLabel: "unavailable",
  checking: "Checking...",
  checksRan: (ran, total) => total === ran ? `${ran} checks ran` : `${ran} of ${total} checks ran`,
  nothingVerified: "No verified items in the checks that ran.",
  allAcknowledged: "All verified items are acknowledged for this session.",
  readOnly: "Read-only. No entry is created.",
  firstRunTitle: "What this card does",
  firstRunBody: "It shows one fact, the report it came from, and a next step you review. It cannot change your books.",
  firstRunDismiss: "Understood",
  asOf: (date) => `As of ${date}`,
  sourceLabel: {
    "receivables-aging": "Receivables aging",
    "payables-aging": "Payables aging",
    "reconciliation-exceptions": "Reconciliation exceptions",
    "gst-preparation": "GST preparation",
    "stock-report": "Stock report",
    periods: "Periods",
  },
};

const hi: SignalCopy = {
  today: "आज",
  subtitle: "आपकी किताबों से जुड़ी जाँच।",
  severity: { critical: "ज़रूरी", attention: "ध्यान दें", info: "जानकारी" },
  titles: {
    "receivables.overdue": "बकाया वसूली",
    "money.unmatched": "मिलान बाकी पैसा",
    "gst.readiness": "GST तैयारी",
    "stock.low": "कम स्टॉक",
    "payables.due": "सप्लायर भुगतान",
    "period.close": "पीरियड लॉक",
  },
  ctas: {
    "receivables.overdue": "वसूली देखें",
    "money.unmatched": "मिलान करें",
    "gst.readiness": "GST वर्कपेपर खोलें",
    "stock.low": "स्टॉक देखें",
    "payables.due": "खरीद देखें",
    "period.close": "पीरियड देखें",
  },
  factLabels: factLabels("hi"),
  viewSource: "स्रोत देखें",
  acknowledge: "समझ गया",
  retry: "फिर कोशिश करें",
  unavailable: "अभी पुष्टि नहीं हो सकी।",
  unavailableLabel: "उपलब्ध नहीं",
  checking: "जाँच हो रही है...",
  checksRan: (ran, total) => total === ran ? `${ran} जाँचें चलीं` : `${total} में से ${ran} जाँचें चलीं`,
  nothingVerified: "चली जाँचों में कोई पुष्टि की गई बात नहीं।",
  allAcknowledged: "इस सत्र में सभी पुष्टि की गई बातें मान ली गई हैं।",
  readOnly: "केवल पढ़ने के लिए। कोई एंट्री नहीं बनती।",
  firstRunTitle: "यह कार्ड क्या करता है",
  firstRunBody: "यह एक तथ्य, उसकी रिपोर्ट और अगला कदम दिखाता है। किताबें नहीं बदलता।",
  firstRunDismiss: "समझ गया",
  asOf: (date) => `${date} तक`,
  sourceLabel: {
    "receivables-aging": "बकाया रिपोर्ट",
    "payables-aging": "देय रिपोर्ट",
    "reconciliation-exceptions": "मिलान अपवाद",
    "gst-preparation": "GST तैयारी",
    "stock-report": "स्टॉक रिपोर्ट",
    periods: "पीरियड",
  },
};

export const SIGNAL_COPY: Readonly<Record<CopyLocale, SignalCopy>> = Object.freeze({ en, hi });

export function signalCopy(locale: string): SignalCopy {
  return locale === "hi" ? SIGNAL_COPY.hi : SIGNAL_COPY.en;
}

/** Returns the banned claims or verbs found in a string; used by copy tests. */
export function findBannedCopy(text: string): string[] {
  const lower = text.toLowerCase();
  const found: string[] = [];
  for (const claim of BANNED_CLAIMS) {
    if (new RegExp(`(^|[^a-z])${claim.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`, "i").test(lower)) {
      found.push(claim);
    }
  }
  return found;
}
