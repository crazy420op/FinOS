# Safe AI prominence - release evidence

Date: 16 November 2026
Scope: local-only deterministic assistant. Remote narration is not shipped.

## What changed

- `src/lib/ai/signals.ts` - shared attention-signal contract and navigation-only
  ranking helpers.
- `src/lib/server/ai/signals.ts` - server signal engine for receivables, payables,
  unmatched money, GST preparation, low stock and a closed period.
- `src/app/api/v1/ai/signals/route.ts` - read-only feed gated by `reports.view`;
  SUPPORT sessions are refused.
- `src/hooks/useSignals.ts` - abortable read, session acknowledgements, no persistence.
- `src/components/ai/DailyBriefing.tsx` - dashboard "Today" card, three rows maximum,
  source link, as-of, acknowledge, all loading/empty/unavailable/denied states.
- `src/components/ai/EvidenceCard.tsx` - one conditional card per module.
- `src/components/ai/PartyContextStrip.tsx` - deterministic, read-only party context
  above the Sales invoice form; no prefill and no focus capture.
- `src/components/ai/MonthEndReview.tsx` - read-only packet wired in Reports.
- `src/lib/ai/copy.ts` - English and Hindi copy deck, banned-claim lint data.
- `docs/decisions/0002-ai-boundary.md` - the boundary ADR.
- `docs/ai/prominence.md` and `docs/ai/copy.md` - design and copy rules.
- Module mounts: Dashboard, Sales, Purchases, Collections, GST, Inventory, Reports.
- Removed the persistent `AssistantBriefing` banner from `src/app/page.tsx`; the
  topbar "AI assistant" launcher and the assistant workspace remain.
- `POST /api/v1/copilot` unconditionally returns 410 `GONE` to signal permanent removal of the legacy endpoint. The local assistant and opt-in narration flows operate via safe attention signals.

## Route Verification Evidence (Automated Route & Component Proofs)

Against the seeded demo business and test runners:

- `GET /login` -> 200.
- `GET /api/v1/ai/signals?period=2026-11` without a session -> 401
  `UNAUTHENTICATED`.
- Same read with an owner session -> 200. The feed returned `gst.readiness`
  (7 unresolved facts) and `receivables.overdue` (2 parties, INR 141,600.00),
  with exact strings and fixed report paths.
- `POST /api/v1/copilot` -> 410 `GONE`; legacy copilot endpoint permanently removed as intended.
- `AI_BRIEFING=off` -> `GET /api/v1/ai/signals` returns 404 `NOT_FOUND`. Verified via automated route suite (`src/app/api/v1/ai/signals/route.test.ts`).
- No receipt, invoice, journal, period or setting was posted during verification.

## Verification & Test Suites

| Check | Command | Result |
|---|---|---|
| Typecheck (Root) | `npm run typecheck` | exit 0, zero diagnostics |
| Typecheck (Packages) | `npm run typecheck:packages` | exit 0 across all 5 workspace packages |
| Lint | `npm run lint` | exit 0, zero diagnostics |
| Server Unit & Route Suites | `npm run test:server` | 53 test files, 731 tests passed |
| Packages Unit & Integration | `npm run test:packages` | 28 test files, 307 tests passed (domain, contracts, database with Docker PG, integrations) |
| Tooling Verification Tests | `npm run test:tooling` | 10 tests passed |
| Narrative Adapter & Spy Tests | `npx vitest run src/lib/server/copilot/narrative.test.ts` | 55 tests passed (positive fetch spy, digit/verb rejections, zero financial fact egress) |
| Telemetry & Events Route | `npx vitest run src/lib/server/ai/telemetry.test.ts src/app/api/v1/ai/events/route.test.ts` | 18 tests passed (enum-only, 90d retention, tenant isolation, global scope 403, stream bound 413) |
| Domain Layer Proofs (Cases 28 & 29) | `npx vitest run packages/domain/test/arAging.test.ts` | 2 tests passed (credit note netting & reversed invoice exclusion, idempotent duplicate import exclusion) |
| Real Postgres Consent (Docker) | `npx vitest run packages/database/test/aiConsent.integration.test.ts` | 9 tests passed against real disposable PostgreSQL (RLS enforcement, role limits, rollback) |
| 32-Case Appendix C Eval Runner | `node scripts/ai-eval.mjs` | 25 verified passing, 7 unverified (5 browser cases without live provenance report + Case 25 live provider drift + Case 26 ITC gap), 0 failed |
| Strict Eval Gate | `node scripts/ai-eval.mjs --require-complete` | exit 1 (honestly fails gate due to external/browser unverified cases) |
| Runner Negative Verification | `node --test scripts/ai-eval.test.mjs` | 6 tests passed (missing leaf, skipped status, mismatched title, stale browser report, missing commitSha) |

## What the Phase 2 tests prove

- **Zero Financial Data Egress:** Positive fetch spy proves outbound provider body contains strictly `{ category, locale }`. Zero facts, numbers, dates, customer names, or template text are transmitted.
- **Scaffold & Anti-Hallucination:** If provider returns hallucinated digits, banned verbs, or unapproved phrasing, output is rejected and the deterministic template is used.
- **Postgres RLS Consent Enforcement:** Real PostgreSQL integration tests verify `FORCE ROW LEVEL SECURITY`, cross-tenant denial, identity role denial, app role limits (DELETE forbidden), and atomic rollback.
- **Privacy-Safe Enum-Only Telemetry:** Ingest and storage strictly accept allowlisted enums. Disallowed keys (prompts, PII, IDs, amounts) return 400. 90-day retention pruning, stream bounding with 413, memory-bounded rate limiting with 429, and global scope 403 denial.
- **Domain Accounting Integrity:** AR aging correctly nets credit notes and excludes cancelled/reversed invoices to match the ledger balance; posting handles duplicate import rows idempotently.
- **Client Fallback & Resilience:** Signals feed enforces 10s fetch timeout with AbortController cancellation, validates feed payload and transitions cleanly to unavailable state without crashing on malformed JSON or schema corruption.

## Not verified, and honestly not claimed

- **Case 25 (Live Model Version Drift):** Remains UNVERIFIED. Running live provider drift eval requires production signed DPA and external API keys; external network egress with test financial fixtures is disabled in hermetic CI.
- **Case 26 (ITC Matching Gap / GSTR-2B):** Remains UNVERIFIED. The prototype does not include a GSTR-2B purchase register reconciliation engine; Case 26 is tracked as unverified.
- **Browser Execution without Fresh Provenance Report:** Cases 4, 18, 19, 31, and 32 are marked UNVERIFIED by the runner unless an explicit fresh current-commit JSON provenance report matching `git rev-parse HEAD` is supplied. Test source regex inspection has been completely eliminated.
- **Provider DPA Signature:** `docs/ai/provider-dpa.md` is an unsigned draft template. No legal authority is assumed and no fake signatures exist. Formal execution by founder and legal counsel remains pending.
- **Merchant / CA Comprehension Sessions:** Human comprehension sessions (5 scenarios, 5/5 unaided identification of source and next step) remain an open human gate. Checkpoint 1 and Checkpoint 2 are signed off at the technical layer only.

## Stop rules in force

- A wrong financial figure with a source citation: turn the feed off.
- A "filed / paid / settled / compliant" claim: turn the feed off.
- A cross-tenant or role-inappropriate fact: incident, turn the feed off.
- Any assistant path that mutates a record: incident, turn the feed off.
- Provider p95 above 3 s or error above 2%: narration stays off (it already is).

Kill switch: `AI_BRIEFING=off` (the feed is not called; Dashboard keeps its KPIs).
Provider: leave `FINOS_COPILOT_PROVIDER_ENABLED` unset or `false`.

## Commands to reproduce

```sh
npx tsc --noEmit
npm run lint
npm run build
npx vitest run src/lib/ai/copy.test.ts src/lib/server/ai/signals.test.ts
npm run verify
```
