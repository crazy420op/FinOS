# Direct implementation checkpoint — 13 November 2026

The user requested direct Sol 6.1 medium implementation after repeated delegated failures. Active delegates were stopped. This checkpoint covers the repaired IRN orchestration and inventory management workflows; it does not assert live government integration readiness.

## IRN repairs

- Claims commit under the tenant application role before any provider call. Database errors prevent dispatch. Legal document identity and invoice uniqueness block concurrent requests across provider changes.
- Idempotency keys bind the complete canonical provider payload, provider, tenant, invoice and environment. New dispatch checks the durable source workspace version.
- Provider ambiguity and failed local finalization retain a durable resend fence. Confirmed rejection allows a corrected attempt with a new key.
- Artifact, claim and audit finalization share a transaction. Reconciliation requires a verified exact document lookup and explicit authorization to finalize; GET does not write.
- Production invoice fields supply quantities and paise amounts, converted to provider rupees. Registered addresses are required. Tenant queries do not access restricted identity tables.
- Migration 024 isolates live and simulation artifacts, marks legacy unverified artifacts as simulation, and restores append-only audit permissions. PDF readers select only verified live artifacts.
- Ten integration cases ran against disposable PostgreSQL clusters, including concurrent claims, pre-claim failure, uncertain finalization, environment isolation and tenant isolation. No existing database role password was changed.

## Inventory repairs

- Added permission-checked godown, batch, stock, reservation and transfer APIs with CSRF validation, idempotency and workspace concurrency checks.
- Added inventory management screens for godowns, stock by location, batch expiry/quarantine, reservations and dispatch/receipt/cancellation of transfers.
- Stock movements enforce closed periods and chronological dispatch/receipt dates. Manual reservation fulfillment is unavailable because fulfillment requires a stock issue.
- Fixed FEFO over-allocation of the default batch and reservation-related distortion of moving-average cost. Regression tests reproduce both defects.
- Browser tests exercise godown creation and transfer dispatch/receipt at 320px and 1440px using API fixtures. Real database behavior is covered separately; browser fixtures do not submit financial writes to the local business database.

## Verification

- Application/server: 468 tests passed.
- Domain: 58 tests passed; contracts: 3; database: 64; integrations: 154. Total: 747 application/package tests, with no skipped tests in those runs.
- Package builds, root/package TypeScript checks, ESLint and the Next.js production build passed.
- Tooling: 8 tests passed. Decision-router regression suite: 16 tests passed.
- Complete Edge browser suite: 30 tests passed, including assistant navigation, permission changes, job workflows and inventory management.
- Initial combined verification exposed three stale PDF-worker mocks; these were corrected and the complete server suite was rerun successfully.
- Local database backup was verified before applying migration 024. Integration tests used separate disposable clusters.

## Remaining activation work

Live IRN and e-way-bill generation remain unavailable. No verified NIC/GSP vendor protocol and credentials have been configured. The HTTP provider foundation and test adapter seam do not constitute a live government connection. A real provider must be selected, its documented protocol implemented and sandbox lifecycle/reconciliation verified before production enablement. E-way-bill production routes and user workflows also remain to be completed against that verified protocol.

The AI navigation interface and deterministic fallback are available; external model-backed operation depends on deployment provider configuration. Earlier dated routing reports are historical evidence, not proof that a particular model is universally best. No new model ranking was required for the user's direct implementation override.

No remote push, deployment or live statutory submission was performed.
