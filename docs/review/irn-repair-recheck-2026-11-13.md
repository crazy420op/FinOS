# Independent Re-review: repaired IRN workflow (`11aaf06`)

**Date:** 2026-11-13  
**Frozen scope:** commit `11aaf06b9ce021cf130382a097659cf60da3b316`  
**Verdict:** **BLOCKS ACCEPTANCE** — the repair adds the intended database/RLS primitives and repairs the client/body-limit path, but the environment boundary, provider DTO, pre-claim failure behavior, and claim lifecycle still permit unsafe or incorrect IRN outcomes.

This is a source re-review, not an implementation plan and not an endorsement of the author's pass claims.

## Verification performed

- Confirmed the frozen commit contains only the six scoped files: migration 023, `gstOperations.ts`, its unit/integration tests, the e-invoice route, and `Sales.tsx`. The parallel inventory/decision-routing work was not inspected as part of this commit and was not touched.
- `git diff --check 11aaf06^ 11aaf06`: clean.
- Safe test command run:
  `npx vitest run src/lib/server/gstOperations.test.ts src/app/api/v1/providerBodyLimits.test.ts --reporter=verbose`
  - **2 files passed; 24 tests passed** (20 unit + 4 body-limit).
- **The PostgreSQL integration suite was deliberately not run.** Its setup mutates the cluster-global `finos_app` role as described below. The claimed seven real-database passes therefore remain unverified by this review.
- No live provider was called.

## Repairs that are genuinely present

- Operational GST queries now use `pg().withBusiness(...)`, which sets the tenant GUC and commits/rolls back a real transaction ([pool.ts:21-35](../../packages/database/src/pool.ts#L21-L35)).
- A PostgreSQL claim is inserted in its own transaction before provider dispatch, and the successful finalize callback updates the claim, IRN row, operation log, and provider event in one transaction ([gstOperations.ts:658-708](../../src/lib/server/gstOperations.ts#L658-L708), [gstOperations.ts:767-822](../../src/lib/server/gstOperations.ts#L767-L822)).
- The body is parsed before the route checks the idempotency key, and the four provider body-limit cases pass.
- `Sales.tsx` now uses `postCommand`, which supplies same-origin credentials, CSRF, an idempotency key, the workspace-version header when a version is loaded, and a store refresh ([commandClient.ts:30-60](../../src/lib/commandClient.ts#L30-L60), [Sales.tsx:704-749](../../src/components/modules/Sales.tsx#L704-L749)).
- Production currently fails closed when no adapter is resolved.

## Prioritized findings

### 1. Critical — the integration test changes a cluster-global application role

**Evidence:** [gstOperations.integration.test.ts:87-107](../../src/lib/server/gstOperations.integration.test.ts#L87-L107) runs `ALTER ROLE finos_app PASSWORD ...` and connects as that role. The teardown at [gstOperations.integration.test.ts:146-163](../../src/lib/server/gstOperations.integration.test.ts#L146-L163) does not restore the role password and cannot restore it safely after overwriting it. PostgreSQL roles are cluster-wide: changing this role affects every database on the shared cluster, not only `finos_test`.

This can immediately break the running application's pooled connections and also affects another database or tenant using the same role. Separately, migration 002 contains a cluster-global `ALTER ROLE ... PASSWORD`, so applying migrations to a new database on a shared cluster is not role-isolated either.

**Required remedy:** never mutate `finos_app` in tests. Create a uniquely named, per-run test login role with `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, and `NOBYPASSRLS`; grant it the same schema/table privileges (or the `finos_app` role membership) needed by the RLS runtime; use only that role for the runtime connection; and revoke/drop it in a `finally`/`afterAll` path even when setup fails. Keep the test URL restricted to a disposable database, but do not treat a disposable database as role isolation.

### 2. Critical — a failed durable pre-claim is swallowed and the remote call still proceeds

**Evidence:** the claim insert is at [gstOperations.ts:662-674](../../src/lib/server/gstOperations.ts#L662-L674), but every non-`23505` error is discarded at [gstOperations.ts:703-708](../../src/lib/server/gstOperations.ts#L703-L708). Execution then reaches provider dispatch at [gstOperations.ts:721-763](../../src/lib/server/gstOperations.ts#L721-L763) with `preClaimCommitted === false`. Claim lookups also swallow every database error and return `null` ([gstOperations.ts:325-336](../../src/lib/server/gstOperations.ts#L325-L336), [gstOperations.ts:350-359](../../src/lib/server/gstOperations.ts#L350-L359)).

A missing migration, missing grant, RLS/connection failure, or transient database error can therefore produce a remote IRN without a durable claim. The central crash-safety invariant is not fail-closed. The integration test simulates a failure only in `invoice_irns` **after** dispatch ([gstOperations.integration.test.ts:482-524](../../src/lib/server/gstOperations.integration.test.ts#L482-L524)); it does not cover pre-claim failure.

**Required remedy:** fail closed on every claim lookup/insert error; do not dispatch unless the durable claim commit is confirmed. Distinguish only the expected uniqueness race from operational errors. Add a regression test asserting provider call count is zero when the pre-claim insert fails.

### 3. Critical — legacy simulation IRNs are promoted as LIVE, and mode segregation is defeated by the existing primary key

**Evidence:**

- Migration 023 gives existing rows `mode = 'LIVE'` while giving them `generated_by = 'SIMULATION'` ([023_irn_orchestration.sql:43-58](../../packages/database/migrations/023_irn_orchestration.sql#L43-L58)). PostgreSQL applies the constant default to preexisting rows.
- The live lookup filters only `mode = 'LIVE'` ([gstOperations.ts:275-294](../../src/lib/server/gstOperations.ts#L275-L294)), so those legacy simulation rows pass as live.
- The separate invoice presentation path selects every `invoice_irns` row without mode or status and attaches it to the invoice ([invoiceIrns.ts:4-10](../../src/lib/server/invoiceIrns.ts#L4-L10)). Thus an old simulation artifact is also promoted into the UI/PDF path.
- `invoice_irns` still has primary key `(business_id, invoice_id)` ([008_invoice_irns.sql:1-9](../../packages/database/migrations/008_invoice_irns.sql#L1-L9)), while the finalize upsert overwrites that single row ([gstOperations.ts:785-797](../../src/lib/server/gstOperations.ts#L785-L797)). A LIVE request therefore replaces the SIMULATION row rather than coexisting with it.
- The integration “simulation vs live” case passes only because it accepts that overwrite ([gstOperations.integration.test.ts:585-651](../../src/lib/server/gstOperations.integration.test.ts#L585-L651)); it does not prove two modes coexist.

**Required remedy:** explicitly classify and backfill legacy rows before allowing LIVE reads. Because the pre-commit production route did not generate IRNs, legacy rows must not be assumed live; absent authoritative proof they are simulation. Use explicit mode on every insert, align the `generated_by` default with that mode, and enforce consistency between the two columns. Make the invoice-IRN identity include environment/mode (and adjust the e-way FK), or use a separate environment-scoped artifact table. Every reader/presentation path must filter exact environment and active status; production must attach only independently verified LIVE artifacts.

### 4. Critical — the provider request is built from a fixture shape, not the production invoice DTO

**Evidence:** production UI lines contain `qty`, `rate`, `taxable`, and tax components ([types.ts:51-64](../../src/lib/types.ts#L51-L64)), and `buildUiSnapshot` emits that shape ([uiSnapshot.ts:101-117](../../src/lib/server/uiSnapshot.ts#L101-L117)). The new implementation instead reads `quantity`, `unitPrice`, `name`, and `unit` ([gstOperations.ts:129-159](../../src/lib/server/gstOperations.ts#L129-L159), [gstOperations.ts:223-236](../../src/lib/server/gstOperations.ts#L223-L236)) behind `any`, so those values are `undefined` for a real UI snapshot. `JSON.stringify` then omits the undefined properties.

Money is also wrong: application values are integer paise ([types.ts:1-2](../../src/lib/types.ts#L1-L2)), while the new request passes them unchanged as `totalValue`, `taxableValue`, and `unitPrice`. The existing canonical payload builder converts every monetary field from paise to rupees ([einvoice.ts:120-163](../../src/lib/einvoice.ts#L120-L163)). The new unit/DB fixtures use the invented `quantity`/`unitPrice` shape and `taxRate: 0.18` ([gstOperations.test.ts:51-81](../../src/lib/server/gstOperations.test.ts#L51-L81), [gstOperations.integration.test.ts:16-47](../../src/lib/server/gstOperations.integration.test.ts#L16-L47)); the real UI tax rate is a percentage such as `18` ([uiSnapshot.ts:105-110](../../src/lib/server/uiSnapshot.ts#L105-L110)).

Addresses and state codes are also fabricated: the snapshot does not carry the seller's address/state code or the buyer's address, and the builder falls back to `"123 Business Street"`, `"Mumbai"`, and state `27` ([gstOperations.ts:184-216](../../src/lib/server/gstOperations.ts#L184-L216)). A buyer in another state can therefore be sent the wrong state code.

**Required remedy:** use a typed, production-domain-to-provider mapper. Read the authoritative seller/buyer address, place, state code, item name/unit, line quantity/rate, and exact percentage tax rate; convert paise to the provider's rupee convention at the boundary; and reject missing mandatory fields rather than synthesize addresses or state codes. Add a fixture produced from the real domain/UI snapshot and assert the exact outgoing provider request. Reuse or adapt the established canonical payload semantics instead of maintaining a second, divergent mapper.

### 5. Critical — the in-memory idempotency path can return a false success without an IRN

**Evidence:** every real workspace has `store.getRecord`. The early branch at [gstOperations.ts:422-440](../../src/lib/server/gstOperations.ts#L422-L440) treats any matching record as success, substitutes ack number `1` and the current time, and can return `ok: true` with no IRN. The later idempotency service records only `{ claimed: true, requestHash }`, not the provider result ([gstOperations.ts:710-719](../../src/lib/server/gstOperations.ts#L710-L719)). A second same-key request in the same cached workspace therefore replays that placeholder as success—even after the first provider attempt failed.

**Required remedy:** make the PostgreSQL claim/result the sole replay authority for this operation. Remove the placeholder workspace record path, or store and replay the complete durable result only after it is verified against the database. Add a same-process/same-workspace replay test with a real workspace, not only a hand-built mock.

### 6. Required — FAILED claims become permanent document locks, while UNKNOWN/PENDING blocking is global across modes/providers

**Evidence:** a FAILED claim blocks the same key ([gstOperations.ts:619-628](../../src/lib/server/gstOperations.ts#L619-L628)); a FAILED document claim is ignored by the document lookup ([gstOperations.ts:631-656](../../src/lib/server/gstOperations.ts#L631-L656)), but the subsequent insert still conflicts with the unique document claim and is reported as an in-flight/unknown conflict ([gstOperations.ts:662-701](../../src/lib/server/gstOperations.ts#L662-L701)). A new key therefore cannot retry after a confirmed provider rejection.

`checkBlockingUnknownOutcome` filters only business, operation type, status, and invoice id—not environment or provider ([gstOperations.ts:297-317](../../src/lib/server/gstOperations.ts#L297-L317)). Reconciliation likewise selects the latest claim for an invoice without environment/provider scope ([gstOperations.ts:949-994](../../src/lib/server/gstOperations.ts#L949-L994)). A simulation failure can block a LIVE request, and a LIVE unknown can block simulation.

A process crash after remote success but before finalize leaves a `PENDING` claim with no IRN. The declared `getIrnByDocDetails` seam is never used; reconciliation only calls status lookup when `claim.irn` already exists. Such a claim cannot be reconciled and remains blocked.

**Required remedy:** define an explicit claim state machine and attempt history. A confirmed pre-generation/provider rejection must be retryable under a controlled transition; ambiguous outcomes must remain blocked. Scope legal-document uniqueness independently of provider, while keeping environment separate. Implement verified reconciliation by exact document identity (supplier GSTIN, document type/number/date), using `getIrnByDocDetails`; keep GET read-only, and use a separately authorized mutation to finalize a provider-confirmed result. Never promote a result from another environment/provider.

### 7. Required — hash/replay semantics are incomplete and the source version is not part of the durable claim

**Evidence:** the canonical hash uses the wrong line fields and omits material provider inputs such as line description/unit, party identity/address, and seller identity/address ([gstOperations.ts:129-159](../../src/lib/server/gstOperations.ts#L129-L159)). Object-property order is also not canonicalized. The idempotency-key unique index is global per business, not per environment/provider ([023_irn_orchestration.sql:27-28](../../packages/database/migrations/023_irn_orchestration.sql#L27-L28)).

The route does enforce a supplied `expectedVersion` through `loadWorkspace` before execution ([route.ts:36-39](../../src/app/api/v1/einvoice/route.ts#L36-L39)), but `executeIrnGeneration` receives and ignores `context.expectedVersion`; no source version is stored with the claim. A stale replay is rejected before the durable claim/result is checked, so an idempotent replay is not consistently replayable.

**Required remedy:** hash the exact typed provider payload with deterministic key ordering. Record the source workspace version (and provider/environment) in the durable claim. On replay, validate the durable hash before returning the stored result; allow a stale-version replay when no new side effect will occur, but require the expected version for a new dispatch. Define explicitly whether one idempotency key is global per business or scoped to environment/provider, and enforce the chosen contract.

### 8. Required security — audit immutability is weakened and internal/provider artifacts are exposed

**Evidence:** migration 015 intentionally grants only `SELECT, INSERT` on `gst_operations` ([015_gst_compliance.sql:129-135](../../packages/database/migrations/015_gst_compliance.sql#L129-L135)), but migration 023 newly grants `UPDATE` to the tenant application role ([023_irn_orchestration.sql:69-72](../../packages/database/migrations/023_irn_orchestration.sql#L69-L72)); the reviewed implementation never updates that table. The claim table also receives `DELETE` although no reviewed path needs it.

A raw finalization exception is returned to the caller ([gstOperations.ts:823-850](../../src/lib/server/gstOperations.ts#L823-L850)), exposing internal database error text. Successful finalization stores `signedInvoice` and `signedQrCode` in the general operation log ([gstOperations.ts:799-814](../../src/lib/server/gstOperations.ts#L799-L814)), despite the module's “minimal audit” claim; these can be large sensitive artifacts and the table has no stated retention boundary.

**Required remedy:** retain least privilege and append-only operation logs. Store signed artifacts in a separately access-controlled artifact store/table with a retention policy and keep only references/hashes in the audit log. Log sanitized internal diagnostics server-side with a correlation id; return a generic client error.

### 9. Required — validation is weaker than the pre-repair flow, and the tests do not exercise the real success path

**Evidence:** the new GSTIN check is a format regex only ([gstOperations.ts:503-513](../../src/lib/server/gstOperations.ts#L503-L513)); the pre-repair implementation had a real GSTIN checksum algorithm ([irnSim.ts:23-44](../../src/lib/server/irnSim.ts#L23-L44)). There is no validation for required address/state, unit, positive quantity/rate, or the complete provider request. The error text claims a checksum failure that the regex does not perform.

The 20 unit tests pass, but none asserts a successful provider dispatch and finalized IRN. Several exercise only validation/helper paths; the idempotency test's first mocked call ends in a conflict-shaped empty query result rather than a successful claim/finalize. The seven integration tests use the invented DTO, do not cover pre-claim DB failure, FAILED retry, mode coexistence, provider switching, stale PENDING reconciliation, or real client DTO mapping.

**Required remedy:** restore checksum validation and validate the exact typed provider DTO at the boundary. Add tests for: exact outgoing request from a real production fixture; successful dispatch/finalize; pre-claim failure with zero provider calls; confirmed FAILED retry; SIMULATION/LIVE coexistence and no legacy promotion; same document under different keys/providers; changed-payload hash conflict; PENDING/UNKNOWN document-details reconciliation; and audit immutability/least privilege.

## Live-provider boundary

The null adapter resolver is safe in the sense that it does not accidentally call a live provider: [gstOperations.ts:240-246](../../src/lib/server/gstOperations.ts#L240-L246) always returns `null`. It also means there is **no NIC/GSP live wiring** in this commit. The Sales UI exposes only a development “Generate test IRN” control and hides generation entirely in production ([Sales.tsx:909-925](../../src/components/modules/Sales.tsx#L909-L925)). This must not be described as production IRN support.

Before live wiring is enabled, the provider resolver must construct a real authenticated adapter, the DTO and timeout semantics above must be correct, and the environment/failed/unknown state machine must pass the acceptance cases.

## Acceptance blockers

This repair is acceptable only after all of the following are evidenced:

1. The integration suite uses a disposable, uniquely named runtime role and never mutates `finos_app`.
2. Any claim lookup/insert failure is fail-closed and provider call count remains zero.
3. Legacy rows are explicitly classified; LIVE/SIMULATION artifacts can coexist; no unverified simulation artifact is attached or returned in production.
4. A typed mapper emits the exact production invoice/provider DTO, including correct money units, tax rate, addresses, places, and state codes.
5. The placeholder in-memory replay is removed, FAILED is retryable, and ambiguous claims require verified document reconciliation.
6. Replay hashing covers the exact payload, source version is durable, and document uniqueness cannot be bypassed by provider/mode/key changes.
7. Audit grants remain least-privilege, internal errors are not returned, and sensitive signed artifacts have controlled storage/retention.
8. Safe unit tests and an isolated real-PostgreSQL suite pass; the latter must demonstrate the cases listed above rather than only a successful happy path.

**Final assessment:** the commit repairs several mechanisms from the rejected review, but it does not yet establish a safe production IRN workflow. The role mutation, fail-open pre-claim path, legacy-mode promotion, incorrect provider DTO, false in-memory replay, and broken claim recovery are merge/acceptance blockers.
