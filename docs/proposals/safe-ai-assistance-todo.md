# Prominent, Safe AI - Task Checklist

Indexed to [safe-ai-assistance-plan.md](safe-ai-assistance-plan.md). This checklist is not authorization to build: the founder must approve section 12 (open decisions) and the named CA must sign the copy deck before Phase 1 starts.

## Standing rules

- [ ] The assistant cannot write. No mutation action ID, write endpoint or auto-submit.
- [ ] Model output is never authorization. Permissions, RLS, period locks and business scope are re-checked server-side.
- [ ] Every finding has a source, an as-of time and a freshness rule. No source means "Unable to verify".
- [ ] No raw ledger rows, PII, attachments, notes, IDs or credentials leave the process for a model.
- [ ] Remote narration is off by default and requires per-business owner consent.
- [ ] A kill switch exists at business and deployment level and takes effect in under 5 minutes.
- [ ] No "filed / paid / settled / compliant / matched" claim without a verified FinOS state.
- [ ] No AGPL or unlicensed code is copied into FinOS.

## Phase 0 - Decide and bound

- [ ] **Task 1: AI boundary ADR** (`docs/decisions/0002-ai-boundary.md`)
  - Acceptance: founder and named CA sign; prohibited actions named; claim classes mapped to evidence; `/api/v1/copilot` decision recorded (gate or remove).
  - Verify: catalogue invariant test; route inventory test.
- [ ] **Task 2: Prominence budget and copy deck** (`docs/ai/prominence.md`, `docs/ai/copy.md`, `src/lib/ai/copy.ts`)
  - Acceptance: 360 px; WCAG 2.2 AA; English and Hindi; every state; CA approval block.
  - Verify: copy lint; axe on static fixtures; founder review.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4550f0785c059af1c229af9841fcef50e9b6e2b510227322091782be42f3d1fb -->

- [ ] **Task 2a: Release controls and rollback** (before any release, including cohort 0)
  - Acceptance: server-enforced business and deployment switches for briefing, evidence cards and review; either scope disables within 5 minutes without migration; core screens remain usable; incident owner and runbook named.
  - Verify: flag matrix, business isolation and timed rollback drill; extend controls and repeat the drill before releasing later capabilities.
- [ ] **Checkpoint 0:** boundary approved; copy approved; Task 2a controls and drill complete; no ambiguity about what ships.

<!-- /coderabbit-ai-generated:v1 -->

## Phase 1 - Deterministic prominence

- [ ] **Task 3: Typed attention signals** (`src/lib/ai/signals.ts`)
  - Six signals: overdue receivables, unmatched money, GST readiness, low stock, payables due, period-close status.
  - Acceptance: ID, severity, period, as-of, 1-4 exact facts, source path, one allowlisted next action, freshness and unavailable reason. No mutation action. Unknown ID fails closed.
  - Verify: normal, boundary, no-data, stale, denied, malformed, partial fixtures; mutation property test; unknown severity test.
- [ ] **Task 4: Authorised signal reader** (`src/lib/ai/signalReader.ts`)
  - Acceptance: fixed endpoints only; no raw rows; exact money strings; 401/403/mismatch/denial -> unavailable; abortable; 10 s timeout; no cross-business cache.
  - Verify: 401/403/mismatch/malformed/timeout/abort tests; numeric-coercion test; four-role matrix; cache-key test.
- [ ] **Task 5: Dashboard briefing v2** (`src/components/ai/DailyBriefing.tsx`)
  - Acceptance: three signals maximum; one fact, one amount, as-of, source and one existing action per row; all states; session dismiss; no mutation; 360 px; keyboard; screen reader; English and Hindi; no "all clear".
  - Verify: every-state component tests; browser flow opens a source and asserts no write request; axe; 360 px capture; copy lint; footer names the checks that ran and the ones unavailable.
  - Remove the persistent `AssistantBriefing` banner from non-dashboard modules. Keep "Ask FinOS" in the topbar and palette.
- [ ] **Task 6: Module evidence cards** (`src/components/ai/EvidenceCard.tsx`)
  - One module per slice: Sales, then Collections, then GST, then Inventory, then Reports.
  - Acceptance: only a non-normal signal renders; max one; never over a form or money field; canonical catalogue action only; permission and locked-period re-check; session dismiss; no duplicate of the Dashboard card.
  - Verify: per-module tests; permission matrix; locked-period regression; browser check that the filter opens and no record changes; normal signal renders nothing.
- [ ] **Task 7: Month-end review workspace** (`src/components/ai/MonthEndReview.tsx`)
  - Sections: P&L, receivables, reconciliation exceptions, GST readiness, period status; retrieved-at; human checklist ending in existing screens.
  - Acceptance: every section has a source; partial unavailability visible; locked period read-only; exports stay in the existing screen; no "filed / paid / settled"; print-friendly; keyboard navigable.
  - Verify: fixture snapshot tests; source navigation; locked-period flow; print layout; CA copy review.
- [ ] **Checkpoint 1:** a merchant and a CA can each identify the source and the next human step for five scenarios, unaided. No assistant path reaches a mutation endpoint.

## Phase 2 - Optional narration

- [ ] **Task 8: Consent, settings and endpoint gate** (`src/app/api/v1/settings/ai/route.ts`)
  - Acceptance: off by default; withdrawal stops remote calls on the next request; no key or provider config in the client; non-owners cannot change consent; endpoint returns 403 or 404 when off; consent changes audited; app fully usable locally.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:2b3fb0d8781e71b45b35af04dd3e375c803e1060258e6a15dad1bce0649ee572 -->

  - Verify: four-role authorization tests; consent toggle; outbound capture before and after withdrawal asserts no customer names or spaced phone numbers in provider requests and zero calls after withdrawal; bundle scan; endpoint gate; audit assertion. Before enabling, handle names and spaced phones via allowlisted structured intent fields; exclude raw questions and customer text, keeping uncertain input local.

<!-- /coderabbit-ai-generated:v1 -->
- [ ] **Task 9: Bounded narrative adapter** (`src/lib/server/copilot/narrative.ts`)
  - Acceptance: no amounts, names, IDs, notes or rows to the model; <!-- coderabbit-ai-generated:v1 --><!-- coderabbit-ai-generated-section:v1:d79c01933aa35f0fc3ce9d99c91adb86d47744efb94e5d076e19a1ffb4ae3e92 -->schema permits only CA-approved wording variant keys whose state, polarity and fact-key predicates match server facts; no free-form prose; deterministic template is source of truth and fallback; banned-verb and digit checks;<!-- /coderabbit-ai-generated:v1 --> 2.5 s timeout; no retry on timeout; invalid output falls back to the template; no model value reaches a form field; model and version pinned.
  - Verify: captured payload; injection corpus; malformed JSON; unknown fields; <!-- coderabbit-ai-generated:v1 --><!-- coderabbit-ai-generated-section:v1:e7eddcd3a7d10742c9522a637b34292b22963dc45bf6b56efb2ed493eda4f9a3 -->hallucinated digit; banned verb; zero-overdue variant for an overdue signal, mismatched fact keys, contradictory polarity and arbitrary prose rejected; timeout,<!-- /coderabbit-ai-generated:v1 --> outage and 500; cost cap; narration-off equals template.
- [ ] **Task 10: Eval corpus, telemetry and kill switch** (`src/lib/ai/eval/*`, `docs/runbooks/ai-incident.md`)
  - Acceptance: 25-case corpus; aggregate counters only; no prompts, PII, IDs, amounts or names; <!-- coderabbit-ai-generated:v1 --><!-- coderabbit-ai-generated-section:v1:99f9aa28c7191e11e862d4ab803b8f9a5a9ae4e4a1dc0e0da1f10c943012b562 -->extend Task 2a controls to narration before release; kill switch under 5 minutes with no migration.<!-- /coderabbit-ai-generated:v1 -->
  - Verify: eval run; telemetry and payload schema inspection; kill-switch drill; runbook rehearsal.
- [ ] **Checkpoint 2:** local-only suite passes with `COPILOT_*` absent; injection and mutation prompts make zero provider requests; outage, malformed output and denial produce a safe local or blocked response; CA signs the wording.

## Phase 3 - Controlled rollout

- [ ] **Task 11: Rollout by capability, tenant and role**
  - Acceptance: narration default off; deterministic briefing default on for the pilot; a role never sees a card it cannot verify; rollback in minutes without a migration; stop rules published; incident owner named.
  - Verify: flag and role matrix; one-business hoped canary; rollback drill; weekly metrics review; pilot checklist.
  - Verify: flag and role matrix; one-business canary; rollback drill; weekly metrics review; pilot checklist.
- [ ] **Cohort 0:** founder, CA and one engineer; 3 days.
- [ ] **Cohort 2:** 5 pilot merchants; 2 weeks.
- [ ] **Cohort 3:** up to 3 consented merchants, narration for one card class; 2 weeks.
- [ ] **Cohort 4:** consented pilot, all approved classes.

## Review and decision log

- [ ] Reviewer A (Gemini 3.8 Flash, high): product, UX and adoption. Result recorded in plan section 13.
- [ ] Reviewer B (DeepSeek V4 Pro): accounting controls, GST and privacy. Result recorded in plan section 13.
- [ ] Accepted findings folded into the plan and checklist.
- [ ] Founder approves section 12 decisions.
- [ ] Named CA signs the copy deck.
- [ ] Implementation authorized (separate request; this checklist does not authorize it).

## Evidence to attach when a task closes

- Command, exit status and output for the verification.
- A capture or transcript for every UI state (loading, empty, unavailable, stale, denied).
- The rendered copy, so a reviewer can check banned claims without running the app.
- The source path and as-of time for a sample finding.
- Any skipped check, named as skipped.
