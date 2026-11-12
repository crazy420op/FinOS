# GST snapshot background jobs

Implementation status: `GST_SNAPSHOT` queueing, execution and JSON artifacts are
implemented and covered by unit tests and real PostgreSQL integration tests.
The production consumer includes `worker.gst.snapshot`. Application UI wiring,
Edge browser regression tests and black-box production HTTP verification pass.
The job makes no external provider call and does not file a GST return.

## API contract

`POST /api/v1/jobs` accepts:

```json
{
  "kind": "GST_SNAPSHOT",
  "snapshotKind": "GSTR1",
  "from": "2026-11-01",
  "to": "2026-11-30"
}
```

- `snapshotKind` is `GSTR1` or `GSTR3B`.
- `from` and `to` are valid `YYYY-MM-DD` business dates, inclusive, ordered
  (`from <= to`) and in the **same calendar month**.
- `invoiceId` is not required and is not accepted as a GST identity.
- The producer permission is `gst.prepare`.
- An `Idempotency-Key` header and the `x-workspace-version` precondition are
  required. Job creation, its `job.queue` idempotency record and the
  `worker.gst.snapshot` outbox row commit in one `runCommand` transaction. A
  replay returns the original job without a second outbox row.
- Client totals, document ids, actor identity and a review flag are never
  stored in the outbox payload. Only the validated kind/period and the actor
  from the authenticated queue request are copied.

`GET /api/v1/jobs/JOB_ID` and `GET /api/v1/jobs/JOB_ID/artifact` require
`gst.view` for GST jobs. PDF jobs keep `sales.view`; reminders keep
`collect.view`. The kind-to-read-permission mapping is exhaustive in
`backgroundJobs.ts`, so a sales-only or collections-only caller cannot read GST
metadata or artifact bytes. Authentication happens before any body or job
metadata is read, and API keys are re-checked with the same per-kind
permission. Status responses never include claim tokens or lease internals.

`POST /api/v1/jobs/JOB_ID/execute` requires `jobs.process` and the current
claim token. The request body carries only the claim token; the job kind,
period and actor always come from the server-side outbox payload.

## Snapshot semantics

Execution calls the canonical domain service:

```ts
workspace.services.gst.createSnapshot({
  businessId,
  kind,        // from the queued payload
  from,        // from the queued payload
  to,          // from the queued payload
  generatedBy, // actor copied from the authenticated queue request
  review: false,
});
```

`review` is always `false`. The snapshot is always `PREPARED`, never
`REVIEWED` and never `FILED`. Reviewing a snapshot remains the existing
separate manual `gst.prepare` workflow. Snapshot totals, buckets and document
ids are derived from the authoritative workspace at execution time; no client
financial values or document lists are used.

## Durable idempotency and fencing

1. The executor verifies the current outbox delivery claim token, lease and
   event type before computing anything.
2. It computes the snapshot inside `runCommand`. The snapshot insert and its
   idempotency record (`operation = "job.gst.snapshot"`, `key = jobId`, fixed
   canonical request hash) commit in the same transaction. `runCommand`
   serialises concurrent commands for the business.
3. The idempotency check happens **before** `createSnapshot` runs, so a retry
   replays the original snapshot and never appends a second snapshot change.
4. The JSON artifact is generated without holding a transaction or lock, then
   persisted into `finos.worker_artifacts` with a second claim/lease check.

A snapshot can commit before the artifact if the lease changes between steps
2 and 4. That is recoverable, not exactly-once: the next claim for the same
job replays `job.gst.snapshot`, reuses the same snapshot id and writes the
missing artifact. The database lease proves current claim ownership, not that
an external effect happened exactly once. This job has no external effect;
the committed snapshot row plus its idempotency record are the durable
idempotent result.

## Artifact format

Artifact content type is `application/json`; caching is private/no-store.
Values are produced with `jsonSafe(snapshot)`: `Money`/`Decimal` serialise to
exact decimal strings and any `bigint` to a string, never through `Number`.

```json
{
  "id": "gst_...",
  "snapshotId": "gst_...",
  "businessId": "...",
  "kind": "GSTR3B",
  "periodKey": "2026-11",
  "from": "2026-11-01",
  "to": "2026-11-30",
  "status": "PREPARED",
  "generatedAt": "2026-11-12T...",
  "generatedBy": "user-uuid",
  "taxableValue": "1000.00",
  "taxAmount": "180.00",
  "netTaxPayable": "180.00",
  "buckets": [],
  "documentIds": ["..."],
  "preparation": {
    "status": "PREPARED",
    "prepared": true,
    "reviewed": false,
    "filed": false,
    "note": "GST preparation workpaper only. Not reviewed or filed; no GST portal submission was performed."
  }
}
```

`snapshotId` is the exact durable snapshot identity. The artifact is a
preparation workpaper, not a filed return. The existing manual review workflow
may later mark the snapshot `REVIEWED` in the workspace, but this artifact is
read-only historical output and is not rewritten by that workflow.

## Failure and recovery map

| Condition | HTTP | Code |
| --- | --- | --- |
| Job not in the outbox or not a served event type | 404 | `NOT_FOUND` |
| Delivery is not `RUNNING` | 409 | `CONFLICT` |
| Claim token or lease is no longer current | 409 | `FENCED_OUT` |
| Invalid period, malformed payload or bad claim token | 400 | `BAD_REQUEST` |

A fenced-out attempt that already committed a snapshot leaves the snapshot
and idempotency record in place. The next claim for the same job id reuses
them; it does not create a second snapshot.

## Limits

- No GSTR-1/GSTR-3B filing, portal submission or external provider call.
- The GST screen queues snapshots and displays the most recently tracked job.
  There is no runtime job-list endpoint.
- Apply migrations 018–020 for the durable-job stack. Migration 019 creates
  `finos.worker_artifacts`; JSON and PDF bytes use its `artifact_data bytea`
  column with a 10 MiB limit and forced tenant row-level security.
- Idempotency retention follows the existing 90-day record window. Recovery of
  a snapshot older than the retained idempotency record is an operator concern.
