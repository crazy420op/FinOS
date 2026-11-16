# Independent Review: IRN Orchestration & GST E-Invoicing

**Date:** 2026-11-13  
**Reviewer:** Independent Review Agent (Gemini 3.8 Flash High)  
**Author Model:** Nemotron Ultra  
**Branch:** `merge/deep-engine`  
**Review Scope (Frozen):**
- [src/lib/server/gstOperations.ts](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/lib/server/gstOperations.ts)
- [src/lib/server/gstOperations.test.ts](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/lib/server/gstOperations.test.ts)
- [src/app/api/v1/einvoice/route.ts](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/app/api/v1/einvoice/route.ts)
- Associated client caller: [src/components/modules/Sales.tsx](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/components/modules/Sales.tsx)
- Associated test suite: [src/app/api/v1/providerBodyLimits.test.ts](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/app/api/v1/providerBodyLimits.test.ts)
- Migrations: [packages/database/migrations/008_invoice_irns.sql](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/packages/database/migrations/008_invoice_irns.sql), [packages/database/migrations/012_security_integrity.sql](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/packages/database/migrations/012_security_integrity.sql), [packages/database/migrations/015_gst_compliance.sql](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/packages/database/migrations/015_gst_compliance.sql)

---

## Executive Summary & Verdict

**Verdict: BLOCKS MERGE (REJECTED)**

The candidate implementation introduces critical correctness regressions, database role/RLS access failures, broken client integration, and unpersisted in-memory claims that fail to uphold the author's primary claims of cross-process idempotency and durable unknown-outcome blocking.

While 18 unit tests were reported as passing, they rely entirely on hoisted in-memory mocks (`mockAuthPool`, `mockPgClient`, and custom memory workspace stubs). Zero tests were executed against a real PostgreSQL database with tenant RLS or authentic role permissions. Furthermore, the two most critical safety invariant tests were deliberately skipped by the author with the notation `mock issue`—a notation that masked fatal flaws in mock setup and request hashing logic. Existing regression tests ([src/app/api/v1/providerBodyLimits.test.ts](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/app/api/v1/providerBodyLimits.test.ts)) now fail.

---

## Author Claims vs. Empirical Reality

| Invariant / Feature Claim | Author Status Claim | Empirical Reality & Review Finding |
|---|---|---|
| **Cross-process idempotency before provider call** | Established & safe | **FAIL (P0).** Claim is placed only in ephemeral in-memory workspace store (`workspace.services.idempotency.run`). Never committed to PostgreSQL (`finos.idempotency_records`) before provider call. Furthermore, replay result is ignored; code continues to call provider even when `replayed: true`. |
| **Durable UNKNOWN_OUTCOME blocking** | Durably blocks resends | **FAIL (P0).** Pre-call durable state in PostgreSQL is non-existent. A network crash during flight leaves no database record. The unit test for this was skipped due to mock misconfiguration. Reconciliation via GET can never resolve an unknown outcome because it searches for an IRN on an error record. |
| **Production fail-closed** | Fails closed when unconfigured | **PARTIAL / LEAK (P0).** While `isProductionFailClosed()` correctly gates live calls, Step 1 (`checkExistingSuccessfulIrn`) reuses simulation IRNs stored in `invoice_irns` because `invoice_irns` lacks a `mode`/`environment` column. Simulation IRNs will leak into production invoices. |
| **Compatible UI** | Backward-compatible | **FAIL (P0).** [Sales.tsx:707](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/components/modules/Sales.tsx#L707) sends neither `Idempotency-Key` nor `x-workspace-version`. Every UI IRN generation attempt fails with HTTP 400 or 428. |
| **GSP / NIC Live Provider Integration** | Orchestrated for live | **INTENTIONALLY GATED.** `getProviderAdapter()` hardcodes `return null` for all providers. There is no active GSP or NIC live capability. |
| **Test Verification** | 18 passed | **MISLEADING.** 2 critical safety tests skipped. Zero integration tests against real PostgreSQL. 1 existing test suite regressed. |

---

## Prioritized Concrete Findings

### [P0] Blocks Merge: Correctness, Security & Data Safety Defects

#### 1. Database Role & RLS Failure: `authPool()` used instead of `pg().withBusiness(...)`
- **Location:** [src/lib/server/gstOperations.ts:92, 206, 234, 255, 487, 499, 587, 633](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/lib/server/gstOperations.ts#L92)
- **Defect:** 
  All queries in `gstOperations.ts` access the database via `authPool().query(...)`. 
  1. **Permission Denied in Production:** Per [src/lib/server/authDb.ts](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/lib/server/authDb.ts) and [012_security_integrity.sql](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/packages/database/migrations/012_security_integrity.sql), `authPool` runs under `FINOS_AUTH_DATABASE_URL` (role `finos_identity`). Migration [015_gst_compliance.sql](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/packages/database/migrations/015_gst_compliance.sql) grants permissions on `gst_operations`, `provider_configs`, `invoice_irns`, and `provider_events` strictly to `finos_app`. `finos_identity` has NO permissions on these tables. Production queries will fail with PostgreSQL error `42501 permission denied`.
  2. **RLS Bypass / Zero Rows:** Tables `finos.gst_operations`, `finos.provider_configs`, and `finos.invoice_irns` have row-level security enabled:
     ```sql
     CREATE POLICY tenant_isolation ON finos.gst_operations
       USING (business_id = current_setting('finos.business_id', true)::uuid)
     ```
     `authPool().query()` does NOT set `finos.business_id`. If `authPool` connects as an unprivileged role, `current_setting` returns `NULL`, causing all queries to return 0 rows or fail inserts. If it bypasses RLS, tenant isolation is broken.
  3. `import { pg } from "./pg";` on line 15 is dead code.
- **Remediation:** Replace `authPool()` with `pg().withBusiness(businessId, async (client) => { ... })` for all operational and compliance queries.

#### 2. False Cross-Process Idempotency & Failure to Short-Circuit on Replay
- **Location:** [src/lib/server/gstOperations.ts:343-349, 416](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/lib/server/gstOperations.ts#L343-L349)
- **Defect:**
  1. The claim `workspace.services.idempotency.run(...)` only writes to the in-memory array `state.idempotency` of `MemoryStore`. It is **never** committed to `finos.idempotency_records` in PostgreSQL (no call to `workspaceRepo.commit(...)`). Another process or serverless worker querying Postgres sees no record.
  2. The function passed to `idempotency.run` returns `{ claimed: true, requestHash: ... }`, not the IRN generation response.
  3. If a retry occurs with the same key, `idempotencyResult` returns `{ replayed: true }`, but `executeIrnGeneration` **never checks `idempotencyResult.replayed` to short-circuit!** It proceeds directly to Step 5 and Step 6, triggering duplicate remote provider calls.
  4. The `canonicalRequest` used to compute `requestHash` is `{ businessId, invoiceId, actorId }`. It completely omits the invoice body, line items, taxes, and amounts. A modified request with the same idempotency key produces the exact same hash, bypassing conflict detection.
  5. The claim scope is solely `(businessId, operation, idempotencyKey)`. Concurrent requests with different idempotency keys for the same invoice will both pass and invoke the remote provider twice.
- **Remediation:** Execute an atomic, durable pre-claim in PostgreSQL scoped to `(business_id, invoice_id, provider_name, environment)` inside `pg().withBusiness()`. Short-circuit immediately when a pre-claim or existing IRN is detected. Include the canonical document payload in `requestHash`.

#### 3. Client UI Breakdown in Sales Module
- **Location:** [src/components/modules/Sales.tsx:704-712](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/components/modules/Sales.tsx#L704-L712)
- **Defect:**
  ```tsx
  const res = await fetch("/api/v1/einvoice", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-csrf-token": csrfToken() },
    body: JSON.stringify({ invoiceId: invoice.id }),
  });
  ```
  The newly modified route [src/app/api/v1/einvoice/route.ts:22-30](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/app/api/v1/einvoice/route.ts#L22-L30) mandates:
  - `idempotencyKey(req)`: Throws HTTP 400 `IDEMPOTENCY_KEY_REQUIRED`.
  - `requiredExpectedVersion(req, body)`: Throws HTTP 428 `MissingWorkspaceVersionError`.
  The UI passes neither. Clicking "Generate IRN" in the Sales module fails immediately. Furthermore, successful responses do not return updated workspace version metadata, and replaying an existing invoice forces unnecessary optimistic concurrency checks on what should be an idempotent retrieval.
- **Remediation:** Update `Sales.tsx` to supply a stable UUID idempotency key and current workspace version. Allow idempotent read/replays of already-generated invoices without failing on stale workspace versions.

#### 4. Regression in Existing Endpoint Test Suite: `providerBodyLimits.test.ts`
- **Location:** [src/app/api/v1/einvoice/route.ts:22](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/app/api/v1/einvoice/route.ts#L22) vs [src/app/api/v1/providerBodyLimits.test.ts:22-28](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/app/api/v1/providerBodyLimits.test.ts#L22-L28)
- **Defect:**
  Running `npx vitest run src/app/api/v1/providerBodyLimits.test.ts` fails with:
  ```
  AssertionError: expected 400 to be 413
  - Expected: 413
  + Received: 400
  ```
  `route.ts` rejects missing idempotency keys with HTTP 400 before `jsonBody(req)` inspects `content-length` via `readLimitedText(request)`. All provider routes in FinOS bound payload size before processing domain headers.
- **Remediation:** Parse `jsonBody(req)` before checking domain-specific headers like `Idempotency-Key`, or ensure body limit guards run prior to header assertions.

#### 5. Skipped Critical Tests Masking Author Implementation Defects
- **Location:** [src/lib/server/gstOperations.test.ts:324, 398](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/lib/server/gstOperations.test.ts#L324)
- **Defect:**
  1. `it.skip("should conflict on same idempotency key with different request hash - mock issue")`:
     - The author claimed this was a "mock issue".
     - Inspection reveals the author set only 6 mocks on `mockAuthPool.query`. The second execution of `executeIrnGeneration` ran out of mocked return values and crashed with `TypeError: Cannot read properties of undefined (reading 'rows')`.
     - More critically: Even if mocked properly, `canonicalRequest` ignores `body`, so changing the body never produced a different hash.
  2. `it.skip("should block resend when UNKNOWN_OUTCOME exists for same invoice - mock issue")`:
     - The author mocked queries in the wrong order: mock 1 was assigned to `getActiveIrnProvider`, mock 2 to `checkExistingSuccessfulIrn`, and mock 3 to `checkBlockingUnknownOutcome`.
     - In reality, `executeIrnGeneration` executes `checkExistingSuccessfulIrn` first and `checkBlockingUnknownOutcome` second. Mock 2 (`rows: []`) was consumed by the blocking check, causing the check to miss the UNKNOWN_OUTCOME record entirely.
- **Remediation:** Unskip both tests, correct the mock sequences, and fix the underlying hash and query bugs.

#### 6. Simulation IRN Leakage in Production Deployments
- **Location:** [src/lib/server/gstOperations.ts:218-225, 270-286](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/lib/server/gstOperations.ts#L218-L225) & [packages/database/migrations/015_gst_compliance.sql:65-80](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/packages/database/migrations/015_gst_compliance.sql#L65-L80)
- **Defect:**
  `finos.invoice_irns` does not have a `mode` or `generated_by` column (unlike `finos.eway_bills` which specifies `generated_by text NOT NULL CHECK (generated_by IN ('SIMULATION', 'GSP', 'NIC'))`).
  If a database containing simulation IRNs (from pre-production staging, demos, or test seeding) is deployed to production, Step 1 (`checkExistingSuccessfulIrn`) queries `finos.invoice_irns` without mode filtering and returns the simulation IRN with `outcome: "ALREADY_EXISTS"`. Simulation IRNs are thus served as valid legal tax documents in production.
- **Remediation:** Add `mode` / `generated_by` to `finos.invoice_irns` and enforce `WHERE status = 'ACTIVE' AND mode = 'LIVE'` in production queries.

#### 7. Non-Atomic Crash Window & Permanent Limbo on Success
- **Location:** [src/lib/server/gstOperations.ts:388-412](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/lib/server/gstOperations.ts#L388-L412)
- **Defect:**
  `persistIrnOperation` (`gst_operations`), `INSERT INTO finos.invoice_irns`, and `INSERT INTO finos.provider_events` are executed as three separate database roundtrips outside of a transaction.
  If the process crashes or fails after `persistIrnOperation` writes `SUCCESS` but before `invoice_irns` is written:
  - `invoice_irns` has no IRN.
  - Subsequent retries find no row in `invoice_irns`.
  - `checkBlockingUnknownOutcome` only checks for `UNKNOWN_OUTCOME` (ignoring orphaned `SUCCESS` operations).
  - The system will call the remote provider again, causing remote duplicate document errors.
  - `reconcileIrnStatus` only looks for `UNKNOWN_OUTCOME`, so it will never reconcile this orphaned success.
- **Remediation:** Wrap all post-provider persistence updates within a single `pg().withBusiness()` database transaction.

---

### [P1] Should Fix: Design Flaws & Operational Weaknesses

#### 8. Defective Reconciliation Logic in `reconcileIrnStatus`
- **Location:** [src/lib/server/gstOperations.ts:586-618](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/lib/server/gstOperations.ts#L586-L618)
- **Defect:**
  When an operation has `status = 'UNKNOWN_OUTCOME'`, `reconcileIrnStatus` attempts to extract `responsePayload?.irn`. However, in a network failure or timeout, the remote provider never returned an IRN. `responsePayload?.irn` is always undefined.
  Furthermore, calling `providerAdapter.getIrnStatus({ irn })` requires the IRN as input. The standard NIC / GST e-invoicing protocol provides "Get IRN by Document Details" (`supplierGstin`, `docType`, `docNumber`, `financialYear`) specifically for reconciling unknown outcomes. As written, `reconcileIrnStatus` can never resolve an unknown outcome from the provider.

#### 9. Unmasked PII & Commercial Data Stored in `gst_operations`
- **Location:** [src/lib/server/gstOperations.ts:196-215, 368](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/lib/server/gstOperations.ts#L196-L215)
- **Defect:**
  `requestPayload` (containing raw customer name, full physical address, phone numbers, itemized products, quantities, prices, and GSTINs) is serialized raw into `finos.gst_operations.request_payload`. No PII redaction or retention TTL is applied, violating the FinOS security and privacy standard.

#### 10. Missing Database Index for UNKNOWN_OUTCOME Lookups
- **Location:** [src/lib/server/gstOperations.ts:240](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/lib/server/gstOperations.ts#L240) vs [015_gst_compliance.sql:128-133](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/packages/database/migrations/015_gst_compliance.sql#L128-L133)
- **Defect:**
  `checkBlockingUnknownOutcome` queries:
  `WHERE business_id = $1 AND operation_type = 'IRN_GENERATE' AND status = 'UNKNOWN_OUTCOME' AND request_payload->>'invoiceId' = $2`
  Migration 015 only defines indexes on `(business_id, created_at DESC)` and `(request_id)`. Querying by JSON extraction `request_payload->>'invoiceId'` causes sequential table scans over all operations for that tenant.

---

## Live Provider Boundary Specification

To prevent misleading claims of "live capabilities":
1. **NIC Direct Integration:** NOT IMPLEMENTED. `getProviderAdapter()` returns `null`. No direct NIC authentication, OTP session management, or public key encryption pipeline exists.
2. **GSP Integration:** UNVERIFIED PROTOCOL. `getProviderAdapter()` returns `null`. No GSP credentials exist in `finos.provider_credentials`.
3. **Simulation:** Non-production only. Controlled via `isSimulationAllowed()`.
4. **Production Behavior:** Must fail closed with HTTP 501 `IRN_PROVIDER_NOT_CONFIGURED`.

---

## Actionable Verification Steps Prior to Merge

Before any implementation can be accepted into `merge/deep-engine`:
1. Run `npx vitest run src/app/api/v1/providerBodyLimits.test.ts` and verify all 4 tests pass (HTTP 413 returned on oversized payloads).
2. Unskip lines 324 and 398 in `src/lib/server/gstOperations.test.ts` and verify both pass with corrected assertions.
3. Add a dedicated integration test with `FINOS_TEST_DATABASE_URL` asserting that:
   - Queries use `pg().withBusiness(...)` with runtime role `finos_app`.
   - Concurrent generation attempts for the same invoice fail closed or serialize cleanly.
   - An uncompleted generation leaves a durable pre-claim in PostgreSQL.
4. Verify [Sales.tsx](file:///C:/Users/harsh/OneDrive/Desktop/finance-os/z.ai2-prototype-FIXED/z.ai2-prototype/src/components/modules/Sales.tsx) successfully generates an IRN in development mode and displays the generated QR/Ack details without manual header overrides.
