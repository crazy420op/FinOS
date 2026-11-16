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
- `POST /api/v1/copilot` now requires `FINOS_COPILOT_PROVIDER_ENABLED=true` and an
  OWNER session. Default is 501; non-owner is 403. The local assistant never calls it.

## Live smoke (dev server, 16 Nov 2026)

Against the seeded demo business on `http://localhost:3000`:

- `GET /login` -> 200.
- `GET /api/v1/ai/signals?period=2026-11` without a session -> 401
  `UNAUTHENTICATED`.
- Same read with an owner session -> 200. The feed returned `gst.readiness`
  (7 unresolved facts) and `receivables.overdue` (2 parties, INR 141,600.00),
  with exact strings and fixed report paths.
- `POST /api/v1/copilot` with an owner session and CSRF -> 501
  `PROVIDER_NOT_CONFIGURED`; remote routing is off as intended.
- Started the server with `AI_BRIEFING=off`, then `GET /api/v1/ai/signals` ->
  404. Restarted normally -> 200. The kill switch is live-drilled.
- No receipt, invoice, journal, period or setting was posted during the smoke.

## Verification

| Check | Command | Result |
|---|---|---|
| Typecheck | `npx tsc --noEmit` | exit 0, no diagnostics |
| Lint | `npm run lint` | exit 0, no diagnostics |
| Production build | `npm run build` | exit 0; `/api/v1/ai/signals` compiled; standalone output ready |
| Focused tests | `npx vitest run src/lib/ai/copy.test.ts src/lib/server/ai/signals.test.ts` | 2 files, 13 tests passed |
| Full local gate | `npm run verify -- --build` | exit 0; all requested checks passed |

## What the tests prove

- A clean business renders no signal; the feed reports all six checks ran.
- Overdue receivables and payables produce exact `INR` strings from the domain
  report, not from a model.
- A closed period produces an info state; a failed receivables read is omitted and
  counted as unavailable while the other checks still render.
- Low stock counts items at or below reorder and distinguishes out of stock.
- An unknown payout or an unbalanced trial balance is critical.
- GST preparation surfaces a control variance, unresolved tax facts and a missing
  HSN.
- Every signal uses a `nav.*` action and a fixed `/api/v1/...` source path; every
  signal has 1-4 facts and a non-empty acknowledgement key.
- Invalid and future periods are rejected.
- The copy deck has no banned claim in English or Hindi.

## Not verified, and honestly not claimed

- No merchant or CA comprehension session has been run. Checkpoint 1 is not signed.
- No browser/Playwright run for the new cards. Layout at 360 px is implemented but
  not captured. `npm run test:ui` remains a separate gate.
- The month-end packet has not been print-tested.
- The party context strip is mounted on the invoice, supplier bill, receipt and
  payment forms; its keyboard flow has not been run in a real browser.
- Remote narration is not implemented: no consent screen, no bounded narrative
  adapter, no provider eval corpus, no telemetry, no kill-switch drill.
- The provider DPA, India region and DPDP position are not signed.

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
