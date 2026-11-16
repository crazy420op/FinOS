# AI prominence rules

This is the design companion to ADR 0002. The product principle is:

> AI explains and prepares. FinOS rules; people decide and act.

Prominence is earned by verified evidence, not by model confidence. A card that
cannot name its source does not render.

## The five moments

| # | Moment | What the merchant sees | Why it earns the pixels |
|---|---|---|---|
| 1 | Dashboard, each morning | A "Today" card with up to three verified items and a checks-run footer | Answers "what needs me now?" without opening five modules |
| 2 | The module where the exception lives | One card with the count, amount, source and an existing action | Appears where the work is, not in a separate chatbot |
| 3 | Entry form, party selected | A collapsed party context strip: overdue, credit days, open invoices, last invoice date | Prevents a wrong credit decision at the moment of entry |
| 4 | Any screen, on demand | "AI assistant" in the topbar and command palette | One tap to explain or navigate; no badge, no nag |
| 5 | Month-end | A read-only review packet with five sourced sections and a human checklist | Turns closing into a guided review, not a hunt |

The entry strip is deterministic ledger context, not model output. It never
pre-fills a field. If it needs a model to work, it does not ship.

## The ladder

| Level | Surface | Entry condition | Cap |
|---|---|---|---|
| P0 | Hidden | No verified signal, or no permission | - |
| P1 | On demand | Always available; the user initiates | One topbar entry, no badge |
| P2 | Contextual | A deterministic signal is non-normal and the user can read it | One card per screen, dismissible for the session |
| P3 | Briefing | At least one P2 signal exists | Three signals plus a checks footer |
| P4 | Review | The user opens it; the period has activity | Five sections, read-only |
| P5 | Narration | Owner consent, server flag, healthy provider | One narration per card, same facts and actions |
| P6 | Proactive | **Not authorized** | New ADR, DPIA and CA sign-off |

P3 is the highest level on by default. P5 is off by default. P6 is out of scope.

## Budget

- One card per screen, up to three rows. Three rows are one element, not three cards.
- Dashboard: three signals maximum. One sentence, one amount, one action per row.
- No modal, auto-open, auto-scroll, auto-focus, sound or full-screen takeover.
- No badge count, red dot, pulsing animation or colour-only severity.
- No assistant element inside a form, above a money field, or between Review and Post.
- A card fits a 360 px viewport with no horizontal scroll; summary max two lines.
- Every card has a title, one fact, an as-of time, a source link, one allowed next
  step and an acknowledgement.
- Acknowledging is session-local. A financial exception remains visible in its
  module; it is never re-raised as a toast.
- "Local" means no external model. It does not mean offline.
- Hindi and English ship together. A missing translation falls back to English.

## Event and chronic

- **Event:** a failed import, a locked period, or a new reconciliation exception.
  Dismissing it for the session is a useful quality signal.
- **Chronic:** overdue receivables, payables due, low stock. In Indian B2B trade,
  30-60 day credit is normal. A merchant may see the same overdue party for weeks.
  Acknowledge it once; keep it quiet until the amount, count or state changes.

Measure dismissals on **new or changed** cards. Do not demote a working chronic
card because it was acknowledged every morning.

## Roles

| Role | Briefing | Module cards | Entry strip | Month-end | Narration consent |
|---|---|---|---|---|---|
| OWNER | Yes | Yes | Yes | Yes | Yes |
| ACCOUNTANT | Yes | Yes | Yes | Yes | Yes |
| STAFF | No financial cards; navigation/help only | No financial cards | Yes, if the user can open the party | No | No |
| SUPPORT | No merchant briefing; operations health only | No | No | No | No |

Permission filtering is server-side per signal. A denied report yields no card,
no count and no total. A count is not a safe fallback.

## States

Every card must ship: loading, empty (no verified issue), unavailable (source
failed), stale (source older than its budget), denied (role cannot read), and
acknowledged (quiet until change). A missing state is a blank card or, worse, a
false conclusion.

## Measurement

Hard gates: zero wrong-claim incidents, zero isolation defects, zero unauthorised
mutations, 100% source coverage, 100% no-AI parity.

Hypotheses: source-open rate >= 25%; new-signal dismiss < 40%; briefing opened
twice a week by >= 50% of pilot owners; exception resolution +20% vs baseline.

A high total dismissal rate on chronic cards is not a failure. A high dismissal
rate on new event cards is. If source-open is below 15% for two weeks, the card is
too prominent or not useful: demote it.

## Do not

- Do not add a permanent banner on every module.
- Do not add a red dot, badge count or "AI suggests" label to a money field.
- Do not let a model set severity, cadence or prominence.
- Do not auto-open a card, a drawer or a chat.
- Do not show a card to a role that cannot open its source.
- Do not claim "all clear" unless the named checks actually ran.
