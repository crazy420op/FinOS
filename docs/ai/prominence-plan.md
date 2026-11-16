# AI Prominence Plan — FinOS

**Goal:** Make AI more visible and useful inside the app without harming businesses already using it.

**Constraint:** No code changes until this plan is reviewed and approved. Implementation is rolled out via the orchestrator (feature flags + canary + kill switch), not a big-bang deploy.

---

## 1. Current state (baseline)

AI in FinOS today is minimal and read-only:

| Surface | What it does | Risk level |
|---|---|---|
| Signal feed | Computes readiness / overdue / low-stock signals from existing data | Read-only |
| Evidence card | Shows supporting documents for a signal | Read-only |
| Copilot | Answers questions from a closed catalog of business data | Read-only |
| Narration | Optional AI rephrase of signal summaries (gated behind deployment flag) | Read-only |

There is **no AI path that writes to the ledger, changes GST amounts, or touches posted journals.**

---

## 2. Where to make AI more prominent (by tier)

### Tier A — High visibility, zero write risk (ship first)

1. **Dashboard signal cards** — larger, color-coded AI signals on the home dashboard with one-tap "explain" and "rephrase" actions.
2. **Command palette AI** — `/ask` or `Cmd+K` style natural-language search over invoices, customers, and balances (read-only).
3. **Signal explanations** — hover/tooltip showing *why* a signal fired (e.g., "overdue because invoice INV-104 is 12 days past due").
4. **Narration toggle** — per-business opt-in to hear/read AI-narrated summaries of the morning briefing.

### Tier B — Assisted actions (user confirms every write)

5. **Draft invoice from chat** — AI pre-fills an invoice draft; the user reviews and clicks "send." AI never submits.
6. **Reconciliation suggestions** — AI matches bank statement lines to invoices; the user accepts or rejects each match.
7. **Reminder drafts** — AI writes WhatsApp/SMS reminder text for overdue customers; the user edits and sends.

### Tier C — Background automation (only after Tier A+B proven)

8. **Auto-categorization** — AI suggests expense categories; user approves in batch.
9. **Predictive cash-flow** — AI projects 30-day cash position from historical patterns (read-only view).
10. **Anomaly alerts** — AI flags unusual transaction patterns for review.

**Do not build:** AI that auto-posts journals, auto-files GST returns, auto-sends payments, or edits posted records without explicit user confirmation.

---

## 3. Safety guardrails (non-negotiable)

| Guardrail | Enforcement |
|---|---|
| **Read-only by default** | AI can only `SELECT` from the domain layer. Write paths require explicit user confirmation. |
| **Per-business consent** | Each business opts in to AI features via a consent record. Revocable at any time. |
| **Period-lock re-check** | AI suggestions respect accounting period locks; no suggestions inside a closed period. |
| **No silent mutations** | Every AI-initiated write creates a pending draft, not a posted entry. |
| **Audit trail** | Every AI suggestion, acceptance, and rejection is logged with actor + timestamp. |
| **Kill switch** | Orchestrator-controlled feature flag can disable all AI surfaces instantly per business or globally. |
| **No model training on customer data** | Customer data is not used to train or fine-tune any model. |

---

## 4. Rollout plan via the orchestrator

The orchestrator coordinates the rollout so no business is harmed by surprise AI behavior.

### Phase 1 — Internal / opt-in (2 weeks)
- Enable Tier A surfaces behind a feature flag (`ai.prominence.enabled`).
- Default: **off** for all existing businesses.
- Only new businesses or manually opted-in pilot businesses see AI surfaces.
- Orchestrator watches error rates and support tickets.

### Phase 2 — Canary opt-in (2–4 weeks)
- Offer a one-time onboarding modal: "Try AI-powered signals and drafting?"
- Businesses that opt in get Tier A + Tier B (drafts require confirmation).
- Orchestrator segments by business size, region, and tenure; monitors:
  - AI suggestion acceptance rate
  - Support ticket volume
  - Journal write errors (should remain zero)

### Phase 3 — Broader availability (after Phase 2 green)
- Make Tier A available to all businesses with an onboarding nudge (still opt-in).
- Tier B remains opt-in with confirmation.
- Tier C stays behind a separate flag until Phase 1+2 metrics are clean.

### Phase 4 — Review point
- If any metric regresses (support tickets up, journal errors > 0, consent revocations spike), the orchestrator triggers a rollback to Phase 1 or full disable.

---

## 5. Harm prevention & rollback

| Harm scenario | Detection | Response |
|---|---|---|
| AI suggests wrong GST rate | Support ticket / QA test | Immediate kill switch; remove GST-related AI surfaces |
| Business confused by AI signals | Consent revocation spike | Simplify signal copy; add "dismiss" and "don't show again" |
| AI draft sent by mistake | Audit log shows unsent draft | Drafts never auto-send; require user click |
| Performance regression | Dashboard load time up | Lazy-load AI components; cache signal results |

**Rollback authority:** Any engineer or the orchestrator can flip the global `ai.prominence.enabled` flag to `false`. All AI surfaces disappear instantly; no data is lost because AI never owned the source of truth.

---

## 6. Success metrics

| Metric | Target |
|---|---|
| AI feature adoption (opt-in businesses) | > 30% of pilot cohort in 30 days |
| Journal write errors attributable to AI | 0 |
| Support tickets mentioning AI | < 5% of total ticket volume |
| Consent revocation rate | < 10% of opted-in businesses |
| Signal acceptance rate (Tier B drafts) | > 40% |

---

## 7. Open decisions (need your input)

1. **Which tier surfaces first?** I recommend Tier A (signal cards + narration + command palette).
2. **What consent model?** Per-business toggle in Settings, or a one-time onboarding modal?
3. **Which LLM/provider?** Local-only fallback vs remote provider (affects data residency story).
4. **Who owns the kill switch?** You, an on-call engineer, or automated via orchestrator health checks?

---

## 8. Next steps (no code yet)

1. Review and edit this plan.
2. Decide on Tier A scope and consent model.
3. Create the orchestrator feature flags (`ai.prominence.enabled`, `ai.prominence.narration`, `ai.prominence.drafts`).
4. Build Tier A read-only surfaces behind flags.
5. Run Phase 1 internal test.

Once you approve this plan, I can help you write the flag definitions, the consent schema, or the Tier A components — but nothing ships to production without an orchestrator-controlled rollout.
