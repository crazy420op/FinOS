# Durable jobs verification

Status: implementation, full verification, UI browser regressions and production
HTTP stress verification complete. Council follow-up reviews are in progress.
No commit, deployment, production migration or real provider message was made.

## Accepted scope

Invoice PDF generation, reminder dispatch, then GST preparation snapshots,
using a durable PostgreSQL consumer. The immutable outbox remains separate
from delivery attempts, leases and artifacts. Financial formulas are unchanged.
Preparation, review, provider acceptance and delivery remain distinct states.

## Checks completed

| Check | Result |
| --- | --- |
| `npx vitest run src/lib/server/backgroundJobs.integration.test.ts` with the dedicated disposable database | 10 passed |
| Reminder/provider/body-reader focused run, including the then-current six integration cases | 57 passed |
| `npm run typecheck` after GST integration tests | Passed |
| `npm run build:packages` with all three production worker event types | Passed |
| Scoped reminder/worker/stress-script ESLint | Passed |
| `npm run verify -- --require-db --build` with the disposable database | Passed; 654 tests, no skipped integration tests |
| Production rebuild after UI permission/copy corrections | Passed |
| Edge browser suite against the production server | 16 passed; no skipped or flaky cases |
| Black-box HTTP stress, compiled workers and real PostgreSQL | 10 completed jobs / 4 consumers, plus one configuration-stop/recovery case; 7.4 seconds |
| Full and production npm dependency audits | 0 known vulnerabilities |

The integration database is the task-owned PostgreSQL 16 container
`finos-stack-20261112` on loopback port 55436, database `finos_stack`.
Tests use synthetic seed data and mocked provider transport. Runtime-role
delivery queries exercise row-level security. No existing business database
was used.

## Regression evidence

- Two reminder executions blocked before their first ledger insert produced
  two provider calls on the old implementation. Conditional insert ownership
  now permits one call; the losing execution cannot overwrite SENDING.
- A stalled provider response returned TIMEOUT but left the active reader
  uncancelled. The regression now asserts underlying stream cancellation;
  the shared bounded reader accepts a cancellation signal.
- A late accepted reminder could not rebuild its receipt after provider
  credentials were removed. Replaying accepted/skipped durable records now
  requires no provider credentials; new dispatches still require configuration.
- GST execution was interrupted after its snapshot transaction committed but
  before artifact persistence. A new claim after cold workspace hydration
  reused the same snapshot, with no second snapshot row.

## Concurrency and artifacts

The ten integration cases verify actual PDF bytes and JSON artifacts,
idempotent queue replay, stale-claim rejection, unknown reminder outcomes,
late acceptance recovery, and GST preparation without review or filing.
Eight PDFs and eight GST snapshots each completed through six competing
consumers in separate tests. The delivery repository's separate integration
suite also covers 100 deliveries across 20 consumers, final-attempt dead letters,
row-lock waits exceeding leases and tenant isolation.

`scripts/stress-background-jobs.mjs` passed against a production HTTP server,
synthetic scoped API keys and four independently compiled worker processes.
It verified actual PDF bytes and PREPARED GST JSON, private downloads, one
attempt per job, stale-version idempotent replays and authorization/tenant denials.
A wrong service key failed preflight without consuming an attempt. Evidence:
`docs/review/background-http-stress.json` and `background-browser-results.json`.
An unconfigured reminder stopped after one attempt without a dispatch record.
Running the operator recovery CLI twice produced one audited recovery.

## Review record

Round 1 scores received: Pi/Nemotron 8/10 and OpenCode/DeepSeek 7.5/10;
No third durable-job review was recovered from the interrupted orchestration.
A fresh three-provider round is being requested on the verified fixset.
No minimum score is represented as achieved.

Adjudicated fixes include exponential retry delays; immediate operator-required
stops for configuration/ambiguous outcomes; startup authorization preflight;
idempotent audited requeue without clearing effect history; a shared artifact
size guard; corrected GST documentation; terminal skip-history protection; and
clearer retry/attention labels. Default-unfiltered generic repository behavior
and backlog-sort optimization were noted as non-defects; production/recovery
constructors explicitly allowlist supported events. UI follow-up also removed
unscoped session caching, invalidated superseded pollers and corrected receipt
creation to use the server's `collect.record` permission.

## Limits

No real WhatsApp/MSG91 account or approved template was exercised. Provider
acceptance does not prove delivery; there are no delivery webhooks. Ambiguous
dispatches require manual provider reconciliation and are never resent
automatically. GST jobs prepare workpapers only. Execution idempotency records
use the existing 90-day retention window; recovery after that window is an
operator concern. An external scheduler must invoke the bounded consumer;
no service or schedule was installed automatically.

## Round 2 trust-boundary follow-up

Pi/Nemotron returned 8/10 with no blocking defect, plus two edge cases.
A posted invoice cannot normally revert to draft through the domain service;
execution nevertheless now records INVOICE_NOT_POSTED for an unposted source.
The late-acceptance path previously retained its durable provider reference but
returned completed with zero artifact bytes after fencing. It now propagates
FENCED_OUT, eliminating nullable receipt results and misleading reused flags.
The new lease holder already reclaims expired work and rebuilds the acceptance
receipt without sending again. Throwing cannot permit the stale worker to fail
its replacement's claim; final-attempt exhaustion still requires operator
requeue. The review's claim that merely throwing prevents budget exhaustion
was therefore not adopted as a guarantee.

Regression tests failed first on both unposted statuses and the false-completed
response, then passed after the fix: 31 reminder tests and 10 real PostgreSQL
integration cases. The integration case verifies the new token, original
provider reference, artifact reconstruction and exactly one mocked provider
call. Typecheck and scoped ESLint passed. The refreshed full verification passed 640 tests with no skipped integration cases, lint, all typechecks and production build. The compiled-worker HTTP stress test passed again in 7.6 seconds.

## Round 2 UI/worker follow-up

Antigravity/Gemini scored the scoped review 9.4/10 and found the PDF-specific
size check still threw a generic error before reaching the shared artifact
limit. A regression using an oversized renderer result failed on the executor's post-render size check.
That executor check now throws JobArtifactTooLargeError, so the existing execute route returns
413 ARTIFACT_TOO_LARGE and the worker stops instead of treating it as transient.
A route regression also asserts that HTTP mapping. The focused service, route
and worker HTTP suite passed 82 tests; scoped lint passed. Full verification
is being refreshed after this one-line fix.

## Round 2 persistence follow-up

OpenCode/DeepSeek scored the scoped review 7/10. It confirmed the earlier
backoff, audited recovery and artifact fixes, but found 422 PROVIDER_REJECTED
was incorrectly stopped immediately by the worker. The worker now retries
that specific definite rejection within the existing five-attempt budget;
other executor validation errors remain operator-required. Provider HTTP 408
is now UNKNOWN, not REJECTED, so a provider timeout cannot become a duplicate
send through this retry path. HTTP 429 remains a definite rate rejection.
The worker/provider regressions failed first, then passed with the reminder
suite (63 tests). Typecheck passed. GST docs now identify migration 019,
artifact_data bytea, the 10 MiB cap and forced tenant RLS accurately.

The full verification after the PDF fix passed 642 tests, lint, typechecks
and production build. The refreshed full verification after the retry classification changes passed
647 tests with no skips, typechecks, lint and the production build. The Pi reminder and Antigravity PDF follow-up turns
were interrupted by the client and supplied no final scores. Nothing has
been committed or submitted to CI; local checks are not represented as CI.

## Current review state

Round 3 requests cover persistence/retries (OpenCode), reminder trust boundaries
(Pi), and API/UI/artifact contracts (Antigravity). The Antigravity request was
client-cancelled before a result and is being restarted as a fresh read-only
review; no score is assigned to cancelled or failed turns. The latest frozen
source passed 647 tests with no skips, the production build and 12 Edge tests.
The final HTTP stress evidence records 10 completed jobs, four consumers and
one stopped configuration case with audited idempotent recovery in 7.6 seconds.
There are no claimed remote CI results, commits or deployments.

The high-mode Antigravity recheck was client-cancelled a second time without
result. A fresh Gemini 3.8 Flash Medium fallback review was requested instead;
this is recorded as a lower-effort fallback, not a completed high-effort review.
The existing Pi and OpenCode round-3 requests were left intact. No duplicate
replacement tasks were created for them. A final hash comparison confirmed all
383 inventoried source/configuration files still match the verified freeze.
The recorded Edge result remains 12 passed, zero skips, failures or flaky cases.
Council scores above nine are not yet established for the final source.

## Round 3 UI permission follow-up

A completed API/UI review scored 9.0/10 and reproduced an enabled GST Review
control for gst.view-only users, plus duplicate GST/Sales job status panels.
The new browser tests failed first on the support Review button and two
artifact links for each tracked job. Review now requires gst.prepare in both
the UI and click handler; read-only users see the responsible role. GST keeps
one global status panel. Sales uses its dialog panel while viewing an invoice
and the module panel after closing it. Authorized preparers retain Review.
The production build and full browser suite are being refreshed.

The lower-effort Antigravity fallback independently scored the preceding
backend/client fixset 9.8/10, with 97 mock tests and typechecks reported. Its
claims of WebKit coverage, simulated HTTP stress of 413/422/408, universal
mathematical soundness and production readiness exceed the recorded evidence
and are not adopted here. Browser verification uses Microsoft Edge, and the
HTTP stress script tests PDF/GST processing, authorization and configuration
recovery; 413/422/408 classifications have separate focused regression tests.
The latest GST permission findings take precedence over a broad no-defect
statement. A score remains an opinion within the reviewer's inspected scope.

## Final contracts follow-up

A further independent restart review scored 8.5/10 and confirmed the five core
backend contracts with 99 focused tests and typechecks. Its follow-ups are now
addressed: the worker table directly asserts 413 ARTIFACT_TOO_LARGE is permanent
and FENCED_OUT remains retryable; job status includes businessId, polling sends
x-business-id for its captured tenant and rejects mismatched/missing tenant
metadata; and the reminder runbook describes manual, conditional, audited
ledger reconciliation before requeue. It never treats a missing provider log
as proof of non-acceptance. Missing/mismatched tenant regressions failed first,
then the client/worker/status suites passed 54 tests. The UI follow-up passed
14 Edge tests after the permission and duplicate-panel fixes. These latest
contract changes require another final build/browser verification.

## Consolidated round 3 findings

The original Pi and OpenCode round-3 tasks were discovered complete when their
supersession was requested; cancelling returned completed and preserved their
results. Pi scored 8/10 and found unposted invoices offered reminders in
Collections. Its new browser regression failed first on a draft invoice; the
receivable reminder list now includes posted outstanding invoices only.
OpenCode scored 8.5/10 and confirmed the earlier retry/migration fixes, then
identified verification skip visibility, retryable oversized executor responses,
and an exhausted expired job labelled Retry scheduled. New regressions failed
first for all three. The --require-db verification option now requires the test
URL before spawning checks; ordinary mode warns explicitly when absent. The
bounded executor reader throws a permanent DeliveryError directly (adding a
code to the HTTP-response list alone would not cover this earlier throw).
Expired final-attempt status is now dead/Needs attention. Focused worker/status
43 tests and tooling 8 tests passed after fixes.

The 7.5-minute default retry backoff window and unsupported Retry-After hint are
now explicit operational limits. SMS UI controls, historical per-attempt audit
expansion and unrelated authentication optimization remain outside this bounded
fixset. These observations do not justify changing accepted product scope.
The server's existing global nosniff header covers artifact routes.
The final database-required full verification and browser/stress checks are in
progress; no new minimum council score has been claimed.

## Final frozen verification

After all findings above were addressed, npm run verify -- --require-db --build
passed: 392 root, 48 domain, 3 contracts, 49 database, 154 integrations and
8 tooling tests (654 total, zero skips), clean app/package typechecks and lint,
and a production standalone build. The final Edge suite passed all 16 cases
with no skips/failures/flakiness, including read-only GST review, single-panel
rendering, mismatched-tenant polling rejection and posted-only reminders.
Compiled-consumer HTTP stress passed again: ten completed PDF/GST jobs across
four processes, plus unconfigured-reminder stop and audited idempotent requeue,
in 7.4 seconds. The source inventory is refreshed for the final review freeze.

The next consolidated council round will let one reviewer independently run
the disposable PostgreSQL suites and another rerun the fixture-isolated Edge
suite, so their conclusions need not rely only on parent-run evidence. Test
writes remain confined to the task-owned container. No real provider sends,
production migrations, commits, deployments or remote CI are authorized or
claimed. Scores remain pending and independent.

## Round 4 recovery follow-up

OpenCode independently scored the frozen baseline 8.5/10 and found that logical
Needs attention/dead for an exhausted expired RUNNING job did not match the
operator requeue precondition while the scheduler was stopped. It also found
a completed retry retained last_error_code. Both were reproduced against real
PostgreSQL before fixing them: scheduler-free recovery rejected the exhausted
job, and a successful retry still showed TRANSIENT. Requeue now accepts only
DEAD or locked, expired, exhausted RUNNING rows; a live final attempt remains
protected. Recovery keeps the same atomic audit/version bump and token reset.
Completion clears the old failure code. The PDF attribution above now names
the executor's post-render guard, not the unchanged renderer itself.

Pi independently reran the previous baseline's two PostgreSQL suites (19/19,
zero skips), found no additional defect and scored 9.0/10. The last API/UI
review is still pending. These baseline scores are not claimed as approvals
of the newer recovery delta; a fresh recheck is required.
