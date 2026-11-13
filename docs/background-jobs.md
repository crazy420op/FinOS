# Durable background jobs

Implementation status: invoice PDF jobs, reminder dispatch and GST snapshot jobs are implemented and tested, including deadline, receipt-history and snapshot recovery. Application controls, Edge browser regressions and black-box production HTTP verification pass locally. The old `apps/worker/src/index.ts` remains a separate log-only demo and refuses production use.

## Consumer configuration

The production consumer requires all four settings, with no fallback to a developer workspace:

- `FINOS_WORKER_DATABASE_URL`: restricted `finos_app` database connection.
- `FINOS_WORKER_BUSINESS_ID`: the business UUID, matching the service API key.
- `FINOS_WORKER_BASE_URL`: HTTPS application origin; HTTP is allowed only on loopback.
- `FINOS_WORKER_API_KEY`: service key with only `jobs.process`.

After building packages, run `npm run start:production -w @finos/worker` from an environment containing those settings. It drains at most 25 jobs and exits, suitable for an external scheduler. Failed or lost deliveries produce a nonzero exit code. There is no automatically installed service or scheduler.

The consumer first checks its `jobs.process` access with `GET /api/v1/jobs/worker`.
An unavailable application or incorrect service key stops startup before any job
is claimed. Transient handler failures use exponential delays of 30, 60, 120 and
240 seconds before the fifth attempt (capped at one day if configured otherwise).
Configuration, authorization, oversized-artifact and ambiguous-provider failures
stop immediately for operator attention, retaining their error code.

## Operator recovery

Correct the cause before recovering a stopped job. With an explicitly configured
`FINOS_WORKER_DATABASE_URL`, run:

```sh
node scripts/requeue-background-job.mjs BUSINESS_UUID JOB_ID REQUEST_UUID "Reason the job can safely resume"
```

Keep `REQUEST_UUID` stable when retrying the same recovery command. Recovery
requires a reason, applies only to stopped supported jobs (including exhausted
expired claims before a scheduler sweep), resets the delivery
attempt budget, and appends an immutable `WORKER_JOB_REQUEUED` audit record in
the same transaction. Reusing a request id with different arguments is rejected.
The audit records the database principal; this DB-operator command does not
pretend to authenticate a named application user. It never changes completed
jobs, reminder dispatch history or execution idempotency results.

Requeueing a reminder with SENDING/UNKNOWN history does **not** authorize another
message: the dispatch ledger still blocks sending. Reconcile such outcomes with
the provider before taking any separate administrative action; do not erase the
ledger or guess that a timeout means no message was accepted.

An administrator can create a consumer-only key using the existing key script's optional fourth positional argument: `npm run api-key:create -- BUSINESS_UUID background-worker jobs.process`. The script prints the new key once; keep it outside source control. Existing script invocations retain their previous permission defaults.

## API and authority

`POST /api/v1/jobs` queues an invoice PDF with body `{ "kind": "INVOICE_PDF", "invoiceId": "..." }`. It requires `sales.draft`, a workspace version and an idempotency key. Job creation and its idempotency record commit atomically with the outbox entry.

It also accepts `{ "kind": "REMINDER", "invoiceId": "...", "channel": "WHATSAPP" }` (or `SMS`) with `collect.record`. Receipt reads require `collect.view`. Provider configuration and acceptance/unknown-outcome semantics are documented in `docs/reminder-provider.md`. An unconfigured provider fails honestly; no message is simulated as sent.

GST preparation accepts `{ "kind": "GST_SNAPSHOT", "snapshotKind": "GSTR1", "from": "2026-11-01", "to": "2026-11-30" }` (or `GSTR3B`) with `gst.prepare`; reads require `gst.view`. Dates must be ordered within one calendar month. The result is PREPARED JSON, never automatic review or filing. See `docs/gst-background-jobs.md`.

`GET /api/v1/jobs/JOB_ID` reports businessId, delivery status and artifact availability separately. Clients bind polling to the active tenant with x-business-id and reject mismatched tenant metadata. `GET /api/v1/jobs/JOB_ID/artifact` downloads the result with private/no-store caching. PDF reads require `sales.view`.

`POST /api/v1/jobs/JOB_ID/execute` requires `jobs.process` and the current claim token. Callers cannot supply invoice totals, recipients, templates or arbitrary URLs to the executor. Artifact reuse re-validates the current claim token and an unexpired lease in the same statement: a stale or expired claimant is fenced out even when the winning attempt already stored the artifact. The consumer acknowledges delivery only after a confirmed response for the same job.

## Delivery semantics and verification

The PostgreSQL adapter persists attempts, retry delays, current claim tokens, completion and dead letters. Runtime-role row-level security is enforced. Consumers filter their supported event types and do not acknowledge unrelated financial outbox records. The outbox remains append-only; retention is not implemented by deleting source rows or delivery acknowledgements.

This is at-least-once delivery. A database lease cannot undo an external HTTP effect. Effects must use a stable business/message identity or retain an explicit unknown-outcome record. Heartbeat loss aborts cooperative handlers and prevents acknowledgement. No timeout is described as proof that an external action failed.

Verified on a disposable PostgreSQL 16 instance: 100 jobs across 20 competing consumers, restart recovery, token fencing, persisted retries/dead letters and runtime-role tenant isolation. Row-lock waits that outlive a lease are rejected for completion, heartbeat and failure updates. Eight real invoice PDFs were generated through six competing consumers without duplicate artifacts; a lost acknowledgement reused the stored PDF.

Reminder integration tests use a mocked network adapter with the real database: competing executions send only once, unknown provider outcomes cannot resend, and provider acceptance after lease loss is recovered into a receipt by the next claim without another provider call. A table-lock regression reproduced two sends before the insert-ownership fix and one afterward.

GST integration tests verify actual domain snapshots and JSON artifacts, queue replay, recovery after snapshot commit plus lease loss and a cold workspace reload, and eight snapshots across six competing consumers. The combined background-job integration file has thirteen passing cases, including idempotent audited recovery with stale-token rejection, a stale claimant fenced out after the winner stored the artifact, and an expired lease that still owns the token rejected while its artifact remains unchanged.

No production database migration or real reminder delivery has been performed by this work. Provider acceptance and eventual delivery will remain separate states.

For database-required verification run `npm run verify -- --require-db --build`. Docker must be available: the integration harness creates disposable PostgreSQL clusters rather than using a supplied business database URL. Run `npm run test:release` after the build for the real production HTTP and browser checks. Pilot scheduling is prepared in `deploy/compose.yml`; see `docs/PILOT-DEPLOYMENT.md`.
