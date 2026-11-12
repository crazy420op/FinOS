# finOS — z.ai2 double-entry accounting prototype

finOS (z.ai2) is a prototype of a double-entry accounting SaaS for domestic
merchants: a Next.js 16 + TypeScript monorepo built around the `@finos` domain
engine, with PostgreSQL persistence, India GST/e-invoice compliance tooling
(invoice PDFs with UPI/IRN QR codes, GSTR-1/3B snapshots, Tally XML export) and
banking reconciliation against multi-bank CSV statements (HDFC, ICICI, SBI,
Axis).

The system is a modular monolith: one TypeScript domain codebase and one
PostgreSQL database. The Next.js web/API layer (in `src/`) and the background
worker are intended to deploy separately from the same codebase. Financial
posting is synchronous and transactional. Invoice PDFs can be rendered by the
authenticated endpoint or queued with the durable consumer. The consumer also
handles reminder dispatch and GST preparation snapshots, using PostgreSQL leases,
retry state and private artifacts. Imports remain synchronous API commands;
provider polling is not implemented. `apps/worker/src/index.ts` is a separate
log-only demonstration that refuses production use. Rationale and consequences are
recorded in [docs/decisions/0001-architecture.md](docs/decisions/0001-architecture.md).

## Architecture

npm workspaces:

| Package | Role |
| --- | --- |
| `packages/domain` (`@finos/domain`) | Framework-independent accounting core: integer-paise money math, immutable journals, period locks, audit trail. Stores sit behind ports (`LedgerStore`, `PartyStore`, ...); tests use an in-memory adapter, production a PostgreSQL repository. |
| `packages/contracts` (`@finos/contracts`) | Shared contracts between the domain engine and the HTTP API. |
| `packages/database` (`@finos/database`) | PostgreSQL workspace repository used by the app and scripts. |
| `packages/integrations` (`@finos/integrations`) | Tally XML import, bank/settlement CSV parsers, HMAC webhook verification. |
| `apps/worker` (`@finos/worker`) | Durable PostgreSQL consumer for PDF, reminder and GST preparation jobs; separate production-blocked in-memory demo. |
| `src/` | Next.js 16 application: UI modules and HTTP API under `/api/v1`. |

**Persistence model.** Every domain mutation is appended to a synchronous
change log; `flush()` writes the log as normalized SQL across 60+ tables in a
single Postgres transaction (write-through). Each business carries a state
version in `finos.business_state` for optimistic concurrency: mutations submit
an expected version and conflicting writes fail with HTTP 409. A version-keyed
per-business cache re-hydrates from the database only when versions diverge.
Cross-module notifications use a transactional outbox; this is not event
sourcing. Tenant isolation relies on `business_id` composite keys and
PostgreSQL row-level security; money is integer paise (`BIGINT`) with
fixed-scale `NUMERIC(20,6)` quantities and HALF_UP rounding.

## Prerequisites

- Node.js 22 (CI runs on Node 22).
- PostgreSQL 16 — a local instance, or `docker compose up -d db` (Postgres 16
  Alpine image on port 5432, database/user/password `finos`).
- `pg_dump` and `pg_restore` on PATH for backup and restore drills (the
  scripts fall back to the active Docker Postgres container).

## Getting started

1. `npm install`
2. Copy `.env.example` to `.env` and set `DATABASE_URL` (the default
   `postgresql://finos:finos@localhost:5432/finos` matches the Docker setup).
   Set `FINOS_OWNER_EMAIL` and `FINOS_OWNER_PASSWORD` before running
   `auth:seed` outside a local demo.
3. `npm run db:migrate`
4. `npm run db:seed` (demo business, chart of accounts, opening balances)
5. `npm run auth:seed` (first owner user)
6. `npm run dev`, then sign in at `/login` on `http://localhost:3000`
7. Optional: with the dev server running, `npm run db:smoke` exercises the
   HTTP API end to end (invoice, receipt, bill, supplier payment). Run it
   against a disposable database and set `FINOS_BASE_URL=http://localhost:3000`,
   since the smoke script targets `http://localhost:3011` by default.

Note: the demo seed uses a fixed business ID. Re-running `db:seed` leaves
existing financial records in place; use a fresh disposable database for a
clean seed.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Next.js dev server on port 3000 (workspace packages are built first). |
| `npm run build` | Workspace package builds plus the Next.js production build (standalone output). |
| `npm run start` | Run the standalone production server. |
| `npm run lint` | ESLint across the repository. |
| `npm run db:migrate` | Apply SQL migrations; applied files are recorded in `finos.schema_migrations` with SHA-256 checksum verification. |
| `npm run db:seed` | Seed the demo business through pure domain commands. |
| `npm run db:smoke` | HTTP smoke run against a running server (disposable database only). |
| `npm run auth:seed` | Create the first owner (`FINOS_OWNER_EMAIL`, `FINOS_OWNER_PASSWORD`). |
| `npm run api-key:create` | Create a per-business API key for programmatic access. |
| `npm run db:backup` | Timestamped custom-format `pg_dump` archive under `backups/`, verified by checksum and table-of-contents listing. |
| `npm run db:restore:verify` | Restore drill into a fresh disposable target with row-count and RLS parity checks; refuses live or non-empty targets. |

## Testing

```sh
npm test -w @finos/domain -w @finos/contracts -w @finos/database -w @finos/integrations
```

Each package runs Vitest. Database round-trip tests in `@finos/database` skip
when no Postgres is reachable; provide a server through
`FINOS_TEST_DATABASE_URL` to run them. CI (`.github/workflows/ci.yml`) runs
typecheck, lint and build jobs plus the full test suite on Node 22 against a
PostgreSQL 16 service container.

## Documentation

- [docs/background-jobs.md](docs/background-jobs.md) — worker configuration,
  job permissions, recovery semantics and verification limits.
- [docs/open-decision-routing.md](docs/open-decision-routing.md) — optional
  offline development model for advisory skill/model routing; no API key required.
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — local setup, deployment checks,
  backup and disaster-recovery procedures with RPO/RTO targets and drill
  evidence.
- [docs/runbooks/README.md](docs/runbooks/README.md) — operational runbooks:
  provider outage, payment mismatch, duplicate import, locked-period
  correction, tenant access incident, database recovery.
- [docs/decisions/0001-architecture.md](docs/decisions/0001-architecture.md) —
  architecture decision records: modular monolith, money representation,
  tenant isolation, receipt allocation.
- [docs/accounting-fixtures/](docs/accounting-fixtures/) — CA-reviewed posting
  scenarios used as acceptance evidence for the ledger.
