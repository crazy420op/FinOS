# Runbooks

Operational runbooks for the R1 pilot. Each is a starting checklist; owners must
be assigned before pilot admission.

## Provider outage

1. Confirm scope: which provider, which region, which event types are failing.
2. Enable provider settlement CSV as the reconciliation fallback (the matcher
   already ingests it).
3. Poll provider APIs for stale pending payments; do not treat browser redirects
   or screenshots as success.
4. After recovery, replay webhook events (durable webhook inbox deduplicates by
   provider account/event id).

## Payment mismatch (receipt vs. settlement vs. bank)

1. Find the receipt, its allocation and the settlement row.
2. Reconcile gross → net: `net = gross − fees − fee tax`.
3. Match the net to the bank statement row; leave unmatched movements visible.

## Duplicate import

1. Compare content hashes and source row identities.
2. Reject rows already linked to a result; route ambiguous identical rows for
   review rather than dropping them.

## Locked period correction

1. Reopen requires a specific permission, reason and audit trail.
2. Post a linked reversal or adjustment (never edit the posted journal).
3. Re-close and re-run the reconciliation report.

## Tenant access incident

1. Revoke the membership/session; rotate credentials.
2. Pull the audit trail and protected audit exports.
3. Confirm no cross-tenant rows via the isolation test suite.

## Database recovery

1. Restore the latest verified off-site archive to a fresh staging database,
   never over live books. The shipped backup timer runs daily at 02:00 UTC, so
   the recovery point is up to 24 hours before the failure. A shorter RPO
   requires WAL archiving and is not part of this release. Alert when the last
   successful off-site upload is older than 26 hours. See
   [Operations](../OPERATIONS.md) for the archive age and checksum checks.
2. Verify the archive's recorded SHA-256 before restoring. Run the restore drill
   with `--expected-sha256 <digest>` and a realistic `--max-age-hours` (default
   26). The drill checks ledger invariants, representative journal and invoice
   content, migration checksums, RLS/constraint counts, and row counts. Matching
   row counts alone are not proof of recovery.
3. RTO is not yet claimed. Record archive retrieval, checksum, restore,
   content verification, web and worker startup, smoke checks and traffic switch
   separately. Set an RTO only from a full-service staging drill at production
   data size.
4. Replay provider evidence and reconcile payments that occurred after the
   recovered point before resuming normal operations. A daily dump recovers the
   state at dump start; transactions committed during or after an un-paused dump
   are not in that archive.
