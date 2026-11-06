# finOS database

PostgreSQL schema and repository for the finOS ledger.

## Schema

`migrations/001_init.sql` is the authoritative R1 schema. Key decisions:

- Money is integer paise in `BIGINT`; quantity and unit price are `NUMERIC(20,6)`.
- Every tenant table carries `business_id` (UUID) and is protected by row-level
  security keyed on the `finos.business_id` GUC.
- The runtime role `finos_app` has no `BYPASSRLS`, and no `UPDATE`/`DELETE` on
  `journals`, `journal_lines`, `audit_events` and `outbox` (posted journals are
  immutable to the application role).
- `journals` has a `UNIQUE (business_id, source_kind, source_id, source_action)`
  constraint so a source/action can produce its financial effect only once.

## Running locally

```bash
docker compose up -d          # from the repo root
docker compose exec -T db psql -U finos -d finos -f packages/database/migrations/001_init.sql
```

The in-memory adapter (`@finos/domain` `MemoryStore`) is used for tests and
local runs without a database; this package is the production persistence path.

## Domain vs. repository

The `@finos/domain` engine is a synchronous, database-agnostic core. This
package exposes an async repository that persists the same records. The
application layer runs the synchronous domain command (validating invariants)
and then persists its records through this repository in one transaction.
