# Assistant copy deck

Approval: founder pending; named CA pending. `src/lib/ai/copy.ts` is the executable
deck. This page records the rules a reviewer applies to it.

## Register

Merchant surfaces use Hinglish trade words - **party, bill, overdue, GSTIN, HSN,
challan, rate, stock**. They do not use Sanskritised translations. Accountant
surfaces may use English accounting terms.

English and Hindi ship together. Tamil and Marathi fall back to English until a
native reviewer signs them; a missing key falls back to English, never to a blank
card.

## Allowed

- "3 parties are overdue."
- "INR 1,24,500.00 is outstanding."
- "Source: Receivables aging, as of 31 Oct 2026."
- "Review collections."
- "This is a preparation view. Nothing has been filed."
- "Unable to verify. The receivables report is unavailable."
- "No verified items in the checks that ran."

## Banned as assistant claims

filed, paid, settled, compliant, matched, all clear, no action needed, guaranteed,
100%, AI accountant, we checked your books.

Also banned: "I checked", "I fixed", "I reconciled", "you should" followed by a
financial decision, a confidence percentage, and any number the model produced.

## Rules

- A fact comes from the server. The client never rounds, abbreviates or converts it.
- A money string carries `INR` and Indian grouping; a count is a separate fact.
- The source label and the as-of date are always visible.
- A stale, denied or failed read says "Unable to verify". It does not say "all clear".
- "Preparation" is not "filing". "Verified receipt" is not "settlement". "Matched"
  is not "collected".
- A chronic overdue is acknowledged, not dismissed. The copy does not shame the
  merchant or the party.
- No customer name in a narration payload; no amount, ID, note or attachment either.
- The entry strip says "Read-only. This does not fill or change any field." It never
  presents itself as a suggestion.

## Hindi examples

| English | Hindi |
|---|---|
| Today | आज |
| Overdue receivables | बकाया वसूली |
| Money to reconcile | मिलान बाकी पैसा |
| GST preparation | GST तैयारी |
| Low stock | कम स्टॉक |
| Supplier payments | सप्लायर भुगतान |
| Period locked | पीरियड लॉक |
| Review collections | वसूली देखें |
| Review reconciliation | मिलान करें |
| Open GST workpaper | GST वर्कपेपर खोलें |
| View source | स्रोत देखें |
| Got it | समझ गया |
| Unable to verify right now. | अभी पुष्टि नहीं हो सकी। |
| Read-only. No entry is created. | केवल पढ़ने के लिए। कोई एंट्री नहीं बनती। |
| Parties overdue | बकाया पार्टियाँ |
| Outstanding | बकाया |
| Items to review | जाँच आइटम |

## Review checklist

- [ ] No banned claim on an unpaid invoice, an unfiled return or an unmatched receipt.
- [ ] Every number can be traced to the named source.
- [ ] Hindi is reviewed by a native speaker; trade words are not over-translated.
- [ ] 360 px: no truncation, no horizontal scroll, actions reachable.
- [ ] Screen reader: the title, severity, facts, source link and action are announced in order.
- [ ] A failed source renders "Unable to verify", not the last value.
- [ ] A locked period renders an explanation, not a dead button.
- [ ] The CA signs any GST, ITC or payment wording.

Sign-off: founder __________  date __________

CA __________  date __________
