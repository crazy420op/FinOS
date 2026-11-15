<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# finOS — agent guide

This file is for every coding agent working in this package, regardless of
provider. Read it before changing code. It records the defaults that keep the
product correct; the current user's request overrides anything here when they
disagree. Read [`README.md`](README.md) for setup and product context, and
[`CLAUDE.md`](CLAUDE.md) for the short shared working agreement.

Work from this package directory, not its parent workspace.

## What finOS is

finOS is an AI-native double-entry accounting system for India's merchants.
Every workflow — asking *"why is this invoice overdue?"*, exporting GSTR-1,
reconciling an HDFC statement — runs through an embedded copilot on top of a
deterministic double-entry core. **The AI decides what you want; the domain
engine decides what is allowed.** That separation is the product.

The stack is Next.js 16 + React 19 + TypeScript, PostgreSQL 16, and npm
workspaces. The framework-independent domain packages live under `packages/`;
the web/API layer is `src/`; the durable worker is `apps/worker` and deploys
separately from the same codebase. There is no desktop or mobile client in this
repository.

**Status honesty.** Live IRN and e-way-bill issuance are not connected.
Development test IRNs are not legal documents. Provider foundations are tested;
production issuance still needs a NIC/GSP account, a verified vendor adapter and
sandbox acceptance. Do not describe a capability as live because code or a
development fixture exists.

## What we never compromise

### 1. The books are deterministic; the model is an input

- The model can never write to the books. Copilot output is checked against a
  **closed** action catalog in `src/lib/copilot/catalog.ts` — navigate, open an
  existing create dialog, apply a read-only filter, open an export, open help,
  or show a server-computed explanation. Performing the mutation is a human
  action.
- There is deliberately no delete/post/approve/cancel/lock action id. Do not
  add one without an explicit product decision and an ADR.
- Permissions and period locks are applied **again** after the model responds.
  Model output is never authorization.
- No API key, no network, timeout, or malformed JSON must still leave the
  product usable through the deterministic local resolver
  (`source: "fallback"`). The AI layer is an enhancement, never a single point
  of failure.
- Input is sanitized and PII-redacted before any provider call. Adversarial or
  injection-shaped prompts never leave the process.

### 2. Money and auditability are exact

- Ledger money is integer paise (`BIGINT`). Quantities and unit prices use
  fixed-scale `NUMERIC(20,6)` with one documented HALF_UP policy. Never use
  JavaScript `number` for money; JSON carries money and quantities as strings.
- Journals are immutable. Posted entries are corrected by a new entry — credit
  note, adjustment, reversal — never by editing history.
- Period locks, the audit trail, and optimistic concurrency (`business_state`
  version, HTTP 409 on conflict) are part of the accounting model, not UI
  niceties.
- Never weaken a check to make a test, seed, import, or prompt pass.

### 3. Tenant isolation is enforced by the database

- Every tenant table carries `business_id`; cross-tenant references use
  composite foreign keys. PostgreSQL row-level security uses the
  transaction-local `finos.business_id` GUC. The runtime role `finos_app` has
  no `BYPASSRLS` and no update/delete on journals.
- Do not add a query that relies on a caller-supplied `business_id` without
  setting the RLS context. Object-storage paths are not access control.
- Authorization is server-side. Hiding a button is not a permission check.
  Roles are `OWNER`, `ACCOUNTANT`, `STAFF`, `SUPPORT`; API keys carry explicit
  permission scopes.
- Cross-tenant access should fail closed and should be tested.

### 4. Prefer the boring, operable monolith

- One TypeScript domain codebase, one PostgreSQL database, synchronous
  transactional posting, and a durable worker for PDFs, reminders, GST
  snapshots and other asynchronous work. Cross-module notifications use a
  transactional outbox; this is not event sourcing.
- Do not add Kafka, Kubernetes, ClickHouse, a search cluster, a second
  database, or a separate backend without an accepted ADR and a real
  constraint. Architecture is not a substitute for a small model.
- A background job needs persisted leases, retries, idempotency and an
  artifact story before it is "done". The old `apps/worker/src/index.ts` is a
  log-only demo that refuses production use; do not present it as the worker.

### 5. Evidence over claims

- A check passes when you can name the command, the exit status and the
  output. A reviewer score is an opinion, never a substitute for tests.
- Report skipped integration tests as skipped. A green `npm run verify` without
  Docker or a test database does not imply database coverage.
- Reproduce a bug before fixing it. Prefer a failing test, then the fix; for a
  purely visual defect, use before/after captures instead.
- Never claim remote CI passed, a deployment happened, or a provider is
  connected unless you observed it in this session.

## A note on taste

Prefer ambitious ideas, simple systems, and software that feels obvious. Do
not preserve complexity because it already exists. Do not introduce machinery
because it looks architecturally impressive. Understand the real constraint,
then choose the smallest model that makes correct behavior unsurprising.

Channel both "measure twice, cut once" and YAGNI. Fight scope creep. Honor the
developer's intent in both a minimal and realistic fashion. Keep the
deterministic ledger boring and the AI layer optional.

## Glossary

Use these words precisely; several are overloaded in this repo.

| Term | Meaning |
| --- | --- |
| **you** | The coding agent reading this file and changing finOS. |
| **we / maintainers** | The people building finOS. The current user's instruction outranks this file. |
| **user** | A merchant, accountant, or operator using finOS. |
| **agent** | A coding agent working in this repository. The product's in-app assistant is the **copilot**, never "the agent". |
| **copilot** | The in-app assistant and its action catalog. It routes, filters, explains, and opens exports; it never mutates. |
| **provider** | Overloaded — always qualify it: **AI provider** (OpenAI-compatible endpoint), **e-invoice provider** (NIC/GSP), **reminder provider** (WhatsApp/MSG91), or a **bank statement format**. A bare "provider" hides bugs. |
| **business** | The tenant and accounting entity. `business_id` is the isolation key; one deployment can hold many businesses. |
| **environment** | Local dev, disposable test, pilot, or production. Never blur them, especially when a command writes data. |
| **journal / posting** | A balanced journal is the entry; posting commits it. Posted journals are immutable. |
| **period / period lock** | An accounting period. A lock blocks writes and period-sensitive copilot actions; reopening is an explicit, audited action. |
| **action catalog** | The closed allowlist in `src/lib/copilot/catalog.ts`. IDs map 1:1 to command-palette IDs where they overlap. |
| **job / artifact** | Durable background work and its stored output (PDF, GST snapshot). Jobs have leases, retries, idempotency and an audited recovery path. |
| **IRN / GSP** | e-invoice registration number / GST Suvidha Provider. Development IRNs are not legal documents. |
| **disposable database** | A database you are allowed to destroy: created for a test, seed or smoke run. If you would not delete it, it is not disposable. |

## Four ways to hurt yourself

### 1. Killing by pattern

Never `pkill -f`, `pgrep | kill`, `taskkill /IM node.exe`, or kill a PID found
by matching a name, path, port, or worktree string. Your own agent process and
other sessions may share those strings, and this machine may run several dev
servers at once.

- Kill only a PID you captured at spawn, or the owner of the port after
  confirming its working directory is this checkout.
- `npm run dev` spawns child processes (Next.js and its compiler workers).
  Stop the process tree with your harness's own stop, not just the parent.
- Never kill a server, worker, database, or agent you did not start.
- Agents often run remotely. A careless kill can break the contributor's live
  session rather than a disposable local run.

### 2. Writing to real books

`DATABASE_URL` in a developer checkout may point at a real or pilot database.
Treat every connection string as production until proven otherwise.

- Never run `db:seed`, `db:smoke`, restore drills, stress scripts, or
  destructive maintenance against a business database. Use a disposable one.
- `db:seed` reuses a fixed demo business ID and leaves existing financial
  records in place. Use a fresh disposable database for a clean seed.
- Posting, voiding, crediting, closing/reopening periods, cancelling transfers,
  and re-queuing jobs change financial history. Do them only with explicit
  authorization in the current request.
- Migrations are forward-only and checksum-verified in
  `finos.schema_migrations`. Never edit an applied migration; add the next
  numbered file in `packages/database/migrations`.
- Never disable RLS, use `BYPASSRLS`, or run as an admin role to "make it work".

### 3. Baking secrets, origins, or PII

- Never put `COPILOT_API_KEY`, worker keys, database URLs, owner passwords, or
  session cookies in `NEXT_PUBLIC_*`, client bundles, fixtures, screenshots,
  commit messages, or chat. `.env` stays untracked; `.env.example` stays fake.
- Production requires explicit runtime role URLs and `FINOS_PUBLIC_ORIGIN`.
  Do not deploy the demo env file or reuse demo credentials.
- Logs and error messages must not contain request bodies with customer PII,
  bank account numbers, tokens, or full provider responses.
- Backups under `backups/` are customer data. Do not commit them, attach them
  to a review, or restore them over a live database.
- When in doubt, redact before the network, not after.

### 4. Letting the model touch money

- Never execute model output directly: no dynamic SQL, no shell commands, no
  `eval`, no free-form action names, no client-trusted permission decisions.
- Never add a mutation id to the catalog, and never bypass the catalog because
  a prompt "needs" it. A feature that requires the copilot to post is a
  human-reviewed workflow, not a new action.
- Guardrails, redaction, strict schema validation, permission filtering and
  period-lock filtering are load-bearing. Do not relax them to improve a demo.
- The local JEV/offline routing artifacts are development aids, not product
  evals. A deterministic mock's score is not evidence of model capability,
  correctness, or safety.

## Interface

- Keep the original compact, fully labeled FinOS interface. The Bahi/dock/paper
  redesign was rejected; old design artifacts are historical. Use the existing
  design system and tokens (`docs/history/REDESIGN-RESET.md`, `docs/history/PALETTE-DECISION.md`, and `src/app/globals.css`);
  do not start an unrequested visual overhaul.
- Ship every state: loading, empty, error, locked period, and permission denied.
  Hiding or disabling a control is not an authorization boundary; the server
  still checks.
- Keep reads bounded. Do not pull an unbounded ledger into the client; paginate
  or aggregate server-side. Respect the existing rendering model rather than
  moving a server read into a component because it is convenient.

## Hit every surface

The most common defect in this repo is a change that works on the path you
tested and is missing everywhere else. Before calling frontend or product work
done, walk this list and say which entries applied.

- **Entry points.** A behavior reachable from a module page is usually also
  reachable from `CommandPalette.tsx`, the copilot catalog, an API route, and
  sometimes a script or worker job. Fixing one is not fixing the feature.
- **Surfaces.** Web UI (`src/app`, `src/components`), HTTP API
  (`src/app/api/v1`), durable worker (`apps/worker`, `src/app/api/v1/jobs`),
  operational scripts (`scripts/`), and generated artifacts (invoice PDF,
  Tally XML, GSTR snapshots). There is no desktop or mobile client; do not
  invent one, and do not put required behavior only in a React component.
- **Contracts.** Anything crossing the wire is typed in `packages/contracts`
  (with Zod schemas and DTOs). Change a schema and the app, worker, scripts,
  tests and exports all follow. Keep money and quantities as strings at the
  boundary; do not silently convert `bigint` to `number`.
- **The AI catalog.** Every user-triggerable read, navigation, filter, export
  or explanation deserves a catalog decision. Permissions live in
  `src/lib/copilot/permissions.ts` and must mirror `Permission` in
  `src/lib/server/auth.ts`; update both together. Period-sensitive entries
  stay blocked while the period is locked.
- **Persistence.** A schema change needs a new migration, repository support,
  composite-key/RLS review, and a transaction test. Cross-module side effects
  go through the outbox; they do not run inline in a handler.
- **Reverse states.** If you add a way in, add the way out and the way to see
  it. Close needs reopen; match needs unmatch/exclude; post needs credit note
  or adjustment; send needs a visible delivery outcome; create needs cancel.
  A one-way door is a bug.
- **Roles and tenancy.** Check owner/accountant/staff/support behavior and API
  key scopes. Authorization belongs on the server and should fail closed.
- **Docs.** Update `README.md`, `docs/` or an ADR when behavior, commands,
  limits or connection status change. Do not leave a document claiming a
  capability that is not connected.

## Where things live

| Path | Role |
| --- | --- |
| `packages/domain` | Framework-independent ledger: money, journals, period locks, audit trail, stores behind ports. |
| `packages/contracts` | Shared DTOs, Zod schemas and wire contracts. |
| `packages/database` | PostgreSQL repository, migrations, RLS and outbox. |
| `packages/integrations` | Tally XML, bank/settlement CSV, HMAC webhooks, e-invoice foundations. |
| `apps/worker` | Durable PostgreSQL consumer for PDF, reminder and GST jobs. |
| `src/app` | Next.js 16 pages and `/api/v1` HTTP routes. |
| `src/lib/copilot`, `src/lib/ai` | Closed catalog, guardrails, permission and lock filtering, deterministic resolver, read-only reports. |
| `src/lib/server/copilot` | Optional server-only AI provider adapter, redaction, validation, fallback. |
| `e2e` | Playwright browser checks (isolated fixtures, not real posting). |
| `scripts` | Migration, seed, smoke, backup, restore, verification and worker tooling. |
| `docs/decisions` | ADRs. Architecture changes need one. |
| `docs/runbooks` | Operational procedures: provider outage, payment mismatch, duplicate import, locked-period correction, tenant incident, recovery. |

## Dev servers and local setup

Copy `.env.example` to `.env` and set `DATABASE_URL`. Set
`FINOS_OWNER_EMAIL` / `FINOS_OWNER_PASSWORD` before `auth:seed` outside a local
demo. Optional `COPILOT_*` values enable remote intent routing; without them
the copilot stays entirely local.

Install and run from this package root:

```sh
npm ci
npm run db:migrate
npm run db:seed        # disposable database only
npm run auth:seed
npm run dev            # builds workspace packages, then Next.js on :3000
```

- Port 3000 is the app. `db:smoke` targets `http://localhost:3011` by default;
  set `FINOS_BASE_URL` if you run it elsewhere.
- Run dev servers, file watchers, and builds from your own shell so they end
  with your session. Do not detach them with `Start-Process`, `nohup`,
  `setsid`, `tmux`, or a service manager unless the user asks for that.
- Stop what you started, by the process tree you spawned. Do not run
  `next build` against the same `.next` directory while `next dev` is writing
  it; stop the dev server first.
- This checkout is on Windows. Keep npm scripts portable — no bash-isms. The
  verification runner invokes npm's JavaScript entrypoint directly to avoid
  `.cmd` quoting differences.
- Do not point local dev at a pilot or production database. If you need
  realistic data, seed a disposable database or use the accounting fixtures.

## Test data

An empty database is a bad test, and a real one is worse.

- Prefer a disposable PostgreSQL database seeded through domain commands. The
  demo seed includes a chart of accounts and opening balances; it is not a
  customer's opening books.
- Never copy production data into a fixture, screenshot, review artifact or
  commit. Use synthetic parties, invoice numbers, bank narrations and amounts.
- Database integration suites create isolated disposable PostgreSQL 16 Docker
  clusters and temporary roles. Roundtrip cases that require
  `FINOS_TEST_DATABASE_URL` skip when it is unset; report those skips.
- Do not change role passwords on a business database, and do not run the
  suites against it.
- `db:restore:verify` refuses live or non-empty targets by design. Keep it
  that way; a restore drill is not permission to overwrite real books.
- CA-reviewed posting scenarios live in `docs/accounting-fixtures/`. Extend
  them when the accounting behavior changes; do not silently rewrite an
  expected posting to match a bug.

## Verifying

While iterating, run the narrowest test that can fail:

```sh
npx vitest run src/lib/copilot/guardrails.test.ts
npm test -w @finos/domain -- test/ledger.test.ts
```

Before you push, run the standard local check from the package root:

```sh
npm run verify
npm run verify -- --build          # includes the production build
npm run verify -- --require-db     # fails fast if Docker is unavailable
npm run verify -- --ui             # Playwright; app running + Microsoft Edge
```

`verify` builds the workspace packages, typechecks app and packages, lints,
and runs tooling, root and package tests. It stops on the first failure.
`--ui` is deliberately not part of every run; browser checks need a running
local app. `FINOS_TEST_URL` selects another local test server.

- Do not claim full coverage from a run that skipped database cases. Say
  "six cases skipped" when six cases skipped.
- Do not run the entire suite repeatedly while editing; run the file you are
  changing, then `verify` once before handoff.
- CI (`.github/workflows/ci.yml`) runs typecheck, lint, build and the full test
  suite on Node 22 against disposable PostgreSQL. Local results do not prove
  remote CI passed.
- A known lint warning in generated workflow files is not a licence to add a
  new warning. Fix what you touch.

## Testing rules

Test behavior that can break, at the lowest layer that fails on main.

- **Worth testing:** posting and allocation math, rounding, GST tax facts,
  period locks, permissions and tenant isolation, idempotency, provider
  protocol translation (Tally XML, bank CSV, IRN), job leases/retries/recovery,
  migrations, and the exact logic a bug fix changed.
- **Not worth testing:** what the type system guarantees, trivial getters,
  copy text, smoke runs, mock-call mirrors, callback wiring, or props rendered
  to static markup.
- **Extend before you add.** If an existing test or table covers the behavior,
  add a row or assertion there. Write a new `it` only when no case fits.
- **One layer.** Do not repeat the same case in a domain test, an API test and
  a UI test. A component's logic gets a unit test beside it; a browser test is
  only for layout, scrolling, focus/pointer input, real workers, or a component
  wired to its hooks.
- **Money assertions are exact.** Compare `bigint`/string values and explicit
  rounding outcomes. Never use floating-point equality or a tolerance to hide
  a paise bug.
- **No real-time waits.** Use fake timers, awaited job/outbox state, or the
  observable event that marks the milestone. Do not add sleeps, polling loops,
  `requestAnimationFrame` waits, or per-test timeout bumps to make a flaky
  test pass.
- **Bug proof.** Logic, data, state and protocol bugs get the fewest failing
  tests that reproduce the defect on the current code, then the fix. A
  server-only fix with no visible surface ships the test plus a short runtime
  transcript. Purely visual defects get before/after captures, not a new UI
  test.
- **Browser checks** use isolated API fixtures and must not perform real
  financial posting. If a test needs a real browser, run `npm run test:ui`;
  do not add a browser test for a spacing nitpick.

## Model-facing changes

The catalog phrases and keywords, guardrail patterns, provider prompt,
strict output validator, and explanation prompts are model-facing text. Before
changing them, treat the change as a behavior change:

- Add or extend catalog/resolver cases for the phrases users actually type,
  including adversarial and mutation-shaped input.
- Prove permissions and period locks are re-applied after the model responds.
- Prove the provider-disabled path still answers locally.
- Prove malformed JSON, timeout and unknown action ids fail closed.
- Never weaken redaction, injection checks, or the closed catalog to make a
  prompt work.

There is no product eval suite that can certify model correctness. Do not cite
a routing score, a deterministic mock, or a single happy-path prompt as proof
of safety.

## Working with others

- Preserve uncommitted work. Check `git status` and read unfamiliar changes
  before overwriting or deleting anything; they may be the user's.
- Keep generated and private files out of commits: `.env`, `.next/`,
  `backups/`, `test-results/`, build output, and local agent state.
- Commit, push, deploy, rotate keys, and mutate real financial data only when
  the current request authorizes them. "Make the change" is not authorization
  to publish it.
- Keep parallel work bounded: one writer per file, independent review tasks,
  and no silent provider/model substitution.
- Review against the accepted behavior and the actual final source. Require a
  reproducible correctness finding, not a cosmetic score.
- Keep handoffs short: accepted scope, changed files, commands and outcomes,
  skipped/failed checks, remaining work, and any authorization still needed.

## Definition of done

A change is done when the applicable entries below are true, not when the
happy path renders:

- The behavior exists on every applicable entry point: UI, command palette,
  copilot catalog, API, worker, script.
- Permissions, period locks and tenant isolation are enforced server-side and
  covered by a test.
- The reverse path exists and is visible.
- Money uses integer paise / `Decimal`; no `number` crossed a boundary.
- Contracts and migrations are updated; applied migrations are untouched.
- Focused tests exist, `npm run verify` has run, and skipped checks are
  reported honestly.
- Docs and connection status match reality.
- The handoff names what changed, what passed, what did not, and what remains.
