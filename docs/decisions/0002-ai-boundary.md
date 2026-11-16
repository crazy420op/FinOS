# ADR 0002 - AI boundary and prominence

- **Status:** Proposed. Needs founder approval and the named CA's copy sign-off.
- **Date:** 16 November 2026.
- **Supersedes:** nothing. Clarifies the local assistant A/B record.
- **Related:** `docs/proposals/safe-ai-assistance-plan.md`, `docs/ai/prominence.md`, `docs/ai/copy.md`.

## Context

FinOS already has a working local assistant: a closed action catalogue with no
mutation IDs, input guardrails, PII redaction, deterministic intent routing, six
source-linked report explanations, a fresh-session check before opening a form
or export, and an optional OpenAI-compatible provider adapter.

What it did not have was an operating boundary written down as a product
decision, or a rule for how prominent the assistant should be. A permanent
banner on every module promised a briefing but opened one profit-and-loss
explanation. That is prominence without evidence, and it teaches merchants to
ignore the surface.

This ADR records the boundary. It is deliberately conservative: the assistant
explains and prepares; FinOS rules and people decide and act.

## Decision

1. **No financial authority.** The assistant cannot post, approve, pay, allocate,
   send, file, lock or unlock. The catalogue remains a closed allowlist with no
   mutation action ID. Opening an existing form or export is navigation, not a
   mutation; the human still submits it.
2. **Server-computed facts only.** Every finding is computed by the signal engine
   from an existing authorised report read. A model may rephrase an
   already-approved sentence. It may not calculate a number, choose a party, or
   discover a finding.
3. **Every finding has evidence.** A finding carries a signal ID, severity,
   cadence, period, as-of time, 1-4 exact facts, a source label and path, one
   allowlisted next action, and an acknowledgement key. No source means
   "Unable to verify", not a conclusion.
4. **Prominence is a level, not a quantity.** P0 hidden, P1 on demand, P2 one
   contextual card, P3 dashboard briefing, P4 month-end review, P5 optional
   narration, P6 proactive. P6 is not authorized. Evidence earns pixels; model
   confidence earns none.
5. **Event versus chronic.** An event signal (failed import, locked period) is
   dismissible for the session. A chronic signal (overdue receivables, payable,
   low stock) is acknowledged and stays quiet until the amount, count or state
   changes. Dismissing a chronic card is not a quality signal.
6. **Remote narration is off by default.** It requires a per-business owner
   consent, a server flag, a zero-training and zero-retention provider DPA, a
   named subprocessor and region, and counsel review of the DPDP position. Until
   all of that exists, narration stays off. The product remains fully usable
   locally.
7. **No model output in a control.** No model value reaches a form field, a
   clipboard payment summary, a customer reminder, an export or a PDF. Those use
   deterministic templates.
8. **Fail closed.** A denied, stale, malformed or unavailable source omits the
   finding. It never guesses. AI failure never blocks a financial workflow.
9. **Attributable changes.** A model, prompt, template, threshold or copy change is
   a behaviour change: version bump, eval run, one-business canary, recorded
   rollback point, CA review if it touches GST or payment wording.
10. **Clean room.** No AGPL or unlicensed code is copied into FinOS. Bigcapital is
    a benchmark, not a source. Patterns are learned; implementations are ours.

## Consequences

- A new server signal feed and a dashboard briefing are required. Module cards
  stay conditional and capped.
- The global `AssistantBriefing` banner is removed. Discoverability moves to the
  dashboard card, the topbar "AI assistant" launcher and the command palette.
- The legacy `POST /api/v1/copilot` endpoint must be gated by `reports.view`, owner
  consent and a deployment flag, or removed from the pilot build. Authentication
  alone is not sufficient.
- Tests must cover permission, period lock, tenant mismatch, stale source,
  malformed payload, empty model output and banned claims. A green build without
  those cases is not evidence.
- A five-to-ten merchant pilot cannot prove retention. Rate targets are hypotheses.

## Alternatives considered

- **Chatbot-first assistant.** Rejected: it moves authority to the model and
  makes evidence optional.
- **Keep the global banner and add more AI copy.** Rejected: it is prominence
  without value and creates banner blindness.
- **Auto-post or auto-allocate low-confidence items.** Rejected: irreversible
  financial harm, and outside the assistant boundary.
- **Remote narration on by default.** Rejected: no consent, no DPA, no need for
  the pilot.
- **Database-per-tenant isolation copied from Bigcapital.** Rejected for this
  product: unnecessary operational cost; RLS plus composite keys is the chosen
  control.

## Open sign-offs

- Founder: boundary and section 12 decisions.
- Named CA: copy deck, GST/ITC wording, five sample cards.
- Counsel: provider DPA, residency, DPDP position.

Until these are recorded, the local-only path is the only approved path.
