# finOS project audit plan

Audit the application at `ef1e894` and check the parent workspace documents for scope and product commitments. Review tracked source and use fixture-backed verification. Record findings and remediation work here.

## Audit tasks

### T1. Modern Web Guidance and UI

- **depends_on** `[]`
- **Location** `src/app`, `src/components`, `src/hooks`, `src/lib/client`, `src/lib/ai`, `src/lib/copilot`, client store and command bindings, `src/lib/money.ts`, `src/proxy.ts`, `next.config.ts`, `e2e`
- **Work** Run guidance searches and the whole-project legacy scan. Verify candidates against source, browser targets, keyboard behavior, hydration, and the accounting date contract.
- **Validation** Record source links, impact, and ruled-out scan matches.
- **Status** Complete. The frontend Council review identified the credit-note crash, reproduced on the built workspace, and the invalid Settings controls, confirmed in the rendered DOM.

### T2. Accounting, database and API

- **depends_on** `[]`
- **Location** `packages/domain`, `packages/database`, `packages/contracts`, `src/app/api`, `src/lib/server`
- **Work** Review business-date semantics and API defaults, ledger invariants, role grants, isolation, transaction boundaries, and consent and fallback in the live signals and narration routes.
- **Validation** Trace behavior to callers and state which integration suites ran against disposable PostgreSQL.
- **Status** Complete. The independent accounting and server retry returned a score of 7.4/10 and findings on bill posting, write preconditions, and reconciliation. The earlier server and database verification passed with Docker available.

### T3. Worker, integrations and release

- **depends_on** `[]`
- **Location** `apps/worker`, `packages/integrations`, `scripts`, `deploy`, `.github/workflows`, `Dockerfile`, `README.md`, parent planning documents
- **Work** Check delivery leases, effect fencing, tenant-scoped worker deployment, migrations, the backup and restore scripts, and CI gates. Read the pilot runbook and repository docs as the current implementation record. Read the parent PRD and roadmap as product planning context.
- **Validation** Record confirmed failure modes and use synthetic inputs for script checks.
- **Status** Complete. Verified the backup error path and stale verification helpers. The runbook documents one worker configuration per enrolled business. A completed worker review after the original provider failure identified the database TLS and recovery gaps.

### T4. Build and test baseline

- **depends_on** `[]`
- **Location** `package.json`, `scripts/verify.mjs`, `playwright.config.ts`, workspace package manifests
- **Work** Own shared build and test execution to avoid write contention in `.next` and package build directories. Run static checks, unit tests, build, fixture-backed browser checks, production dependency audit, and disposable database and release checks. T1 through T3 can inspect source while these run.
- **Validation** Record command outcomes and Docker or browser setup failures separately.
- **Status** Complete. The isolated PostgreSQL verification, standalone build, fixture-backed browser suite and both production release modes passed.

### T5. Reconcile findings and remediation

- **depends_on** `[T1, T2, T3, T4]`
- **Location** This plan
- **Work** Reconcile T1 through T3 Council results with the source and T4 test output. Prioritize remediation and assign each fix a source path and acceptance check.
- **Validation** Each finding has a traceable source or test result. Council scores are attributed to the reviewers who supplied them.
- **Status** Complete for the available reviews and verification runs. The application-security retry ended without a report or score. Independent coverage includes frontend, accounting and server, worker and release, and deployment.

## Remediation tasks

Implementation branch `fix/audit-remediation` starts from `57e39d1`. Its file tree matches the audited commit `ef1e894`.

| Work in progress | Tasks |
| --- | --- |
| UI and accessibility | R3, R4, R5, R6, R7, R9 |
| Business dates | R1 |
| Accounting | R18, R20 |
| API writes and authentication | R13, R19 |
| Backups and recovery | R2, R12 |
| Database transport and worker | R11, R14, R17 |
| Verification, browser policy and build inputs | R8, R15, R16 |

The initial API and accounting delegates stopped on provider network errors without leaving edits. Their work restarted in smaller assignments. R10 is committed and verified.

### R1. Use the Kolkata business date for postings and workspace defaults

- **depends_on** `[T5]`
- **Location** `src/lib/money.ts:46`, `src/components/modules/Purchases.tsx:654`, `src/lib/server/uiSnapshot.ts:11`, `src/app/api/v1/gst/route.ts:9`, `src/app/api/v1/reports/[report]/route.ts:7`, `src/lib/server/ai/signals.ts:31`
- **Finding** Client date defaults and purchase-return requests use UTC. The workspace snapshot uses UTC to choose effective tax rules and derive its period and fiscal year. The GST and report APIs also use UTC for omitted bounds. At `2026-03-31T19:00:00Z` those calculations see March 31, while the business calendar has already reached April 1.
- **Validation** Cover dates immediately before and after Kolkata midnight, including month and fiscal-year boundaries. Assert the purchase-return command receives the correct business date and the snapshot chooses the correct fiscal year and effective rule. Preserve UTC for event timestamps.
- **Status** Implemented in `0054b50`. Package build, app typecheck, and all 40 focused money, snapshot, AI signal and report tests passed. Purchase returns use the same helper. Commit `07903d4` extends the Kolkata defaults to both GST export routes and verifies explicit periods and month rollover.

### R2. Keep database credentials out of process arguments and logs

- **depends_on** `[T5]`
- **Location** `scripts/backup-common.mjs:39`, `scripts/backup-common.mjs:351`, `scripts/backup-common.mjs:453`, `scripts/backup.mjs:126`, `scripts/restore-verify.mjs:307`
- **Finding** The malformed-URL error includes the raw connection string. Both Docker fallback paths also put a database password in process arguments. Backup and restore forward subprocess stderr and can print whole error objects, creating more places where a driver error could disclose credentials.
- **Validation** Keep credentials out of subprocess arguments and prefer a protected credential channel. With synthetic credentials, verify the native and Docker paths and ensure configuration errors, subprocess failures and top-level logs report the error without the credential.
- **Status** Committed in `3443da5`. Synthetic credential checks passed for native and Docker runners, and Docker dump and restore passed against disposable PostgreSQL. The native binaries were unavailable on this host. The standard tooling command includes all nine backup tests as of `f8840cd`.

### R3. Make inventory and party detail drawers keyboard accessible

- **depends_on** `[R1, R6]`
- **Location** `src/components/modules/Inventory.tsx:133`, `src/components/modules/Inventory.tsx:285`, `src/components/modules/Parties.tsx:168`, `src/components/modules/Parties.tsx:226`, `src/components/modules/Sales.tsx:276`, `src/components/modules/Purchases.tsx:213`
- **Finding** Invoice, bill, item and party detail rows rely on pointer clicks. The inventory and party drawers also omit modal focus management, Escape dismissal, focus return and descriptive close-control names.
- **Validation** Add a native focusable control for each row action and use named modals with named close controls. Verify keyboard activation, opening focus, Tab containment, Escape, and focus restoration.
- **Status** Complete in `ccb0295`. The focused browser check passed for row activation and drawer focus behavior.

### R4. Preserve IME composition and credential autofill

- **depends_on** `[T5]`
- **Location** `src/components/ai/AssistantContent.tsx:38`, `src/components/login-form.tsx:24`
- **Finding** The assistant handles Enter during IME composition as confirmation. The sign-in fields omit explicit username and current-password autocomplete tokens and field names.
- **Validation** Assert that composing Enter and the Safari composition key event keep the draft open. Verify ordinary Enter still confirms the draft, and inspect the sign-in field semantics in a browser.
- **Status** Complete in `ccb0295`. The focused browser check passed for composition and sign-in field semantics.

### R5. Standardize custom scrollbars with fallback

- **depends_on** `[T5]`
- **Location** `src/app/globals.css:198`
- **Finding** The shared scrollbar class styles only WebKit pseudo-elements. Browsers that omit those selectors use the unstyled scrollbar.
- **Validation** Verify light and dark appearance with the standard properties, retain a support-gated fallback where required, and check that all affected panes can still scroll by keyboard.
- **Status** Complete in `ccb0295`. The focused browser check passed for standard styles, the fallback, and keyboard scrolling.

### R6. Restore the credit-note dialog

- **depends_on** `[T5]`
- **Location** `src/components/modules/Sales.tsx:1028`
- **Finding** The Zustand selector returns a fresh filtered array on every snapshot read. Playwright against the standalone production build reproduced React error 185 and the workspace error screen after opening a fixture invoice and clicking Issue credit note.
- **Validation** Use a stable store selector and derive the filtered data afterward. Add a regression that opens the dialog with and without prior notes and asserts that the workspace stays mounted.
- **Status** Complete in `ccb0295`. The browser check passed with and without previous credit notes.

### R7. Repair Settings selection controls

- **depends_on** `[T5]`
- **Location** `src/components/modules/Settings.tsx:973`, `src/components/modules/Settings.tsx:991`
- **Finding** Both number format and theme render a second button inside their select trigger. Edge confirmed both triggers have one nested button and empty visible text.
- **Validation** Use the existing select value component and verify the visible value, accessible name, and keyboard selection.
- **Status** Complete in `ccb0295`. The browser check passed for both settings controls.

### R8. Repair stale verification helpers

- **depends_on** `[T5]`
- **Location** `scripts/verify-loop.mjs:208`, `scripts/verify-loop.mjs:228`
- **Finding** Calling the two verification helpers on the tracked tree reproduced an ENOENT for a removed token module and a false mutation-catalog result from raw text matching.
- **Validation** Verify current AI behavior through executable assertions and test the actual default spec.
- **Status** Implemented in `644154c` and `87f59f6`. The tooling suite and all four executable checks in the actual default specification passed.

### R9. Wire creation shortcuts and label inventory totals

- **depends_on** `[R3]`
- **Location** `src/app/page.tsx:202`, `src/components/CommandPalette.tsx:203`, `src/hooks/useTriggerDialog.ts:39`, `src/components/modules/Inventory.tsx:313`
- **Finding** The palette advertises creation actions whose trigger counters have no mounted subscriber. Inventory details label all-time purchase and sales totals as October.
- **Validation** Exercise each advertised action through the palette and keyboard. Verify a fixture spanning two months shows the intended period and matching label.
- **Status** Partially addressed in `ccb0295`. Existing invoice, bill and receipt actions and two-month inventory totals passed browser checks. The palette now omits party, item and journal commands whose forms are missing. Their creation flows remain open if they are to be offered through shortcuts.

### R10. Update the affected development dependency

- **depends_on** `[T5]`
- **Location** `package-lock.json:5548`, `package.json`
- **Finding** A full npm audit flagged the development-only `eslint → cross-spawn@7.0.6` dependency. The production-only audit returned zero findings.
- **Validation** Resolve a patched version, run both audits, and rerun lint and tooling tests on Windows. See the [cross-spawn advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m).
- **Status** Complete in `ab89d5d`. Verified the installed and locked `cross-spawn@7.1.2`, checked lockfile integrity against the npm registry, and observed zero audit findings. Lint and all 23 tooling tests passed on Windows.

### R11. Enforce the documented production database transport policy

- **depends_on** `[T5]`
- **Location** `scripts/production-config.mjs:9`, `apps/worker/src/production.ts:12`, `deploy/.env.example:7`, `docs/PILOT-DEPLOYMENT.md:36`
- **Finding** The pilot docs require certificate-verified TLS across untrusted networks. The production web and worker startup paths validate the database roles but leave transport policy to connection configuration.
- **Validation** Require verified TLS for remote production databases. Define an explicit exception for the disposable release network, apply the policy consistently to production operator paths, and test startup with both trusted local and verified remote configurations.
- **Status** Web, worker, and requeue transport guards committed in `c201b32` and `a096c72`. All four production-config tests passed. Migration and backup operator paths still need review.

### R12. Align recovery claims and verify restored accounting data

- **depends_on** `[T5, R2]`
- **Location** `docs/runbooks/README.md:42`, `docs/OPERATIONS.md:19`, `deploy/finos-backup.timer:5`, `scripts/restore-verify.mjs:273`
- **Finding** One runbook claims a 15-minute recovery point. The shipped timer takes daily dumps and the documented drill verifies row counts without comparing contents.
- **Validation** Align the runbook with the scheduled backups and measured restore evidence. Check ledger invariants, representative journal and invoice content, migration checksums, off-site restore, and backup staleness.
- **Status** The daily recovery objective and restore checks are committed in `3443da5`. The Docker-backed drill verified ledger invariants, migration checksums, sampled content, and stale-archive and checksum rejection. A live off-site restore and scheduled backup remain unverified.

### R13. Bound API-key authentication work

- **depends_on** `[T5]`
- **Location** `src/lib/server/auth.ts:337`, `packages/database/migrations/004_auth_api_keys.sql:8`
- **Finding** Each key-authenticated request fetches every active key and searches in JavaScript, rehashing the submitted key as it iterates. The database already has a unique index on the stored digest.
- **Validation** Hash once and look up the active key by digest. Cover tenant binding, required scopes and revoked keys with the existing isolated route and database fixtures.
- **Status** Complete in `2026de0`. The authentication query uses the indexed digest, and all 17 focused auth tests passed on Windows.

### R14. Exercise the compiled worker in release verification

- **depends_on** `[T5]`
- **Location** `scripts/stress-background-jobs.mjs`, `scripts/release.test.ts`, `.github/workflows/ci.yml`
- **Finding** Worker integration tests run in the regular suites. The separate compiled-worker stress check for repeated delivery and operator requeue is outside the current CI and release gate.
- **Validation** Run the stress check against disposable PostgreSQL in CI or the release gate. Check artifact uniqueness, completed claims, dead-letter handling and audited requeue.
- **Status** Compiled-worker stress check added in `c201b32`. The standalone release gate passed with four compiled consumers and ten jobs, including artifact checks, dead-letter handling, and audited requeue.

### R15. Extend the browser content policy

- **depends_on** `[T5]`
- **Location** `next.config.ts:9`, `deploy/Caddyfile`
- **Finding** The current policy controls framing, plug-ins and the base URL. It supplies no browser restriction on script sources.
- **Validation** Use a Next.js-compatible script policy, start in report-only mode, and confirm the production app can sign in, hydrate and navigate before enforcement.
- **Status** Report-only policy implemented in `644154c`. Header and Caddy checks passed. The standalone release browser signed in, hydrated the workspace, navigated to Sales, and posted an invoice.

### R16. Restrict CI token permissions and pin build inputs

- **depends_on** `[T5]`
- **Location** `.github/workflows/ci.yml:12`, `Dockerfile:1`, `deploy/compose.yml:17`
- **Finding** CI uses mutable action tags and inherits token permissions from repository settings. The Docker build and proxy also use mutable image tags.
- **Validation** Set explicit read-only workflow permissions where sufficient and disable checkout credential persistence. Pin actions and release images to reviewed revisions and establish an update path. Run the existing CI checks and verify an image scan covers OS packages.
- **Status** CI permissions, immutable inputs, Dependabot, and release-image scanning configured in `644154c`. Tooling and local configuration validation passed. The local Trivy scan could not initialize. The primary database registry disconnected and the alternate registry timed out. GitHub CI remains pending.

### R17. Give the worker a job-scoped database role

- **depends_on** `[R11]`
- **Location** `deploy/.env.example:15`, `apps/worker/src/production.ts:19`, `packages/database/src/outboxDelivery.ts:160`
- **Finding** The deployment example gives the worker the web app's database role. The compiled consumer needs to read eligible outbox messages and update delivery records, while it executes jobs through the scoped HTTP endpoint.
- **Validation** Give the worker role only the read and write grants it needs, retain tenant policies, and separately verify the startup role check. Run the compiled-worker release checks against disposable PostgreSQL and confirm the worker role cannot write accounting tables.
- **Status** Worker database role and startup checks committed in `c201b32`. All four focused tests passed against disposable PostgreSQL.

### R18. Keep non-stock bill amounts out of inventory

- **depends_on** `[T5]`
- **Location** `src/app/api/v1/bills/route.ts:7`, `packages/domain/src/purchasing/purchasingService.ts:154`
- **Finding** Bills accept lines without an item. The service skips stock receipt for those lines but debits the entire taxable total to inventory. A mixed bill can therefore overstate the inventory control balance relative to stock records.
- **Validation** Post a mixed bill and a non-stock-only bill. Assert that stock value matches the inventory debit, non-stock amounts use the intended account, and GST and payables still balance. Cover the corresponding return path and assess existing posted data before designing a correction.
- **Status** New mixed and non-stock postings and returns corrected in `c249f48`. Domain regression tests passed. Historical posted-data assessment and any corrective entries remain open.

### R19. Apply write preconditions and safe retries consistently

- **depends_on** `[T5]`
- **Location** `src/lib/server/commands.ts:75`, `src/lib/server/workspace.ts:184`, journals, allocations, and other financial write routes under `src/app/api/v1`
- **Finding** Twenty-one files use the optional version helper, and six use the mandatory helper. A caller that omits a version bypasses the caller-version check. Database persistence still checks the version of the snapshot it writes. Some routes, including manual journals and allocations, do not use the shared idempotency contract. Request hashing also depends on JSON key order.
- **Validation** Inventory the route contracts and callers before requiring version headers. Test missing and stale versions, retry after a successful write with a lost response, equivalent reordered payloads, and conflicts when the same key carries a different request.
- **Status** Committed in `a005cf2`. The write routes require workspace versions and support canonical idempotent retries. All 828 server tests passed. The production build and all seven standalone release checks passed after this commit.

### R20. Reconcile GST on payment settlement fees

- **depends_on** `[T5]`
- **Location** `packages/domain/src/payments/paymentsService.ts:560`, `packages/domain/src/tax/gstService.ts:55`
- **Finding** Settlement fee tax debits input GST. The purchase workpaper reads bill and purchase-return tax facts, so that posting can appear as an unexplained variance.
- **Validation** Cover a settlement with fee tax and reconcile the workpaper to the ledger while preserving the distinction between recorded input tax and eligibility.
- **Status** Settlement fee tax is recorded and reconciled in `c249f48`. It remains unresolved for eligibility. Domain tests and all five tax-fact integration tests passed against disposable PostgreSQL.

## Accounting and server follow-up

The reviewer also identified missing chronology checks on purchase returns and payment reversals, a missing blank-reason check on receipt reversal, and API date fields that accept strings before domain validation. Confirm the intended policy for non-journal bank reconciliation in closed periods before adding a lock. Verify scale handling at public domain inputs for credit-note proration and inventory adjustments. The IRN route supplies the tenant ID to an actor parameter, but the current generation function does not consume that field. Define and test audit attribution end to end before treating this as a confirmed incorrect audit entry. API-key lookup is already tracked in R13.

## Deployment-security follow-up

The independent deployment reviewer scored its scope 7.5/10. The review reinforced the existing CSP task and added the process-argument exposure, CI permissions and worker role tasks above. Its other suggestions include scoping Caddy resources and health checks, checking proxy-sourced audit metadata, and using protected output for operator-created API keys. HSTS subdomain coverage depends on how the pilot hostname is administered. Same-origin responses omit `Access-Control-Allow-Origin`, so the residual CORS headers are cleanup. Review Python dependency hashes if the decision scripts enter the deployed runtime.

Prioritize R6 and R1 for accounting correctness and R2 and R11 for security. R3 follows R1 and R6 to avoid overlapping module edits, and R9 follows R3 because both touch Inventory. Run affected suites and both production release modes before sign-off.

## Verification results

| Check | Result |
| --- | --- |
| `npm run verify -- --require-db` | Exit 0. Package builds, TypeScript, lint, 23 tooling tests, 759 server tests, and 307 package tests passed. The package total includes 78 database tests. |
| `npm run build` | Exit 0. Standalone production build passed. |
| `npm run test:ui` | Exit 0. All 61 fixture-backed Edge tests passed. |
| `npm run test:release` | Exit 0. Six release tests passed against standalone production with disposable PostgreSQL, including invoice posting, tenant isolation and session revocation. |
| `FINOS_RELEASE_IMAGE=finos-audit:ef1e894 npm run test:release` | Exit 0. The image built from tracked source on Node 22 and passed the same six checks. |
| `python -m unittest discover -s scripts/decision` | Exit 0. 51 passed and one skipped. |
| `npm audit --omit=dev --audit-level=high` | Exit 0. Zero production dependency findings. The full audit reported one development advisory, tracked in R10. |
| Gitleaks v8.30.0 | Scanned the current tracked source and 118 commits with redaction. The 187 current matches comprised 175 model-file SHA-256 digests, four example API placeholders and eight test-fixture matches. History returned 191 candidates, with the additional matches under API documentation. |

Local Windows checks ran on Node 25.2.1. The Docker build used the repository's Node 22 image. These checks exercise the disposable environment and fixture data. Live payment, GST and messaging providers were outside the audit.

## Remediation verification

The December 1 standalone verification ran with the accounting, deployment, and current worktree API fixes. The backup drill ran separately against a seeded disposable database.

| Check | Result |
| --- | --- |
| `npm run verify -- --require-db --build` | Exit 0. Package builds, TypeScript, lint, 33 tooling tests, 828 server tests, 335 package tests including 83 database tests, and the standalone build passed. |
| Default verification loop | All four executable checks in the AI release checklist passed. |
| Standalone `npm run test:release` | All seven tests passed, including the full browser regression suite, financial write preconditions and retry checks, and compiled-worker stress against disposable PostgreSQL. |
| Local restore drill | The Docker-backed backup and restore matched ledger invariants, migration checksums, and representative journal and invoice contents. |
| Container release | The pinned Node 22 image built successfully and passed all seven release tests. The image predates the final backup and API commits and the GST export fix. |

The API and backup changes are committed. The latest standalone release includes the API changes. All 42 tooling tests passed after the backup tests were added.

## Scan disposition

Modern Web Guidance checked 368 files against 52 deterministic rules in 38 guides, about 20% of its catalog. It flagged 21 matches. Five UI matches are covered by R4 and R5. Twelve array-copy matches and one deferred-promise match need an explicit compatibility decision under the current ES2017 and ES2022 targets. Two server-side timeout matches are optional cleanup and require preserving timeout and fallback behavior. The remaining error-wrapping match led to R2 because retaining the existing error message would preserve the credential exposure.

## References

- [Next.js accessibility](https://nextjs.org/docs/architecture/accessibility)
- [React textarea reference](https://react.dev/reference/react-dom/components/textarea)
- [PostgreSQL 16 row security](https://www.postgresql.org/docs/16/ddl-rowsecurity.html)
- [Playwright web server configuration](https://playwright.dev/docs/test-webserver)
- [Zustand v5 stable selector outputs](https://zustand.docs.pmnd.rs/reference/migrations/migrating-to-v5#requiring-stable-selector-outputs)
- [React error 185](https://react.dev/errors/185)
- [cross-spawn advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
- [GitHub Actions security guidance](https://docs.github.com/en/actions/reference/security/secure-use)
