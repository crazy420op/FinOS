# Reminder provider dispatch

Implementation status: REMINDER jobs (WhatsApp Cloud API approved templates and MSG91 SMS Flow) are implemented and covered by mock-provider and real-PostgreSQL recovery tests. No real provider account, template or number has been exercised, and no production migration has been run. GST preparation jobs are documented in `docs/gst-background-jobs.md`.

## API contract

`POST /api/v1/jobs` queues a reminder with body `{ "kind": "REMINDER", "invoiceId": "...", "channel": "WHATSAPP" | "SMS" }`. The producer permission is `collect.record` (invoice PDF keeps `sales.draft`). `GST_SNAPSHOT` uses the separate contract in `docs/gst-background-jobs.md`. An `Idempotency-Key` header and a workspace version are required. Job creation, its idempotency record and the `worker.reminder.send` outbox entry commit atomically; a replay returns the original job without a second outbox row.

`GET /api/v1/jobs/JOB_ID` and `GET /api/v1/jobs/JOB_ID/artifact` require `collect.view` for reminders (`sales.view` for PDFs). Authentication happens before any job metadata is read, and a job of the other kind is not exposed to a caller holding only one kind's read permission. Reminder artifacts are JSON receipts with private/no-store caching.

`POST /api/v1/jobs/JOB_ID/execute` requires `jobs.process` and the current claim token. The executor dispatches on the job kind stored in the database. At delivery it re-reads the current workspace invoice, balance and buyer party, so the recipient phone, party name and balance come from the current party record — never from client input or stale values copied into the queued payload. A caller cannot supply message text, totals, recipients or URLs.

### Execute error map

| Condition | HTTP | Code |
| --- | --- | --- |
| Ledger row `SENDING`/`UNKNOWN`, or attempt token no longer owns the row | 409 | `RECOVERY_NEEDED` |
| Claim token or lease superseded after the ledger lock wait | 409 | `FENCED_OUT` |
| Ambiguous provider outcome (timeout, network error, 5xx, malformed 2xx) | 409 | `PROVIDER_UNKNOWN` (+ `providerCode`) |
| Channel/provider not configured | 503 | `PROVIDER_NOT_CONFIGURED` |
| Provider definitely rejected the request | 422 | `PROVIDER_REJECTED` (+ `providerCode`) |

## Configuration

Channels are disabled unless the environment is complete; a missing variable fails before any ledger write or network call. There are no defaults for secrets and no fallback to a developer workspace.

WhatsApp Cloud API (channel `WHATSAPP`, provider `WHATSAPP_CLOUD`):

- `WHATSAPP_API_TOKEN` — system-user access token with WhatsApp messaging scope.
- `WHATSAPP_PHONE_NUMBER_ID` — the sending phone number id.
- `WHATSAPP_GRAPH_VERSION` — Graph API version string, format `vXX.X` (e.g. `v21.0`). Required, no default; operators must set the version their template and account support. Official documentation currently shows v27.0, but no version is assumed in code.
- `WHATSAPP_TEMPLATE_NAME` — the Meta-approved template name.
- `WHATSAPP_TEMPLATE_LANGUAGE` — template language code, optional, default `en`.

MSG91 SMS Flow (channel `SMS`, provider `MSG91`):

- `MSG91_AUTH_KEY` — account auth key, sent as the `authkey` header.
- `MSG91_FLOW_TEMPLATE_ID` — the approved flow template id.
- `MSG91_SENDER_ID` — optional sender id; omitted from the request when unset.

## Provider endpoints (verified against official documentation)

WhatsApp Cloud API — endpoint, auth and success shape verified at developers.facebook.com (Cloud API > WhatsApp Business Account > Messages):

- `POST https://graph.facebook.com/<WHATSAPP_GRAPH_VERSION>/<WHATSAPP_PHONE_NUMBER_ID>/messages`
- `Authorization: Bearer <WHATSAPP_API_TOKEN>`
- Approved template message: `type: "template"`, template `name` and `language.code`, one `body` component with four positional text parameters in order: party name, invoice number, balance (`₹X.XX`), due date (or `Immediate` when the invoice has none). The template must have four body variables in that order.
- Success is a 2xx containing `messages[0].id`; that id is stored as `provider_ref`.

MSG91 SMS Flow — endpoint, auth, body and response verified against the official OpenAPI spec at `docs.msg91.com/sms/send-sms.openapi.yml`:

- `POST https://control.msg91.com/api/v5/flow` (host fixed to `control.msg91.com`, path exactly as documented, no trailing slash)
- `authkey: <MSG91_AUTH_KEY>` header
- Body: `{ "template_id": "...", "short_url": "0", "recipients": [{ "mobiles": "<digits>", "name": "...", "invoice_number": "...", "balance": "₹X.XX", "due_date": "..." }] }`, plus optional `sender`. The recipient variables must exist in the flow template.
- Success is a 2xx with `{ "message": "<request id>", "type": "success" }`; `message` is stored as `provider_ref`. Older responses that return `request_id` are also accepted.

Both adapters enforce a fixed host, reject redirects (`redirect: "error"`), and apply one 10-second deadline to the whole exchange: the timer stays armed through response-body consumption, so slow headers or a stalled body cannot hold a worker indefinitely. The body is bounded at 64 KiB, and a 2xx without the expected success field is UNKNOWN rather than success. A deadline, network error or unreadable body is recorded as UNKNOWN and is never retried automatically.

## Delivery semantics

Provider acceptance is not delivery. Receipts are persisted to `worker_artifacts` with status `accepted` (plus `provider_ref`) or `skipped`; the string `delivered` never appears, because no provider status webhook is consumed by this API. Receipts also record the delivery-time `partyId`, `partyName`, `recipientPhone`, `balancePaise` and `dueDate` used for the attempt.

Skips record a receipt and complete the job without sending a message. Reasons: `INVOICE_NOT_POSTED` (invoice is no longer posted), `INVOICE_SETTLED` (balance re-derived from current allocations and credit notes at delivery time is 0), `INVOICE_CANCELLED` (invoice missing or cancelled), `RECIPIENT_MISSING` (the current party has no phone). Recipient identity, party name, invoice number and balance come from the current workspace at delivery time, not from the queued payload; the client can never supply them.

The dispatch ledger is `finos.reminder_dispatches` (migration `020`): primary key `(business_id, job_id)`, composite foreign key to `finos.outbox(business_id, id)`, forced row-level security, and runtime grants of SELECT/INSERT/UPDATE but never DELETE. Statuses: `SENDING`, `ACCEPTED`, `REJECTED`, `UNKNOWN`, `SKIPPED`. `request_payload` holds the canonical dispatch metadata (invoice, party, recipient, balance, due date) committed before the external call; skip rows also store the original `skipReason`.

One atomic ledger transaction precedes every external request:

- No row: INSERT `SENDING` with a fresh unique attempt token and the canonical `request_payload`, committed before the provider call.
- Existing `ACCEPTED`: receipt replay only, rebuilt from the stored `request_payload` so later workspace edits cannot rewrite the accepted attempt; no resend, no provider call.
- Existing `SKIPPED`: terminal. Receipt replay uses the stored reason and metadata even if the invoice is reopened or the party changes later; no resend, no provider call.
- Existing `SENDING` or `UNKNOWN`: 409 `RECOVERY_NEEDED`; automatic resend is blocked to prevent double-messaging.
- Existing `REJECTED`: CAS update to `SENDING` with a fresh attempt token and the canonical metadata for the new attempt; zero rows updated means a concurrent execution won.

The transaction re-checks the current claim token, RUNNING delivery status and unexpired lease after any row-lock or insert wait and immediately before returning to the caller. A worker whose lease was superseded while blocked therefore fails with `JobFencedOutError` (409 `FENCED_OUT`) instead of calling the provider under an old token.

Attempt completion is CAS on `attempt_token`: the original attempt owner may finish its row even after the job lease expired, so a late-accepted `provider_ref` is retained and can never be overwritten by another attempt. An UNKNOWN outcome (timeout, network error, 5xx, unreadable or malformed 2xx response) records `UNKNOWN` with the provider code and surfaces 409 `PROVIDER_UNKNOWN`; it is never retried automatically. Balance formatting uses exact BigInt paise arithmetic, never `Number`, so large amounts cannot lose precision.

Concurrent execution of one job therefore results in exactly one POST to the provider: the second claim fails the ledger phase before any network call.

## Limitations

- No delivery webhooks: `accepted` is the terminal state this API observes. Operator visibility into actual delivery requires the provider's own consoles (Meta WhatsApp Manager, MSG91 SMS Logs).
- No real provider verification: tests use mock `fetch` implementations only. Template approvals, DLT/registration, number provisioning and rate limits are operator concerns.
- Recovery is manual: rows left in `SENDING` or `UNKNOWN` (for example after a crash between commit and response, or a lost response) require an operator decision; nothing resends them automatically. The ledger stores `error_code`, `error_message` and the raw provider response payload for that decision.
- Phone handling is digits-only sanitization of the stored recipient; numbers must be stored with country code and without punctuation for the provider's expected format (Meta: E.164 without `+`).
- Definite rejections, including HTTP 429, surface as 422 PROVIDER_REJECTED and use the worker's bounded exponential retry budget (five total attempts by default). Other executor validation/configuration errors stop for operator attention. Provider HTTP 408, network timeouts, 5xx and ambiguous responses remain UNKNOWN and never trigger automatic resend.

## Tests

`npx vitest run src/lib/server/backgroundJobs.test.ts src/lib/server/reminderJob.test.ts src/lib/server/reminderProvider.test.ts src/app/api/v1/jobs/route.test.ts` covers queueing validation and idempotent replay, server-sourced payloads, per-kind permissions, ledger fencing and CAS, one-POST concurrency guarantees, current-party sourcing and exact BigInt formatting, accepted/skipped receipt rehydration from stored dispatch metadata, terminal SKIPPED replay, UNKNOWN/REJECTED paths, config preflight, skip receipts and the full request+body provider deadline. `npm run typecheck` must pass on the whole tree.

If receipt persistence loses its lease after acceptance, the executor returns FENCED_OUT rather than reporting completion without an artifact. The durable acceptance remains recorded. A new valid claim rebuilds the receipt without resending; an exhausted delivery budget requires audited operator requeue. A stale claim cannot record failure against its replacement.

## Operator reconciliation for a stranded dispatch

Requeue does not resolve SENDING or UNKNOWN. First quiesce the tenant's worker
and confirm no executor still owns an active attempt. A database operator must
inspect the row by both business_id and job_id, including attempt_token,
request_payload, response_payload, provider_ref and timestamps, then reconcile
that exact recipient/template/time window in the provider console. Absence of
a console entry alone is not proof that no request was accepted.

If the result is still uncertain, retain UNKNOWN (a stranded SENDING row can
be changed to UNKNOWN using a conditional UPDATE matching business_id, job_id,
status='SENDING' and the observed attempt_token); do not resend or delete the
ledger row. If the provider positively confirms acceptance, an operator may
record ACCEPTED with that exact provider reference. Only a positively confirmed
rejection/non-acceptance permits recording REJECTED. Preserve the original
attempt token and request metadata, and make the conditional ledger update and
an append-only finos.audit_events record in one transaction, with the operator,
reason and provider evidence. A zero-row update means the state changed: stop
and inspect again rather than overwriting it. These are manual database
reconciliation operations, not functionality supplied by the requeue CLI.

After reconciliation, use the documented audited requeue command for a DEAD
job. ACCEPTED rebuilds the receipt without sending; REJECTED allows a new
bounded attempt; UNKNOWN/SENDING remain blocked. Never reset a row to SENDING,
clear the dispatch table, or infer delivery from acceptance to bypass recovery.

The default five-attempt rejection budget has four backoff waits totaling 450 seconds (7.5 minutes), plus execution and scheduler delay. Provider Retry-After headers are not consumed by this version. A longer rate-limit window can therefore exhaust the budget and require an audited requeue after the provider permits traffic. No automatic retry occurs for an unknown dispatch outcome.
