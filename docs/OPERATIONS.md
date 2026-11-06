# Local Postgres setup

1. Copy `.env.example` to `.env`. Set `FINOS_OWNER_PASSWORD` to a password you choose.
2. Start Postgres with `docker compose up -d db`.
3. Run `npm run db:migrate`. This records each applied SQL file in `finos.schema_migrations` and checks its SHA-256 checksum on later runs.
4. Run `npm run db:seed`, then `npm run auth:seed`.
5. Run `npm run dev`, sign in at `/login`, and use `npm run db:smoke` while the app is running on port 3011. Set `FINOS_BASE_URL=http://localhost:3000` when using the default dev port.

The demo business seed has a fixed business ID. Running `db:seed` again leaves existing financial records in place. Use a fresh disposable database for a clean seed.

The HTTP smoke creates an invoice, receipt, bill, and supplier payment. Run it against a disposable database.

# Backups

Create a database backup with `pg_dump --format=custom --file=finos.dump "$DATABASE_URL"` in a shell that expands `DATABASE_URL`. Restore into an empty database with `pg_restore --dbname="$DATABASE_URL" --no-owner finos.dump`. Stop app writers during restore, then restart them so cached workspaces are reloaded. Test the restore on a separate database before relying on a backup. Schedule daily backups and retain at least seven verified archives. With a daily backup, the recovery point can be up to 24 hours old; measure recovery time in a restore drill for the deployment's database size.

The local Docker restore drill on 2026-11-06 restored a custom-format archive to a separate database and matched the source counts: 15 invoices and 97 journals. This verifies a small database only; repeat with production-sized data and the deployed Postgres version.

# Deployment checks

Run `npm run build`, `npm run lint`, and the domain, contracts, and database tests. Provide a Postgres URL to the database round-trip tests through `FINOS_TEST_DATABASE_URL`. Configure the app with `FINOS_DATABASE_URL` or `DATABASE_URL`, run migrations before startup, and seed the first owner through `auth:seed` after creating a business. `auth:seed` uses `FINOS_ADMIN_DATABASE_URL` or `DATABASE_URL`; its connection must be allowed to insert users and memberships.

Migration 009 removes the fixed passwords assigned to `finos_app` and `finos_migrator` by the older migration 002. Provision distinct credentials for those roles before using them in a deployment. The example local URL uses the Docker `finos` administrator account and is for development only.

For a restricted workspace connection, set `FINOS_DATABASE_URL` to `finos_app` and `FINOS_AUTH_DATABASE_URL` to `finos_identity`. Migration 010 creates `finos_identity` with access to identity and metadata tables and no password; provision its password separately. The workspace repository sets `finos.business_id` inside each transaction for row-level security. The HTTP smoke passed with `finos_app` and `finos_identity` as separate connections against the local Docker database.
