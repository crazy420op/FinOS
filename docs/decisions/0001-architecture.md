# Architecture decision records

## ADR-0001: Modular monolith with one PostgreSQL database

**Status:** accepted (prototype)

**Context.** finOS serves domestic merchants with a small team. The plan rejects
Kafka, Kubernetes, ClickHouse, OpenSearch and a separate Java/Rust backend for R1.

**Decision.** One domain codebase (TypeScript packages) and one PostgreSQL
database. Web/API and a background worker deploy separately from the same
codebase. Financial posting is synchronous and transactional; PDF creation,
imports, notifications and provider polling run as background jobs.

**Implementation status (12 November 2026).** The durable PostgreSQL consumer
implements invoice PDF generation, reminder dispatch and GST preparation
snapshots with persisted leases, retries and artifacts. The old in-memory entry
point remains a separate production-blocked demo. Imports still use synchronous
API commands, provider polling is not implemented, and GST filing is outside
these jobs. See `docs/background-jobs.md` for configuration and verification
limits; this ADR does not claim real provider account validation or deployment.

**Consequences.**
- The domain packages are framework-independent and database-agnostic behind
  ports (`LedgerStore`, `PartyStore`, …), so the in-memory adapter is used for
  tests and a PostgreSQL repository for production.
- Cross-module notifications use a transactional outbox; this is not
  event-sourcing.

## ADR-0002: Money as integer paise; fixed-scale NUMERIC for quantities

**Status:** accepted (prototype)

**Decision.** Money posted to the INR ledger is integer paise (`BIGINT`).
Quantities and unit prices are fixed-scale `NUMERIC(20,6)`. Values are serialised
as strings in JSON; TypeScript uses `bigint`/`Decimal`, never `number`.

**Consequences.** Rounding to paise uses one documented policy (HALF_UP) at each
line. `Money` and `Decimal` are immutable value types in `packages/domain`.

## ADR-0003: Tenant isolation via composite keys + row-level security

**Status:** accepted (prototype)

**Decision.** Every tenant table carries `business_id` (UUID); cross-tenant
references use composite foreign keys `(business_id, id)`. PostgreSQL row-level
security is enforced with a transaction-local `finos.business_id` GUC; the
runtime role `finos_app` has no `BYPASSRLS` and no update/delete on journals.

**Consequences.** The same isolation applies to workers, reports and file
downloads; object-storage paths are not an access control.

## ADR-0004: Receipts route through an unallocated-receipts liability

**Status:** accepted (prototype)

**Decision.** A confirmed receipt credits the unallocated-receipts liability;
allocation later debits it and credits receivables (or customer advances for
excess). Owner is never guessed.

**Consequences.** Ambiguous receipts stay visible in the unallocated balance and
in the reconciliation exception report.

## ADR-0005: Shallow transaction generations for MemoryStore

**Status:** accepted (prototype)

**Context.** `MemoryStore.begin()` deep-cloned every nested record to stage a
transaction. A realistic synthetic state of about 71,000 records took about
280 ms per begin/commit. Store accessors and writers also retained mutable
object aliases, which prevented safe structural sharing.

**Decision.** Clone records at hydrate and write boundaries, clone records at
read and changelog-drain boundaries, and treat store-owned records as immutable.
`begin()` copies each collection shell plus the mutable outbox sequence and
opening-balance set; transaction writes continue to append or replace records in
the staged collection. `snapshot()` remains a fully detached deep clone.
Deep cloning preserves Money and Decimal across bundles and recursively
detaches Date, Map and Set content.

**Consequences.** Transaction begin/commit no longer recursively copies every
record. Snapshot and hydrate remain proportional to the data size because they
must return or accept detached full states. The correctness contract is
protected by domain tests and the opt-in synthetic benchmark in
`packages/domain/bench/`.
