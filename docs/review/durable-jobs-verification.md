# Durable jobs verification

Status: all reported concrete defects fixed; final delta reviews complete.
Changes remain uncommitted. No deployment, production migration, remote CI result,
or real provider message is claimed.

## Accepted scope

Real invoice PDF generation, reminder dispatch, then GST preparation snapshots.
Immutable outbox messages are separate from delivery attempts, leases, artifacts
and reminder effect history. Financial formulas are unchanged. The production
consumer is bounded and requires an external scheduler.

## Current checks

| Check | Result |
| --- | --- |
| `npm run verify -- --require-db` on the disposable database | 656 tests passed, zero skips; lint and all app/package typechecks clean |
| Test breakdown | 393 root + 48 domain + 3 contracts + 50 database + 154 integrations + 8 tooling |
| Latest recovery regressions on real PostgreSQL | 11 application + 10 delivery tests passed |
| `npm run build` after the final recovery delta | Passed |
| Edge fixture suite against the final production build | 16 passed, zero skipped/failed/flaky |
| Compiled-worker HTTP stress against the final build | 10 PDF/GST jobs / 4 consumers, plus one configuration-stop/recovery case, passed in 7.6 seconds |
| npm full/production dependency audits recorded earlier this task | 0 known vulnerabilities |

Database tests use only task-owned PostgreSQL 16 container finos-stack-20261112,
loopback port 55436, database finos_stack. Runtime delivery queries exercise
finos_app row-level security. No existing business database is used.
Browser tests isolate API fixtures and are not real authentication/posting tests.
HTTP stress uses synthetic scoped keys and the actual production executors.
Evidence: background-http-stress.json, background-browser-results.json, source-inventory.json.

## Regressions and behavior

- Contended reminder executions retain one dispatch owner; SENDING commits before
  a network call. UNKNOWN/SENDING never authorize automatic resend.
- Provider deadline covers headers and body and cancels stalled readers. HTTP
  408 is UNKNOWN; definite rejection including 429 uses the bounded retry budget.
- Late acceptance survives lease loss. A stale executor reports FENCED_OUT;
  a valid claim rebuilds the receipt without credentials or another provider call.
- GST snapshot and idempotency result commit together. Cold retry after losing
  the artifact lease reuses the snapshot; preparation does not review or file.
- Oversized artifacts map to 413; oversized executor responses stop permanently.
- Polling sends a captured tenant header and rejects missing/mismatched businessId.
  Superseded pollers cannot overwrite the active tenant's state.
- GST Review requires gst.prepare. Read-only users see the responsible role.
  Job status panels render once; Collections offers reminders only for posted invoices.
- Database-required verification refuses a missing test URL before spawning checks.
- An expired exhausted claim reports Needs attention and can be audited/requeued
  without a scheduler sweep. A live final attempt remains protected. Replays
  create one recovery audit, reset fencing and reject the old token.
- Completion clears a previous failure code; a completed job no longer displays
  the old retry error. The PDF size guard is in the executor after rendering and
  in artifact persistence, not in the unchanged renderer.

The latest two recovery cases failed first on real PostgreSQL and passed after
fixing the repository. Package output was rebuilt before application retesting.

## Council record

Scores are independent opinions on each inspected revision, not test results.
Cancelled/interrupted reviews have no score. The strict all-above-nine target was not reached.

| Provider/model | Round 1 | Round 2 | Round 3 | Round 4 | Final delta |
| --- | --- | --- | --- | --- | --- |
| Pi / Nemotron | 8 | 8 | 8 | 9.0 | 9.0 |
| OpenCode / DeepSeek | 7.5 | 7 | 8.5 | 8.5 | 9.0 |
| Antigravity / Gemini | No score | 9.4 | 9.8 fallback | 9.5 fallback | 9.6 fallback |

Additional restarted API/UI reviews scored 9.0 and 8.5 and supplied permission,
tenant-binding and recovery-documentation findings, all addressed. The round-3
fallback's unsupported WebKit/global-certification claims were not adopted.
Round 4 independently reproduced 19 PostgreSQL cases (Pi), 16 Edge cases
(Antigravity), and focused mock/tooling/typechecks (OpenCode). All three final source-only delta reviews found no concrete defect. They did
not rerun tests; runtime verification above is recorded separately. Remaining
deductions concern live-provider/deployment evidence and an additional blocking
lock-wait test for requeue, which was noted as a coverage gap rather than a
reproduced failure. No scores were rounded up or replaced with earlier scores.
Detailed historical adjudication: durable-jobs-review-history.md.

## Operational boundaries

No live WhatsApp/MSG91 account/template was exercised. Acceptance is not handset
delivery and no delivery webhook is installed. Ambiguous outcomes require manual
provider reconciliation; requeue never clears effect history. The runbook names
conditional audited ledger reconciliation and warns that absent provider logs
are not proof of non-acceptance. GST prepares workpapers only. Execution
idempotency uses the existing 90-day window. Default rejection backoffs total
450 seconds; Retry-After is not consumed, so longer limits can exhaust the
budget and need audited recovery. See ../reminder-provider.md and ../background-jobs.md.

## Cleanup

The task-owned PostgreSQL container was removed after verifying its full id and
finos.audit label. The temporary app server was already stopped. Existing
business databases and other services were left untouched. All 383 inventoried
source/configuration hashes still match the verified freeze.
