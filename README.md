# finOS — AI-native double-entry accounting for India's merchants

**finOS is an AI-first ledger.** Every workflow — from asking *"why is this
invoice overdue?"* to exporting GSTR-1 or reconciling an HDFC statement — runs
through an embedded copilot and assistant layer on top of a rigorously correct,
deterministic double-entry core. The AI decides *what you want*; the domain
engine decides *what is allowed*. That separation is the product.

Built as a Next.js 16 + TypeScript monorepo around the framework-independent
`@finos/domain` engine, with PostgreSQL persistence, India GST/e-invoice
compliance (invoice PDFs with UPI/IRN QR codes, GSTR-1/3B snapshots, Tally XML
export) and multi-bank reconciliation (HDFC, ICICI, SBI, Axis CSV statements).

**Connection status:** Live IRN and e-way-bill issuance are not connected.
This checkout provides tested IRN orchestration and provider foundations;
production issuance needs a NIC/GSP account, a verified vendor adapter and
sandbox acceptance. Development test IRNs are not legal documents. See
[provider activation](docs/provider-activation.md) and Settings → Compliance.
Multi-godown stock, batches, reservations and transfer management are available
under Inventory → Management.

## Why AI-native, not AI-bolted-on

Most "AI accounting" products paste a chatbot onto a spreadsheet. finOS treats
the model as one routing input in a **fail-closed decision pipeline**:

```
natural language ─► sanitize + PII redaction ─► injection/mutation guardrail
   ─► LLM intent routing (optional, OpenAI-compatible) ─► strict schema check
   against a CLOSED action catalog ─► permission filter ─► locked-period filter
   ─► deterministic local resolver fallback (no model, no network) ─► human review
```

- **The model can never write to the books.** Copilot output is validated
  against a closed catalog of navigation, filter, export, help and explain
  actions; delete/post/approve instructions are rejected server-side, twice
  (permissions + period locks are re-applied after the model responds).
- **Zero-dependency graceful degradation.** No API key? No network? Model
  timeout or malformed JSON? A deterministic keyword/phrase resolver answers
  locally (`source: "fallback"`). The product is fully usable with the AI
  provider switched off — the AI layer is an enhancement, never a single point
  of failure.
- **Privacy by construction.** Input is sanitized and PII-redacted before any
  network call; adversarial/injection prompts never leave the process.
- **Explainable by default.** The AI workspace generates source-linked,
  read-only explanations of your books (P&L, receivables, ledger, tax,
  exceptions, period status) straight from authorized, bounded report reads —
  every claim traces back to the ledger, not to a hallucination.
- **Auditable decisions.** All copilot choices carry confidence scores and
  fall through to clarify rather than guess a mutation. Financial posting
  itself remains synchronous, transactional and deterministic.

This is what we mean by AI-native: the intelligence is in the request path of
every module, and the trust boundaries are in the code, not the prompt.

## Architecture

Modular monolith: one TypeScript domain codebase, one PostgreSQL database. The
Next.js web/API layer (`src/`) and the background worker deploy separately from
the same codebase. Invoice PDFs render via the authenticated endpoint or queue
on the durable consumer, which also handles reminder dispatch and GST
preparation snapshots using PostgreSQL leases, retry state and private
artifacts. Imports remain synchronous API commands. `apps/worker/src/index.ts`
is a separate log-only demonstration that refuses production use. Rationale:
[docs/decisions/0001-architecture.md](docs/decisions/0001-architecture.md).

npm workspaces:

| Package | Role |
| --- | --- |
| `packages/domain` (`@finos/domain`) | Framework-independent accounting core: integer-paise money math, immutable journals, period locks, audit trail. Stores sit behind ports (`LedgerStore`, `PartyStore`, ...); tests use an in-memory adapter, production a PostgreSQL repository. |
| `packages/contracts` (`@finos/contracts`) | Shared contracts between the domain engine and the HTTP API. |
| `packages/database` (`@finos/database`) | PostgreSQL workspace repository used by the app and scripts. |
| `packages/integrations` (`@finos/integrations`) | Tally XML import, bank/settlement CSV parsers, HMAC webhook verification. |
| `apps/worker` (`@finos/worker`) | Durable PostgreSQL consumer for PDF, reminder and GST preparation jobs; separate production-blocked in-memory demo. |
| `src/lib/copilot`, `src/lib/ai` | AI-native control plane: closed action catalog, guardrails, permission gating, deterministic resolver, local assistant reports and explanations. |
| `src/lib/server/copilot` | Server-only optional LLM provider adapter (OpenAI-compatible), with redaction, strict output validation and deterministic fallback. |
| `src/` | Next.js 16 application: UI modules (including the AI workspace) and HTTP API under `/api/v1`. |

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
- Optional: any OpenAI-compatible LLM endpoint to enable remote intent
  routing (`COPILOT_BASE_URL`, `COPILOT_API_KEY`, `COPILOT_MODEL`). Without it,
  the copilot runs entirely on the deterministic local resolver.

## Getting started

For the invite-only production pilot, use [the deployment runbook](docs/PILOT-DEPLOYMENT.md).
It covers the container, HTTPS, separate runtime credentials, empty-business onboarding,
worker scheduling, off-site backups and external launch gates. The instructions below
seed a local demonstration business, not a customer's opening books.

1. `npm install`
2. Copy `.env.example` to `.env` and set `DATABASE_URL` (the default
   `postgresql://finos:finos@localhost:5432/finos` matches the Docker setup).
   Set `FINOS_OWNER_EMAIL` and `FINOS_OWNER_PASSWORD` before running
   `auth:seed` outside a local demo. Optionally set `COPILOT_*` to wire an
   LLM provider.
3. `npm run db:migrate`
4. `npm run db:seed` (demo business, chart of accounts, opening balances)
5. `npm run auth:seed` (first owner user)
6. `npm run dev`, then sign in at `/login` on `http://localhost:3000` and open
   the copilot / AI workspace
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
| `npm run db:restore:verify` | Restore drill into a disposable database. Checks row counts, RLS, migration checksums, ledger balances, and sampled journals and invoices. |

## Testing

```sh
npm test -w @finos/domain -w @finos/contracts -w @finos/database -w @finos/integrations
```

Each package runs Vitest. Database integration suites create isolated disposable
PostgreSQL 16 Docker clusters and temporary application roles. Docker must be
running; tests do not use your business database or change its role passwords.
Run `npm run verify -- --require-db --build` for the complete local check.
The copilot and AI layers are covered
by dedicated unit tests (guardrails, closed-catalog validation, permission
gating, provider fallback) and browser tests for the assistant workspace. CI
(`.github/workflows/ci.yml`) runs typecheck, lint and build jobs plus the full
test suite on Node 22 against disposable PostgreSQL containers.

## Documentation

- [docs/ai-assistant-ab.md](docs/ai-assistant-ab.md) — scope, checklist and
  evidence for the local AI assistant workspace (read-only, source-linked).
- [docs/open-decision-routing.md](docs/open-decision-routing.md) — optional
  offline development model for advisory skill/model routing; no API key required.
- [docs/background-jobs.md](docs/background-jobs.md) — worker configuration,
  job permissions, recovery semantics and verification limits.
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
