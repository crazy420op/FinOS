# Local Postgres setup

1. Copy `.env.example` to `.env`. Set `FINOS_OWNER_PASSWORD` to a password you choose.
2. Start Postgres with `docker compose up -d db`.
3. Run `npm run db:migrate`. This records each applied SQL file in `finos.schema_migrations` and checks its SHA-256 checksum on later runs.
4. Run `npm run db:seed`, then `npm run auth:seed`.
5. Run `npm run dev`, sign in at `/login`, and use `npm run db:smoke`. The smoke targets `http://localhost:3011` by default (`FINOS_BASE_URL` overrides it), so point it at the dev server with `FINOS_BASE_URL=http://localhost:3000`.

The demo business seed has a fixed business ID. Running `db:seed` again leaves existing financial records in place. Use a fresh disposable database for a clean seed.

The HTTP smoke creates an invoice, receipt, bill, and supplier payment. Run it against a disposable database.

# Backups & Disaster Recovery

## Objectives: RPO & RTO

| Metric | Target (SLA) | Measured Evidence (Local Docker Drill) | Production Strategy |
| :--- | :--- | :--- | :--- |
| **RPO** (Recovery Point Objective) | Up to 24 hours if daily backups are scheduled and retained. | A manual snapshot was restored locally. The drill did not verify a 24-hour backup schedule or WAL recovery. | Schedule daily backups, monitor successful completion, and retain archives off-site. Add WAL archiving before promising a shorter RPO. |
| **RTO** (Recovery Time Objective) | Set after a staging restore at production data size. | The small local restore completed in roughly 5 seconds. | Include archive retrieval, restore, validation, application startup, and traffic switch in a production drill. |

### Drill Evidence Summary (2026-11-06 / 2026-11-07)
- **Engine**: PostgreSQL 16.15 (Docker `postgres:16-alpine`)
- **Format**: Custom Format (`pg_dump --format=custom -Fc`, TOC-indexed, gzip-compressed)
- **Archive Size**: 247,080 bytes (~241 KB)
- **Integrity**: Matching table lists and row counts across **65 tables** in `finos` schema (1,006 rows at the time of that drill). Individual row contents were not compared.
  - `finos.invoices`: 15 / 15 matched
  - `finos.invoice_lines`: 16 / 16 matched
  - `finos.journals`: 97 / 97 matched
  - `finos.journal_lines`: 231 / 231 matched
  - `finos.accounts`: 15 / 15 matched
  - `finos.parties`: 4 / 4 matched
  - `finos.receipts`: 17 / 17 matched
  - `finos.memberships`: 1 / 1 matched
  - `finos.users`: 1 / 1 matched
- **Security & Schema Parity**: 61 Row-Level Security (RLS) policies and 650 constraints verified active in restored target.

---

## Safe Backup Procedures

Create a compressed, custom-format database archive using the automated script:

```bash
# Creates a timestamped custom-format archive in backups/finos-<timestamp>.dump
npm run db:backup

# Or specify a custom output destination
npm run db:backup -- --output backups/finos-manual.dump
```

Under the hood, `scripts/backup.mjs`:
1. Connects to `FINOS_DATABASE_URL` or `DATABASE_URL` and validates connectivity.
2. Invokes `pg_dump --format=custom` (using system `pg_dump` or the active Docker Postgres container).
3. Validates that the archive is non-empty and computes a SHA-256 integrity checksum.
4. Verifies the archive Table of Contents (TOC) using `pg_restore --list`.

Retain at least seven verified daily archives in off-site object storage (e.g. AWS S3 with Object Lock or GCS bucket with retention policies).

---

## Safe Restore & Verification Drill

> [!CAUTION]
> **Safety Invariants**:
> - Never restore into or overwrite a live database.
> - The restore drill tool requires an explicit target database name/URL and guards against live database overwrites.
> - The target database must be fresh and empty (0 user tables). Restoring into an existing non-empty database is blocked to prevent accidental data loss.

### Running the Drill

```bash
# Execute end-to-end drill: snapshot source, create fresh target DB, restore, verify parity
npm run db:restore:verify -- --target finos_restore_drill

# Recreate an existing disposable drill database if previously populated:
npm run db:restore:verify -- --target finos_restore_drill --recreate-disposable

# Verify an existing backup archive file against a fresh target database:
npm run db:restore:verify -- --target finos_restore_drill --file backups/finos-manual.dump

# Automatically drop the disposable drill database after successful verification:
npm run db:restore:verify -- --target finos_restore_drill --recreate-disposable --cleanup
```

### Safety Guardrails Implemented in `scripts/restore-verify.mjs`

1. **Explicit Target Required**: The `--target <name|url>` argument (or `TARGET_DATABASE_URL` environment variable) is strictly mandatory. The script will refuse to run without it.
2. **Self-Restore Prevention**: The target database cannot have the same name as the source database. The admin connection must point to the target server and port.
3. **Live Database Blacklist**: Target database names matching `finos`, `postgres`, `production`, `prod`, `live`, `main`, `master`, `finos_production`, `finos_prod`, or `defaultdb` are hard-blocked with fatal safety errors.
4. **Disposable Name Heuristic**: Target names must contain disposable keywords (`drill`, `test`, `disposable`, `restore`, or `temp`) to prevent accidental typos targeting unintended databases.
5. **Fresh Database Requirement**: If the target database already exists, it is inspected. If it contains existing tables and `--recreate-disposable` is not passed, the restore aborts immediately. Non-disposable databases cannot be dropped or recreated.
6. **Clean Restoration (`--no-owner`)**: Restores without assigning fixed role ownerships, ensuring compatibility across environments with varying administrative user structures.

---

## Production Disaster Recovery Playbook

In the event of database failure or corrupted state:

1. **Stop Application Writers**:
   - Terminate or pause Next.js application servers and background worker instances (`apps/worker`).
   - Terminate active client connections:
     ```sql
     SELECT pg_terminate_backend(pid)
     FROM pg_stat_activity
     WHERE datname = 'finos' AND pid <> pg_backend_pid();
     ```
2. **Provision Fresh Target Database**:
   - Create a clean replacement database (e.g. `finos_restored_20261107` or fresh primary cluster).
3. **Execute Restore**:
   - Use `pg_restore --dbname="$TARGET_DATABASE_URL" --no-owner --exit-on-error <latest_verified_archive>.dump`.
4. **Verify Restored Database**:
   - Verify row counts, constraints, schema migrations (`finos.schema_migrations`), and RLS policies using `scripts/restore-verify.mjs`. For an existing archive, compare against a manifest captured when that archive was made; the live source may have changed since then.
5. **Switch Traffic & Reload Workspaces**:
   - Point application connection pools (`FINOS_DATABASE_URL`) to the restored database.
   - Start the web and worker services. In-memory workspace caches in the application will reload state directly from the restored database.

---

## Verification Limitations

1. **Dataset Size Scaling**: The local drill was executed against the demo/seed dataset (~1,000 rows, ~240 KB archive), which completed in ~5 seconds. In production environments with tens of gigabytes of historical data, index rebuilding and I/O will scale restore durations; operators must run regular staging drills with sanitized production dumps to establish empirical production RTO figures.
2. **PostgreSQL Version & Extensions**: The drill was verified on PostgreSQL 16.15. If the target production environment uses managed PostgreSQL (e.g., AWS Aurora, Cloud SQL, Supabase), ensure matching major engine versions and identical extension versions (e.g. `uuid-ossp`, `pgcrypto`).
3. **Cold Snapshot vs Point-in-Time Recovery**: Custom-format dumps provide point-in-time state at the moment the dump starts. Transactions committed during an un-paused dump or after the dump is complete will not be present. High-throughput deployments requiring sub-minute RPO must combine daily custom-format dumps with continuous Write-Ahead Log (WAL) archiving.
4. **Local Docker vs Distributed Network**: In local Docker drills, client, engine, and storage are co-located on NVMe storage. In production, transferring archives from cloud object stores (S3/GCS) across virtual networks will introduce network latency to the overall RTO.

# Deployment checks

Run `npm run verify -- --require-db --build` and then `npm run test:release`. Database tests create disposable Docker PostgreSQL clusters. Production requires explicit `FINOS_DATABASE_URL`, `FINOS_AUTH_DATABASE_URL` and `FINOS_PUBLIC_ORIGIN`; `npm start` checks runtime roles before serving. Run migrations separately with administrative credentials. For real pilot customers use the transactional operator onboarding tool in [PILOT-DEPLOYMENT.md](PILOT-DEPLOYMENT.md), not the fixed demo business or `auth:seed`.

Migration 009 removes the fixed passwords assigned to `finos_app` and `finos_migrator` by the older migration 002. Provision distinct credentials for those roles before using them in a deployment. The example local URL uses the Docker `finos` administrator account and is for development only.

For a restricted workspace connection, set `FINOS_DATABASE_URL` to `finos_app` and `FINOS_AUTH_DATABASE_URL` to `finos_identity`. Migration 010 creates `finos_identity` with access to identity and metadata tables and no password; provision its password separately. The workspace repository sets `finos.business_id` inside each transaction for row-level security. The HTTP smoke passed with `finos_app` and `finos_identity` as separate connections against the local Docker database.

---

## Related reference docs

- [Architecture decision record](decisions/0001-architecture.md) — why the domain core is synchronous, how the store/ports boundary works, and why the ledger is append-only.
- [Accounting fixtures](accounting-fixtures/README.md) — the CA-reviewed posting scenarios used as acceptance evidence for the ledger.
- [Operational runbooks](runbooks/README.md) — day-to-day recovery and incident procedures.
- [Integrations package](../packages/integrations) — hardened Tally XML import, bank/settlement CSV parsers, and HMAC webhook verification. Run its tests with `npm test -w @finos/integrations`.
