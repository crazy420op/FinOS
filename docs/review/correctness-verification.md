# Correctness verification: GST facts, workspace snapshot, artifact fencing

Status: three correctness slices implemented and committed on `merge/deep-engine`.
No push, pull request, deployment, production migration, or council result is
claimed by the implementation agent. Independent verification and final review
are complete for the repair candidate; results and scope are recorded below.

## Candidate

| Commit | Slice |
| --- | --- |
| `69cdd00` | starting point |
| `c9bab43` | `fix(gst): attribute rate buckets from append-only source facts` |
| `c8f816c` | `fix(workspace): read version, profile and rows from one snapshot` |
| `bb8987c` | `fix(worker): validate claim fencing before artifact fallback reuse` |
| `41aed1f` | `test(worker): cover stale and expired artifact fallback fencing` |
| `0845eda` | `docs(worker): state artifact fallback fencing rules` |

Branch checked before each edit, test run, and commit. No reset, clean, branch
switch, or `git add -A` was performed by this work.

### External commit note

`bb8987c` was created outside this session at 09:34:45 while the worker fix was
in progress. It contains the worker source and unit-test changes, but also swept
in two pre-existing user changes that this task had deliberately left alone:

- `scripts/migrate.mjs` (CRLF-tolerant checksum fallback)
- `packages/database/vitest.config.ts` (`fileParallelism: false`)

Those two files were not authored by this task. The worker integration test and
the documentation update were committed separately by named file.

## Database target

All database evidence uses the disposable PostgreSQL 16 container
`finos-correctness-20261113` on loopback `127.0.0.1:55439`, database
`finos_correctness_resume_test`, with
`FINOS_TEST_DATABASE_URL=postgresql://postgres:finos-disposable-only@127.0.0.1:55439/finos_correctness_resume_test`.
The application `.env` database was never used for tests. Migration 022 was
applied to this fresh disposable database; the migration runner auto-applies
sorted `NNN_*.sql` files.

## Slice 1: GST source-fact attribution

Implementation: migration `021_gst_tax_facts.sql` adds append-only
`finos.document_tax_facts` keyed by `(business_id, id)` with one row per source
fact, exact `taxable_paise` and serialized `tax_lines`, composite FK to
`tax_rule_versions (business_id, id)`, tenant RLS, and `SELECT, INSERT` grants
only. `MemoryStore` assigns the source UUID before the change log. Buckets are
attributed from source facts before display consolidation; totals are unchanged.
Legacy `document_tax_lines` are retained, not backfilled, and surfaced with
`unresolvedReason: "LEGACY_DOCUMENT_TAX_LINES"`; `netTaxPayable` stays derived
from register totals so unresolved tax remains payable. New snapshots carry
`calculationVersion: "SOURCE_FACT_V2"`; old snapshots are not rewritten.

Evidence:

| Check | Result |
| --- | --- |
| `packages/domain/test/gst.test.ts` | 7/7 passed |
| Full `@finos/domain` suite | 54/54 passed |
| `packages/database/test/gstTaxFacts.integration.test.ts` on the disposable DB | 4/4 passed |
| Full `@finos/database` suite at the time | 55/55 passed |

The database suite covers mixed and same rates, intrastate CGST/SGST
components, sales, purchases, credit notes, purchase returns, exempt/empty
facts, cold reload, runtime append-only enforcement, RLS, and legacy unresolved
handling. Migration details and limits are in
[`docs/gst-tax-fact-migration.md`](../gst-tax-fact-migration.md).

## Slice 2: one workspace read snapshot

Implementation: `Db.withReadSnapshot` opens
`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`, sets the transaction-local
tenant GUC, and runs all reads in one snapshot. `WorkspaceRepo.loadSnapshot`
returns `{ version, profile, state }`. Migration
`022_business_profile_snapshot.sql` adds the narrow `SECURITY DEFINER`
`finos.current_business_profile()` with `search_path = finos, pg_temp`, because
the runtime role cannot `SELECT finos.businesses` after migration 012. Cache hits
still validate through `getVersion`, and the optimistic `expectedVersion` guard
is unchanged.

Evidence from `packages/database/test/workspaceSnapshot.integration.test.ts`
(4/4 passed):

- RED evidence test: a plain `BEGIN` with an injected concurrent commit after the
  first hydrate query returns version `1n`, profile `"Older name"`, and the newer
  tax fact, proving the mixed generation.
- GREEN: the same injection under repeatable read returns version `1n`, profile
  `"Older name"`, and no tax fact.
- The next snapshot sees the whole newer state: version `2n`, profile
  `"Newer name"`, and exactly the injected fact.
- The restricted `finos_app` role reads the profile through the function while a
  direct `SELECT finos.businesses` is rejected with `permission denied`.
- A nonexistent business returns version `0n`, no profile, and empty hydrated
  collections.

The RED test passes by asserting the mixed plain-`BEGIN` result; it is evidence
of the defect rather than a suite that fails after the fix.

## Slice 3: artifact fallback fencing

Implementation: `persistJobArtifact` still inserts with
`ON CONFLICT (business_id, job_id) DO NOTHING` and no overwrite. When the insert
is skipped, the fallback now re-reads the artifact through a single query whose
predicates require `status = 'RUNNING'`, the same `claim_token`, and
`lease_until > clock_timestamp()`. Only that current unexpired claimant receives
`{ reused: true }`; a stale or expired claimant receives `JobFencedOutError`
even when the winner already stored bytes. Delivery acknowledgement remains a
separate operation.

Real-PostgreSQL RED evidence was captured by temporarily restoring the old
fallback, then the fixed code was restored:

| Case against the old fallback | Observed |
| --- | --- |
| A verifies, lease expires, B claims and stores, A persists | Resolved `{ reused: true, byteSize: 21, filename: "winner.pdf" }` instead of rejecting |
| Expired lease still owns the token, artifact already exists | Resolved `{ reused: true, byteSize: 29, filename: "stored.pdf" }` instead of rejecting |

GREEN evidence:

- `src/lib/server/backgroundJobs.integration.test.ts` 13/13 passed, including:
  - A verifies, its lease expires, B claims and stores the artifact, A's persist
    is fenced out, A's `complete` returns false, B's current reuse returns the
    winner bytes, and B's `complete` returns true. Exactly one artifact row
    remains and its bytes equal B's bytes.
  - An expired lease that still owns the token is fenced out while its existing
    artifact remains readable and unchanged.
- `src/lib/server/backgroundJobs.test.ts` 30/30 passed, including three fallback
  unit cases: superseded token, current unexpired reuse, and a current claim with
  no readable artifact.

## Full verification

Command (from the repository root):

```
FINOS_TEST_DATABASE_URL=postgresql://postgres:finos-disposable-only@127.0.0.1:55439/finos_correctness_resume_test \
  npm run verify -- --require-db --build
```

Result: all requested checks passed, with no skipped integration suites.

| Check | Result |
| --- | --- |
| `build:packages` | passed |
| `typecheck` | passed |
| `typecheck:packages` | passed |
| `lint` | passed |
| `test:tooling` | 8/8 passed |
| `test:server` (database enabled) | 440/440 passed, 35 files |
| `@finos/domain` | 54/54 passed |
| `@finos/contracts` | 3/3 passed |
| `@finos/database` | 59/59 passed, 6 files |
| `@finos/integrations` | 154/154 passed |
| `build` (`next build` + postbuild) | passed, 39 static pages generated |

Total: 718 tests passed, zero failed, zero skipped. The earlier server run
without `FINOS_TEST_DATABASE_URL` reported 11 skipped database tests; the
`--require-db` run above executed them.

## Limits

- No production migration, push, PR, deploy, or council review is claimed.
- `document_tax_lines` remains unbackfilled by design. Legacy tax stays in
  totals and is reported as unresolved, not assigned to a guessed rate bucket.
- The artifact race tests call `persistJobArtifact` directly to control the lease
  sequence deterministically. Full PDF rendering and end-to-end execution are
  covered by the other integration cases in the same file.
- The disposable database container and its role password mutation are left for
  root to clean up.

## Independent follow-up verification

The root review found and repaired two gaps before council:

- `1e0d6c7`: GSTR-3B snapshots now retain unresolved outward and inward facts,
  since both contribute to the net tax payable. A new regression failed when
  only the purchase fact was retained; both snapshot-kind cases now pass.
  The historical-data note now identifies preserved invoice line evidence and
  explains the provenance checks required before any recovery pass.
- `bb5d372`: cold workspace loads require `loadSnapshot`; a production fallback
  for old test doubles could perform separate reads. The new fail-closed
  regression first resolved unexpectedly, then rejected after removing that
  fallback. Test doubles implement the snapshot contract directly. The database
  interleaving test now calls the production transaction helpers rather than
  copying their isolation statements.

The independent `npm run verify -- --require-db --build` run passed on the same
task-owned disposable database. Its final production code is the source tree
at `bb5d372`. Results: tooling 8, server 441, domain 56, contracts 3, database 59,
integrations 154: **721 passed, zero failed, zero skipped**. Package builds,
app/package typechecks, lint and the production build all passed; 39 static
pages were generated. The adjusted snapshot test additionally passed database
typechecking and targeted ESLint after its helper change.

Local command output is in `.logs/correctness-root-verify.log`. No live provider
calls, production data repair, deployment, push or PR occurred. User-authored
untracked routing artifacts were left outside these commits.

## Clean committed-candidate verification

Source candidate `089bfa4e872619118ded166d07b9238a14f1da29` additionally fixes a
stale source-fact comment and preserves the real `AuthError` in the workspace
test mock. A new missing-business test reproduced the mock-export failure and
then passed with the intended 401 error. The workspace file has 12 passing
tests; targeted ESLint passed.

Concurrent e-invoice, authentication and inventory work appeared in the shared
checkout during review. A typecheck of those in-progress files reported errors
outside this repair candidate. They were not edited, staged or committed by
this task. To distinguish the committed repairs from that working tree, root
exported the exact candidate with `git archive` to a disposable source directory,
installed its locked dependencies with `npm ci --ignore-scripts --no-audit
--no-fund`, and ran `npm run verify -- --require-db --build` with the dedicated
test database. No application `.env` was copied into the archive.

All clean-source checks passed: tooling 8, server 442, domain 56, contracts 3,
database 59, integrations 154: **722 passed, zero failed, zero skipped**. App and
package typechecks, lint, package builds and the production build passed; 39
static pages were generated. Output is retained at
`.logs/correctness-clean-089bfa4.log` in the original repository.

The clean source archive also exercised a deliberate mutation of the actual
`Db.withReadSnapshot` implementation: replacing its repeatable-read statement
with plain `BEGIN` made the coherence regression fail on the newer tax fact.
The original source was restored byte-for-byte, verified by SHA-256, and all
four database snapshot tests passed again. Logs are
`.logs/correctness-snapshot-mutation.log` and
`.logs/correctness-snapshot-restored.log`.

No production migration, historical recovery pass, push, PR or deployment is
claimed.

## Final review disposition

The reviewed repair candidate is `1422fc007f4ecb51260c1d3ab1dc5fbfc7e6e6a2`;
its production source is the clean-tested `089bfa4` source plus verification
documentation. All three requested repairs are complete. The final root review
used GPT-6.1 Sol at medium effort and found no additional blocking defects.

Two council rounds were performed. GLM approved the first candidate with two
non-blocking nits; both were fixed and independently confirmed by Nemotron and
Gemini, who accepted the final candidate without blocking findings. DeepSeek
could not finish: the free route exhausted quota and the NVIDIA alternate
timed out waiting for response headers. It is not counted as an approval.
Gemini supplied the authorized independent fallback review. At the user's
request, the remaining GLM rerun was cancelled and the root agent completed
the final review; no replacement subagent was started for it.

Other work subsequently committed as `11aaf06` and concurrent changes to
integration-test infrastructure, inventory and decision-routing files are
outside this reviewed candidate. The repair production files were checked
against the pinned candidate and had not changed. This report does not extend
the 722-test result to unrelated working-tree changes.

The original cleanup attempt was rejected by automatic approval review. The
follow-through below records the subsequent state after the user requested
resolution of the migration and cleanup notes.

## Application schema and cleanup follow-through

The configured application target was inspected: local database `finos` on
`localhost:5432`, served by the existing `finos-db` container. Both reviewed
migrations, `021_gst_tax_facts.sql` and `022_business_profile_snapshot.sql`,
were already applied there. Their recorded checksums match the reviewed source
at `1422fc0` after the repository's newline normalization. They were not applied
again. Earlier statements that production migrations remained unapplied were
too broad: this task had not deployed them, but the configured local database
already contained them. No remote production environment was inspected.

Read-only validation confirmed the composite tax-rule foreign key, forced RLS,
runtime SELECT/INSERT grants with UPDATE/DELETE denied, restricted profile
function execution and fixed search path, and no direct runtime SELECT on
`businesses`. A read-only transaction under `finos_app` verified current-tenant
profile access and zero profile/fact rows under a different tenant context.
No application records were modified, and unrelated pending migrations were
not applied. The checks can be reproduced with
`node --env-file=.env .logs/verify-correctness-live-schema.mjs`.

The stopped task-owned `finos-correctness-20261113` container and its disposable
volume were removed after confirming the ownership label and that it shared
no volume with the live application container. `finos-db` was preserved.

Automatic approval review still rejected the exact temporary source archive
deletion, including a `-WhatIf` dry-run, with `blocked by policy`. The remaining
paths are the task-owned directory
`C:\Users\harsh\AppData\Local\Temp\finos-correctness-089bfa4-62595661c8d44ada847996aaf4b79e76`
and its `.zip` file. A narrowly scoped cleanup script is prepared at
`.logs/cleanup-correctness-archive.ps1`; it checks the exact target and retained
evidence and requires `-Execute`. After the user explicitly requested execution,
PowerShell refused to load it because unsigned scripts are prohibited on this
machine. A native PowerShell cleanup dry-run was then rejected by automatic
approval review with `blocked by policy`. No execution policy was changed and
no alternate deletion mechanism was used. The temporary directory and ZIP
remain; their removal requires an execution route permitted by the environment.
Verification logs remain in the repository's `.logs` directory.
