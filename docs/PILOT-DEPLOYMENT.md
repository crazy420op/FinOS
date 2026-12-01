# Invite-only pilot deployment

Target: `pilot.nomadictech.space`. Hosting is not selected. These files prepare a
deployment; they do not provision servers, change DNS or activate live GST.

## Release gate

From the application root on Node 22, with Docker available:

```sh
npm ci
npm run verify -- --require-db --build
npm run test:release
npm audit --omit=dev --audit-level=high
docker build -t finos:RELEASE_SHA .
FINOS_RELEASE_IMAGE=finos:RELEASE_SHA npm run test:release
```

On Linux install the release browser first: `npx playwright install --with-deps chromium`.
Windows release tests use installed Microsoft Edge. The release suite creates
its own disposable PostgreSQL container, migrates and seeds only that container,
starts the production server with restricted roles, tests financial HTTP flows,
pilot administration, tenant denial and real browser invoice posting. It never
targets the local business database. The ordinary UI suite still uses API fixtures.
The release suite also runs `scripts/stress-background-jobs.mjs` against that
disposable database: four compiled workers under the job-scoped database role
process repeated PDF and GST jobs, verify one artifact per job, dead-letter an
unconfigured reminder and recover it with an audited requeue. Its report goes to
`test-results/`, not the tracked review artifact.

In PowerShell set `$env:FINOS_RELEASE_IMAGE = 'finos:RELEASE_SHA'` before the image
test and remove that variable afterward. Image mode runs the same acceptance suite
against the actual non-root container on an isolated test network. The release
harness alone sets `FINOS_DB_TRANSPORT_EXCEPTION=finos-disposable-release`; it is
valid only for a disposable test database on the generated disposable PostgreSQL
container and must never appear in a pilot or production environment.

The image runs as an unprivileged user. It includes the web server, worker and
operator scripts. It contains no `.env` secrets. Retain the previous immutable
image tag/digest before deploying. Do not use `latest` for rollback decisions.

## Host and database

1. Choose a Linux Docker host and PostgreSQL 16 service. Keep the database private;
   require verified TLS across untrusted networks. Restrict inbound host ports to
   HTTPS/HTTP and administrator access. Backups must be outside this host.
2. Apply migrations from the release checkout using a temporary administration
   environment: `node --env-file=/secure/migration.env scripts/migrate.mjs`.
   That file supplies `FINOS_DATABASE_URL` with migration privileges. The historical
   migrations create roles, so confirm the chosen database service permits this.
3. Provision independent passwords for `finos_app`, `finos_identity` and
   `finos_worker` **after** first migrations. Historical migrations clear
   development role passwords. Never use the Docker demo administrator for web
   or worker processes. The worker role is job-scoped: it can read outbox
   messages, update delivery records and write the audited requeue metadata, but
   it has no grant on journals, invoices, bills or other accounting tables.
4. Split `deploy/.env.example` into the separate files indicated by its comments.
   Set the real image, database host and secret values. Keep files outside Git and
   readable only by operators. Public origin must match the browser URL. Every
   production database URL for a non-loopback host must include
   `sslmode=verify-full`; startup refuses weaker or missing transport settings.
   The narrow disposable-release exception is for the isolated test network only
   and is never copied into these environment files.
5. Set the DNS A record for `pilot.nomadictech.space` to the host. Add AAAA only
   if IPv6 is configured. Caddy obtains HTTPS certificates using ports 80/443.
6. Run `docker compose -f deploy/compose.yml --env-file deploy/.env up -d`.
   Only the proxy publishes ports; the web server remains internal.
7. Verify `https://pilot.nomadictech.space/api/v1/health`, login, secure cookies,
   a disposable pilot acceptance business and browser error logs.

The startup wrapper checks configuration and both database roles before accepting
requests. Accounting roles cannot be superusers, create roles/databases, own the
schema's tables or bypass RLS. Identity deliberately crosses tenants to authenticate,
but cannot access journals. The readiness endpoint checks both connections again.
The compiled worker independently checks its transport policy and job-scoped role
before claiming work; tenant policies stay in force for the worker connection.

Use one web replica for the initial pilot: login throttling is process-local.
Do not scale replicas until distributed throttling and concurrent-workload acceptance
are implemented. Workspace caching retains up to 20 tenants with ten-minute idle
expiry; a single large tenant still needs memory/load testing.

## Onboard real businesses without demo transactions

Do **not** run `db:seed` or `auth:seed` for customers. They belong to the demo company.
Use `scripts/pilot-admin.mjs` from a restricted operator machine with an administrative
connection. The command is not exposed through the web application.

Create an input JSON file (no passwords) with:

```json
{
  "businessId": "GENERATE_A_NEW_UUID",
  "name": "Customer legal name",
  "stateCode": "27",
  "invoicePrefix": "INV",
  "bankName": "Customer primary bank",
  "email": "owner@example.com",
  "displayName": "Owner name",
  "reason": "Approved pilot onboarding"
}
```

The separate operator environment contains `FINOS_ADMIN_DATABASE_URL` and
`FINOS_PILOT_PASSWORD_FILE`, a path to a restricted temporary password file.
Use a unique password with at least 12 characters and deliver it through an agreed
secure channel. Delete that temporary file after delivery. The script never prints it.

```sh
node --env-file=/secure/operator.env scripts/pilot-admin.mjs create-business customer.json
```

This atomically creates the business, chart of accounts, owner membership and audit
event. No sample invoices, stock, parties, balances or tax assumptions are imported.
For initial catalogue setup, the same input may include `taxCategories` and `items`.
Each category has a unique `key`, `name` and `rules`; each rule specifies `supplyType`
(`INTRASTATE` or `INTERSTATE`), ISO `effectiveFrom`, and `components` with `code`,
decimal-fraction string `rate` and optional boolean `inputEligible`. Each item has
`sku`, `name`, `hsn`, `baseUnit` and a matching `taxCategoryKey`. Supply only reviewed
customer master data. An unknown category or invalid rule rolls back the entire
onboarding transaction. Without this input the catalogue is intentionally empty;
the current pilot does not provide a tax-rule editing screen.
Complete and review the business registration/address, item tax rules and opening
balances with the accountant before posting real invoices.

Other commands use the same invocation and JSON fields `businessId`, `email`, `reason`:

- `invite-user`: also needs `displayName`, `role` and the password file. Roles are
  OWNER, ACCOUNTANT, STAFF or SUPPORT. Existing emails fail instead of resetting
  another account's password. Cross-business existing-user enrollment needs an
  explicitly reviewed operator procedure; it is not a silent upsert.
- `reset-password`: changes the account password and revokes all its sessions,
  including sessions in other businesses. Verify the person's identity first.
- `revoke-member`: needs no password file; revokes that membership and its sessions.
  The final active owner cannot be revoked. API service keys are separate: revoke
  any affected service credentials independently.

Audit entries record the database principal and reason. Use individual operator
credentials if named operator attribution is required. There is no public signup,
self-service recovery, MFA or billing flow in this pilot release.

## Background work

Create a `jobs.process` service key for each pilot business using the existing
`scripts/create-api-key.mjs` operator tool. Configure `deploy/.env.worker` with the
separate `finos_worker` connection and its own password, then run Compose with
`--profile worker`. The scheduler invokes the bounded worker sequentially, logs
every sweep and backs off after failures. Duplicate the worker service with a
separate environment file for each additional business. Do not reuse keys across
tenants or share the worker role with the web application.

Live reminder delivery requires approved provider templates and credentials. IRN
and e-way issuance remain disabled pending verified provider integration. GST snapshots
are preparation artifacts, not filed returns.

## Backups, alerts and recovery

Install Node 22, PostgreSQL 16 client tools and restic on a backup host. Initialize
an encrypted off-site restic repository and preserve its password in a separate
recovery vault. Populate `/etc/finos/backup.env` from the example, create the restricted
`finos-backup` user and `/var/lib/finos-backup`, and place the release at `/opt/finos`.
Install the supplied systemd service/timer, then enable `finos-backup.timer`.

Run the service manually first. Success requires a nonempty database archive, a
successful `pg_restore --list`, a SHA-256 manifest, and successful off-site upload.
Local archives are intentionally retained; configure reviewed retention and disk
alerts. Schedule `restic check` and restore drills. A daily timer alone is not proof
of a 24-hour recovery point; alert when the last successful upload exceeds 26 hours.

Before accepting real records, restore an off-site archive to a fresh staging
database, verify its checksum, run the existing restore verification procedure,
compare accounting balances and sample invoices, and measure full service recovery.
Do not overwrite a live database. See OPERATIONS.md for the existing restore tools.

Configure the selected host's log collection and alert destination before launch:
- Health endpoint unavailable for two consecutive minutes.
- `api_internal_error`, `api_database_error`, `unhandled_request_error` spikes.
- `database_pool_error`, repeated unsuccessful `worker_sweep`, stopped jobs or
  oldest pending job beyond the agreed processing time.
- `offsite_backup_failed`, missing backup success, memory pressure and disk usage.

Logs deliberately omit request bodies, cookies, SQL text, passwords and raw error
messages. Do not enable proxy access logging of sensitive query strings. Connect
these events to an actual notification destination; writing JSON is not alert delivery.

For application rollback, stop workers, redeploy the retained prior image, verify
readiness and read-only reports, then resume workers. Only roll back to a version
compatible with the current schema. Do not reverse migrations blindly or erase
provider claims. For data corruption, stop writers and follow the restore runbook.

## External go-live evidence still required

- Host, database, DNS and HTTPS verified on the chosen infrastructure.
- Off-site upload, restore drill, retention and alert notifications demonstrated.
- Accountant approval of customer setup, posting scenarios and report balances.
- Realistic pilot data volume and concurrent-user capacity measured.
- Pilot consent/support process and data retention/export responsibilities agreed.

A passing local test suite is evidence for the implementation, not certification
of these external gates. Buying a final brand domain is not a prerequisite.
