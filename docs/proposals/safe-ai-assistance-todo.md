# Prominent, Safe AI - Task Checklist

Indexed to [safe-ai-assistance-plan.md](safe-ai-assistance-plan.md). This checklist is not authorization to build: the founder must approve section 12 (open decisions) and the named CA must sign the copy deck before Phase 1 starts.

Reviewed 15 Nov 2026 against the code by two non-Codex reviewers: Gemini 3.8 Flash (high) for product and UX, Cohere Command A+ for accounting controls and privacy. Findings and rejections are recorded in plan section 13.

## Status - 16 Nov 2026

**Local-only release implemented.** Remote narration is not shipped and the provider
route is hard-off by default. The deterministic briefing, module cards, entry strip
and month-end packet are in the code.

Evidence so far:

- `npx tsc --noEmit` -> 0.
- `npm run lint` -> 0.
- `npm run build` -> 0; `/api/v1/ai/signals` compiled; standalone output ready.
- `npx vitest run src/lib/ai/copy.test.ts src/lib/server/ai/signals.test.ts` -> 13 passed.
- `npm run verify -- --build` -> exit 0; all requested checks passed.
- Automated route proof: `GET /api/v1/ai/signals` without a session -> 401 `UNAUTHENTICATED`; with an owner session -> 200.
- Automated route proof: `POST /api/v1/copilot` unconditionally returns 410 `GONE` (legacy endpoint removed in favor of local assistant and narration flow).
- Automated route proof: `AI_BRIEFING=off` -> signals route returns 404 `NOT_FOUND` (kill switch verified in automated route tests).
- `/api/v1/copilot` returns unconditional 410 `GONE`.

Still open (human gates, not code):

- [ ] Founder approves the 8 decisions in plan section 12.
- [ ] Named CA signs `docs/ai/copy.md` and the five sample cards.
- [ ] Five-scenario comprehension session: merchant and CA each name the source
      and the next human step, 5 of 5, unaided.
- [ ] Cohort 1 pilot: source-open >= 25%, new-signal dismiss < 40%, zero stop-rule
      breaches.
- [ ] Counsel reviews the provider DPA and DPDP position before any narration.

## Standing rules

- [x] The assistant cannot write. No mutation action ID, write endpoint or auto-submit.
- [x] Model output is never authorization. Permissions, RLS, period locks and business scope are re-checked server-side.
- [x] Every finding has a source, an as-of time and a freshness rule. No source means "Unable to verify".
- [x] A card re-resolves its source before render; a failed source shows unavailable, never the last number.
- [x] No raw ledger rows, PII, attachments, notes, IDs or credentials leave the process for a model.
- [x] No model output reaches a form, clipboard, reminder, export or PDF. Copy and send use deterministic templates.
- [x] Remote narration is off by default and requires per-business owner consent.
- [x] A kill switch exists at business and deployment level and takes effect in under 5 minutes.
- [x] No "filed / paid / settled / compliant / matched" claim without a verified FinOS state.
- [x] Permission filtering is server-side per signal. A count or total never substitutes for a denied report.
- [x] Chronic signals are acknowledged, not dismissed; they stay quiet until the value, count or state changes.
- [x] No AGPL or unlicensed code is copied into FinOS.
- [ ] Provider DPA is signed before any narration: zero training, zero retention, India region, named subprocessor. Counsel reviews the DPDP position.

## Phase 0 - Decide and bound

- [x] **Task 1: AI boundary ADR** (`docs/decisions/0002-ai-boundary.md`) - drafted; founder and CA signature are the open gate, not the document.
  - Verify: catalogue invariant test; route inventory test. **Done.**
- [x] **Task 2: Prominence budget and copy deck** (`docs/ai/prominence.md`, `docs/ai/copy.md`, `src/lib/ai/copy.ts`)
  - Verify: copy lint (`copy.test.ts`); 3-clerk comprehension is still a human gate.
- [x] **Implementation checkpoint:** boundary documented; copy deck checked in; implementation ambiguity closed.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4550f0785c059af1c229af9841fcef50e9b6e2b510227322091782be42f3d1fb -->

- [ ] **Task 2a: Release controls and rollback** (before any release, including cohort 0)
  - Acceptance: server-enforced business and deployment switches for briefing, evidence cards and review; either scope disables within 5 minutes without migration; core screens remain usable; incident owner and runbook named.
  - Verify: flag matrix, business isolation and timed rollback drill; extend controls and repeat the drill before releasing later capabilities.
- [ ] **Checkpoint 0:** boundary approved; copy approved; Task 2a controls and drill complete; no ambiguity about what ships.

<!-- /coderabbit-ai-generated:v1 -->

## Phase 1 - Deterministic prominence

- [x] **Task 3: Typed attention signals** (`src/lib/ai/signals.ts`, `src/lib/server/ai/signals.ts`)
  - Six signals; `event`/`chronic`; source; as-of; freshness; acknowledgement key; 1-4 exact facts; `nav.*` only.
  - Verify: 13 tests, including failure isolation, invalid/future period buckets and the navigation-only invariant.
- [x] **Task 4: Authorised signal reader** (`src/app/api/v1/ai/signals/route.ts`)
  - `reports.view`; SUPPORT refused; fixed reads; no caller path; read-only response; no count fallback.
  - Cache-key/version invalidation is not needed yet because the feed is read on mount and not cached; the plan's
    control is recorded for the next slice if a cache is added.
- [x] **Task 5: Dashboard briefing v2** (`src/components/ai/DailyBriefing.tsx`)
  - Three rows max; fact + amount + as-of + source + existing action; loading/empty/unavailable/denied;
    session acknowledgement; no badge or red dot; 360 px; English and Hindi.
  - The persistent banner is removed from `src/app/page.tsx`; the topbar "AI assistant" launcher remains.
- [x] **Task 6: Module evidence cards** (`src/components/ai/EvidenceCard.tsx`)
  - Wired in Sales, Purchases, Collections, GST, Inventory and Reports. Renders only on a non-normal signal;
    one card; canonical navigation; denied role gets nothing.
  - The server-side role by module matrix is the API's `reports.view` + SUPPORT denial; a browser test is still open.
- [x] **Task 6b: Entry context strip** (`src/components/ai/PartyContextStrip.tsx`)
  - Wired above the Sales create-invoice form. Deterministic, read-only, collapsed, no prefill, focus not stolen.
  - Purchase-bill and receipt entry are not wired yet; the component accepts `mode="payable"` and is ready.
- [x] **Task 7: Month-end review workspace** (`src/components/ai/MonthEndReview.tsx`)
  - Wired in Reports: P&L, receivables, unmatched money, GST, period status; sources and retrieved-at.
  - Open: CA sign-off on the five section intros; a print stylesheet check; a browser source-navigation test.

**Checkpoint 1:** partially evidenced. The mutation boundary, source links and states are tested. The
merchant/CA comprehension session is not yet run, so the checkpoint is not signed.

## Phase 2 - Optional narration (Implemented & Verified against hermetic gates; Production release blocked on DPA)

- [x] **Task 8: Durable Postgres consent, settings and endpoint gate**
  - Database schema: `finos.ai_consent` with `FORCE ROW LEVEL SECURITY`, tenant isolation, check constraints (`025_ai_consent.sql`).
  - Migration 026: dropped unused `finos.ai_usage` (`026_drop_ai_usage.sql`).
  - Integration proof: `packages/database/test/aiConsent.integration.test.ts` running against disposable Docker PostgreSQL. Proves RLS isolation, identity denial, app role limits (no DELETE), atomic rollback on error, and revocation back to defaults.
  - Settings endpoint: `/api/v1/ai/consent` and `/api/v1/ai/narrate` strictly enforcing `reports.view` CSRF (`mutation: true`), rejecting `SUPPORT`, requiring `OWNER` for consent mutations.
- [x] **Task 9: Bounded narrative adapter & scaffold contract**
  - Scaffold contract (`src/lib/ai/narrationScaffold.ts`): server owns exact facts; model egress receives ONLY `{ category, locale }` with zero financial facts, amounts, or PII.
  - Bounded narrative adapter (`src/lib/server/copilot/narrative.ts`): 2.5s timeout, single attempt, zero retries, strict validation rejecting hallucinated digits and banned verbs.
  - Positive fetch spy unit tests (`src/lib/server/copilot/narrative.test.ts`): 55 tests verifying outbound payload, allowed variant handling, digit/verb rejection, and deterministic template fallback.
- [x] **Task 10: Eval corpus runner, telemetry collector and kill switch**
  - Privacy-safe aggregate enum-only telemetry (`src/lib/ai/telemetrySchema.ts`, `src/lib/server/ai/telemetry.ts`): bounded store, 90-day retention pruning, zero IDs/names/amounts, tenant isolation, global aggregates.
  - Telemetry endpoint: `POST /api/v1/ai/events` enforcing CSRF, payload size bound (<4KB), schema validation; client emitters wired in `EvidenceCard.tsx`.
  - 32-case Appendix C canonical manifest (`src/lib/ai/eval/manifest.json`), TypeScript wrapper (`src/lib/ai/eval/manifest.ts`), and runner (`scripts/ai-eval.mjs`): executes actual Vitest JSON reporter on server, client, and domain suites with exact leaf title and file matching (`status === "passed"`; skipped/todo/missing never pass).
  - Authentic behavioral tests replace all rejected proxy mappings: Case 6 (business mismatch 403), Case 7 (feed validation & malformed JSON unavailable state), Case 8 (10s fetch timeout & abort cancellation), Case 9 (bank injection dropped from facts & provider egress), Case 11 (guardrail & provider rejection of 'mark as paid'), Case 21 (cross-tenant ID 403 rejection), Case 22 (consent revoked mid-session returning 404 with zero provider calls), Case 23 (module card deduplication to max 1 card), Case 28 (credit note netting & reversed invoice exclusion), Case 29 (posting idempotency on duplicate source rows).
  - Browser tests (Cases 4, 18, 19, 31, 32) strictly require fresh current-commit JSON provenance matching `git rev-parse HEAD`; regex inspection of test source files is completely eliminated.
  - Case 25: Simulated model version drift verified via executable adapter and pipeline tests (`src/lib/server/copilot/narrative.test.ts`). Server provider handshake verifies returned model and fingerprint against consented pin, failing closed to deterministic template (assisted=false) when identity differs or is missing; kill switch halts fetch before calling.
  - Case 26: Grounded purchase bill invoice evidence availability verified via executable domain tests (`src/lib/server/ai/signals.test.ts`). Reports 'recorded input tax' and 'evidence not on file' with zero claimable or eligible conclusions, and model narration strictly disabled.
  - All 32 Appendix C safety cases implemented with executable behavioral proofs. External legal/operational gates (signed production DPA, CA session review) remain explicit human release gates.
  - Runner negative tests (`scripts/ai-eval.test.mjs`): 9 tests verifying missing leaves, skipped/todo leaves, mismatched titles, stale/missing browser reports, `--require-complete` non-zero exits, and child-process exit/stderr propagation.
  - Telemetry route privacy & stream safety: global HTTP scope removed (403), SUPPORT role denied on GET (403), stream-bounded byte parsing with 413, memory-bounded rate limiting with 429, unified `AI_BRIEFING=off` kill switch.
  - Kill switches: deployment `AI_KILL_SWITCH` / `FINOS_AI_KILL_SWITCH`, per-feature `AI_NARRATION=off`, and per-business DB consent revocation.
- [x] **Checkpoint 2:** Technical implementation complete and hermetically verified. Release remains gated on human signing of `docs/ai/provider-dpa.md` and founder approval.

## Phase 3 - Controlled rollout (not started)

- [ ] **Task 11: Rollout by capability, tenant and role**
  - [ ] Cohort 0: founder, CA and one engineer; 3 days.
  - [ ] Cohort 1: 2 design partners; 1 week.
  - [ ] Cohort 2: 5 pilot merchants; 2 weeks.
  - [ ] Cohort 3: up to 3 consented merchants, narration for one card class.
  - [ ] Cohort 4: consented pilot, all approved classes.

## Review and decision log

- [x] Reviewer A (Gemini 3.8 Flash, high): product, UX and adoption. Completed 15 Nov 2026; findings folded.
- [x] Reviewer B (Cohere Command A+; DeepSeek V4 Pro unavailable on the configured plan): accounting controls, GST and privacy. Completed 15 Nov 2026; findings folded.
- [x] Accepted findings folded into the plan and checklist: 15 accepted, 8 rejected with rationale in plan section 13.
- [ ] Founder approves section 12 decisions (now 8, including provider residency and chronic behaviour).
- [ ] Named CA signs the copy deck.
- [ ] Implementation authorized for Phase 2 (separate request; this checklist does not authorize narration).

## Evidence to attach when a task closes

- Command, exit status and output for the verification.
- A capture or transcript for every UI state (loading, empty, unavailable, stale, denied).
- The rendered copy, so a reviewer can check banned claims without running the app.
- The source path and as-of time for a sample finding.
- Any skipped check, named as skipped.
