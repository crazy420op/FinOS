# Implementation Plan: Prominent, Safe AI Assistance

> Planning proposal only. Checkboxes describe proposed work, not a current implementation audit or approval. Existing assistant capabilities remain governed by the shipped code and project guide.

## Overview

Make the assistant a visible part of FinOS's daily operating loop—on the dashboard, in each module, and during month-end review—without giving it financial authority. The assistant should surface deterministic signals, explain their evidence, take the user to the right existing workflow, and help a merchant prepare a decision. It must never post a journal, move money, submit a GST filing, send a customer message, modify a record, or decide that a user is authorized.

The product principle is: **AI explains and prepares; FinOS rules and people decide and act.** This plan builds on the existing closed action catalog, permission/period re-checks, PII redaction, bounded report reads, and local fallback instead of replacing them.

## Scope

### In scope

- An evidence-backed daily briefing with deterministic attention signals.
- Contextual “why does this matter?” explanations inside Dashboard, Sales, Collections, GST, Inventory, and Reports.
- A review workspace that links every assertion to a bounded, permission-checked FinOS source report.
- Optional natural-language routing/narration only after the deterministic experience is useful on its own.
- Consent, observability, evaluations, kill switches, and a staged release process.

### Explicitly out of scope

- Autonomous financial actions, background decisions, auto-posting, auto-allocation, auto-reminders, or auto-filing.
- Model-created invoice amounts, GST treatment, journal lines, stock quantities, party details, or bank-match decisions.
- Giving an external AI provider transaction rows, attachments, PII, credentials, or unrestricted database access.
- Making a remote model endpoint a dependency for normal bookkeeping.

## Existing safeguards to retain

- `src/lib/copilot/catalog.ts` is a closed allowlist with no mutation action IDs.
- `src/lib/copilot/guardrails.ts` sanitizes input, redacts high-confidence PII, rejects prompt-injection patterns and direct mutation requests.
- `src/lib/server/copilot/provider.ts` strictly validates model output and re-applies permissions and period locks; provider errors deterministically fall back.
- `src/lib/ai/reports.ts` uses fixed bounded report endpoints, fresh session checks, exact money strings and source-linked output.
- `src/hooks/useAssistant.ts` rechecks the current session before an action is opened; the existing form still owns any mutation.

## Architecture decisions

1. **Signals first, language second.** A deterministic server-side signal engine produces typed findings from existing reports. Template explanations ship first. A model may later paraphrase a *pre-approved, bounded evidence packet*, never calculate or discover the finding.
2. **Every assistant claim has evidence.** A finding contains an ID, severity, source report/path, as-of time, exact server-provided facts, and a permitted next navigation/filter action. If evidence is unavailable or stale, display “Unable to verify” rather than a conclusion.
3. **The assistant proposes; the existing workflow commits.** The only action types remain navigate, read-only filter, export navigation, help, and opening an existing form. No catalog action may pre-populate money/tax/stock fields from a model.
4. **Remote AI is optional, off by default and data-minimal.** The first release remains useful with no `COPILOT_*` configuration. If enabled later, the model receives a redacted question plus module/period and, only after explicit business-owner opt-in, a small aggregate evidence packet—never identities, attachments, narration fields, invoice lines, account numbers or record IDs.
5. **Conservative privacy and retention.** Do not persist raw prompts or model responses. Persist only an aggregate operational event (feature, outcome class, latency bucket, fallback/blocked state, model version) with no user text, PII, source records or monetary facts.
6. **Read state is not authority.** Permission checks, RLS, period locks, business scope and mutation validation remain at the existing API/domain layer. An assistant permission hint is never a security control.

## Target user experience

```text
Deterministic reports / rules
            │
            ▼
     Typed attention signal ──► source facts + timestamp
            │                           │
            ▼                           ▼
Dashboard briefing                 “View source” report
Module context card                        │
AI review workspace                        ▼
            │                    Existing human-controlled form
            ▼
Allowed action preview ──────────────────► normal server authorization + posting rules
```

Examples of helpful, safe prominence:

- **Dashboard:** “Three invoices are overdue; ₹X is outstanding. Review collections.” The amounts and count come from the receivables report; the button only opens its existing filtered view.
- **GST:** “GSTR-3B preparation does not balance.” The card names the reconciliation source and offers “View GST workpaper,” never “file now.”
- **Inventory:** “Five items are below reorder point.” The explanation links to the existing low-stock filter; it never places a purchase order.
- **Month-end:** “Review packet” groups evidence-backed report cards, shows retrieval times and ends with a human checklist: review, export, then use the existing GST/accounting controls.

## Task list

### Phase 1: Safety contract and deterministic foundation

- [ ] **Task 1 — Record the AI interaction contract**
  - Define the assistant’s allowed claims, action boundary, evidence schema, freshness rule, privacy budget, and explicit non-goals in an ADR and product copy.
  - Acceptance: Every user-facing finding has a source/evidence/freshness requirement; every prohibited action is named; support and engineering share one escalation path.
  - Verification: ADR review; add a catalogue-invariant test proving no action ID is mutating.
  - Dependencies: None.
  - Likely files: `docs/decisions/`, `src/lib/copilot/catalog.ts`, `src/lib/copilot/*.test.ts`.
  - Scope: S.

- [ ] **Task 2 — Define typed attention signals**
  - Create a framework-independent signal contract for overdue receivables, reconciliation exceptions, GST imbalance/readiness, period state and low-stock alerts. Use only existing authorised aggregate report data.
  - Acceptance: Each signal includes fixed severity, evidence facts, source path, as-of time and an allowlisted next action; no free-form provider output enters the contract.
  - Verification: Unit fixtures cover no-data, stale/unavailable data, boundary severity and each signal’s evidence link.
  - Dependencies: Task 1.
  - Likely files: `src/lib/ai/types.ts`, `src/lib/ai/`, `packages/contracts/` only if a server contract is required.
  - Scope: M.

- [ ] **Task 3 — Build the authorised attention-signal reader**
  - Load the signal inputs from fixed, bounded report paths with the same fresh-session, business-scope and permission checks used by `loadAssistantReport`.
  - Acceptance: No raw ledger rows or PII are read; exact monetary strings are preserved; denied/unavailable inputs produce a non-assertive unavailable state; requests are cancellable and bounded.
  - Verification: Contract tests for 401/403, business mismatch, malformed data, timeout/abort and no numeric coercion.
  - Dependencies: Task 2.
  - Likely files: `src/lib/ai/reports.ts`, new `src/lib/ai/signals.ts`, focused tests.
  - Scope: M.

### Checkpoint: deterministic assistant is safe and useful

- [ ] Signal tests pass, including denial and malformed-source cases.
- [ ] A disabled or failed AI provider cannot prevent any existing dashboard/report workflow.
- [ ] A reviewer can trace every sample finding to a source report and retrieval time.

### Phase 2: Make assistance visible in daily work

- [ ] **Task 4 — Add the dashboard daily briefing**
  - Replace the generic dashboard entry with a compact, role-filtered briefing: top verified attention signals, source links, “why it matters,” and a non-mutating next-step preview.
  - Acceptance: It has loading, empty, unavailable, permission-denied and stale states; users can dismiss a card locally but cannot suppress a financial exception globally; it does not claim filing/payment completion.
  - Verification: Component tests for each state and one isolated browser flow that opens a source report without changing records.
  - Dependencies: Task 3.
  - Likely files: `src/components/ai/`, `src/components/modules/Dashboard.tsx`, `src/app/page.tsx`.
  - Scope: M.

- [ ] **Task 5 — Add module-specific evidence cards**
  - Put one contextual assistant card in Sales, Collections, GST, Inventory and Reports. Reuse the same signal contract and report result; do not fetch broad module state in the browser.
  - Acceptance: Card copy identifies the selected period and source; buttons only call a canonical catalog action; each card respects the caller’s permissions and locked-period state.
  - Verification: Existing action-binding tests extended for every card; permission matrix and locked-period regressions pass.
  - Dependencies: Tasks 3–4.
  - Likely files: `src/components/modules/`, `src/components/ai/`, `src/lib/ai/actions.ts` and tests.
  - Scope: L—implement as one module at a time if it exceeds five files.

- [ ] **Task 6 — Create a source-linked month-end review workspace**
  - Organise existing explanation cards into a read-only review packet for P&L, receivables, reconciliation exceptions, GST and period status, with retrieved-at timestamps and explicit human next steps.
  - Acceptance: No report says “filed,” “paid,” or “settled” unless an existing verified FinOS source reports that state; every card has “View source”; exports stay in existing screens.
  - Verification: Fixture-driven snapshot/contract tests plus a browser check for source navigation and a locked-period read-only flow.
  - Dependencies: Tasks 3–5.
  - Likely files: `src/components/ai/AssistantContent.tsx`, `src/components/ai/AssistantHub.tsx`, `src/lib/ai/reports.ts`, tests.
  - Scope: M.

### Checkpoint: users can see, understand and verify AI help

- [ ] Merchant and CA usability session: each can identify the evidence and the human next step for five supplied scenarios.
- [ ] No action from briefing/cards reaches a mutation endpoint.
- [ ] Source-link and freshness labels render in all loading/error/empty states.

### Phase 3: Optional model enhancement without new authority

- [ ] **Task 7 — Add explicit business-level AI consent and disclosure**
  - Add a settings-controlled, owner-only opt-in for remote AI, explaining exactly what is sent, what is never sent, provider identity, disable action and local-only fallback.
  - Acceptance: Off is the default; withdrawing consent immediately stops remote calls; no secret or provider configuration appears in the client; the application remains fully usable locally.
  - Verification: Settings/API authorization tests; client-bundle scan for provider keys; fallback regression test.
  - Dependencies: Task 1; may ship independently of Tasks 4–6.
  - Likely files: `src/components/modules/Settings.tsx`, `src/app/api/v1/settings/`, `src/lib/server/copilot/`, docs.
  - Scope: M.

- [ ] **Task 8 — Introduce a bounded narrative adapter**
  - If remote AI is enabled, allow it to turn one pre-approved aggregate evidence packet into short plain-language wording or classify an intent. Keep model output schema-constrained; deterministic templates remain the source of truth and fallback.
  - Acceptance: Provider receives no identities, attachments, transaction/reference IDs, free-text notes, credentials or raw rows; all output is schema-validated; unsupported/low-confidence output displays the deterministic version; no model value reaches an existing form field.
  - Verification: Captured outbound-payload test; injection, malformed JSON, unknown action, high-confidence-but-wrong output, timeout and provider-outage tests.
  - Dependencies: Tasks 2–3 and 7.
  - Likely files: `src/lib/server/copilot/context.ts`, `src/lib/server/copilot/provider.ts`, new adapter/types, tests.
  - Scope: M.

- [ ] **Task 9 — Add safety telemetry, red-team fixtures and release gates**
  - Record privacy-safe aggregate outcomes, create a fixed adversarial/financial-safety evaluation corpus, and publish an operator runbook for disablement and incident handling.
  - Acceptance: Metrics never store prompts, PII, IDs or amounts; each release runs the negative suite; the kill switch can disable remote narration without affecting local assistance; support has a documented incident path.
  - Verification: Telemetry schema inspection, no-raw-content test, release checklist rehearsal and kill-switch smoke test.
  - Dependencies: Tasks 7–8.
  - Likely files: `src/lib/server/copilot/`, `docs/runbooks/`, `docs/`, focused tests.
  - Scope: M.

### Checkpoint: optional AI is safe to pilot

- [ ] All original local-only assistance tests still pass with remote AI off.
- [ ] Prompt-injection and mutation-shaped inputs make zero provider requests.
- [ ] Provider outage, malformed output and denied permission all yield a safe local/blocked response.
- [ ] A CA signs off that no assistant wording overstates GST/payment/filing status.

### Phase 4: Controlled rollout

- [ ] **Task 10 — Roll out by capability, tenant and role**
  - Use a server-enforced feature flag/configuration to pilot deterministic briefings first, then opt-in narration for a small consented cohort. Define rollback and customer communication before each expansion.
  - Acceptance: Capability flags default off for remote narration; a role/business never sees a card it cannot verify; rollback is measured in minutes and does not require a data migration.
  - Verification: Flag/role matrix tests; staged pilot checklist; rollback rehearsal.
  - Dependencies: Tasks 4–9.
  - Likely files: configuration/feature-flag layer, `docs/`, existing assistant feature switches.
  - Scope: M.

## Launch gates and success metrics

| Gate | Required evidence |
|---|---|
| **Safety** | 0 mutation-capable catalog actions; 100% passing permission, period-lock, prompt-injection and provider-failure negative tests; no raw prompt/PII/financial facts in telemetry or remote payload tests. |
| **Truthfulness** | 100% of pilot assistant findings have a source link, retrieval time and deterministic evidence facts; 0 unsupported claims of filing, settlement or legal compliance. |
| **Usefulness** | In moderated sessions, ≥80% of merchants/CA users correctly identify the source and next human action for the five core signals. |
| **Reliability** | Local briefing works with `COPILOT_*` absent; provider failures produce a useful fallback within the defined UI timeout; no financial workflow error is attributed to assistant unavailability. |
| **Privacy** | Owner opt-in recorded before remote narration; consent withdrawal stops remote use immediately; outbound payload fixture contains only the approved schema. |

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| A plausible but wrong statement changes a merchant decision | High | Deterministic signal calculation, evidence/freshness display, source links, cautious language and no automatic execution. |
| Prompt injection in customer-controlled text or imports | High | Keep untrusted document text out of the AI packet; retain existing guardrails; test injections at every boundary; provider never receives raw attachments/notes. |
| AI appears authoritative during GST/payment workflows | High | Use “preparation” / “review” language, cite FinOS source report, include no-file/no-send disclaimer, require human use of existing controls. |
| Cross-tenant or role data disclosure | High | Server-side business scope/RLS, fresh session checks, permission-filtered signals, no client-supplied business scope, test mismatch/denial paths. |
| Remote provider outage or cost spike | Medium | Local templates first, finite timeout, deterministic fallback, owner kill switch and no feature that depends on model completion. |
| User over-trusts an action suggestion | Medium | Label suggestions as “next step to review,” preview the action, preserve normal forms/confirmations, record only aggregate outcome telemetry. |
| Signal noise causes alert fatigue | Medium | Start with five high-confidence signals, fixed severity thresholds, local dismiss/snooze only, pilot feedback before expanding. |

## Open questions for product approval

1. Should remote narration remain entirely disabled until after the first pilot, or be offered as explicit owner opt-in from the first pilot?
2. Which five signals matter most for the initial cohort: overdue receivables, reconciliation exceptions, GST readiness, low stock, and period close are the recommended set.
3. Who is the accountable reviewer for GST/compliance wording before it is shown to customers—a named CA, internal finance owner, or both?
4. What incident response time and customer-notification policy is acceptable if the remote provider is suspected of a privacy/safety issue?

## Verification before implementation begins

- [ ] Product owner approves the non-negotiable action boundary and remote-AI consent model.
- [ ] Every task has acceptance criteria and a focused verification path.
- [ ] Tasks are vertically sliced and ordered by dependencies.
- [ ] No task expands the assistant into a financial actor without a new ADR and explicit approval.
