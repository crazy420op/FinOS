# Pilot production preparation — 13 November 2026

Scope selected by the owner: invite-only pilot; prepare deployment files because
hosting is not selected. Prepared domain: pilot.nomadictech.space. No DNS change,
deployment, live statutory submission, customer-data mutation, commit or push.

## Implementation

- Non-root Node 22 image, Caddy HTTPS configuration, separate web/worker environments,
  bounded scheduled worker and off-site backup service/timer templates.
- Explicit runtime configuration and production startup checks. Restricted accounting
  role required; privileged memberships, table ownership and disabled ledger RLS are
  rejected. Identity retains intentional cross-tenant authentication access but cannot
  access the journals. Readiness verifies both database connections/roles.
- Connection/statement time limits, idle pool error handling, bounded tenant cache,
  metadata-only server error events, no-store API responses and same-origin browser API
  policy. Configured public origin supports HTTPS termination without trusting forwarded
  origin headers.
- Transactional operator onboarding with no demo transactions, optional explicitly supplied
  catalogue/tax rules, new-user invitation, password reset with session revocation, member
  revocation, last-owner protection and audit records.
- Production release harness creates an isolated PostgreSQL cluster, migrates it, starts
  the real production server, checks financial HTTP flows, tenant access, onboarding and
  rollback, posts an invoice through the browser, and runs the existing browser regressions.
  CI includes this harness, the dependency audit, container build and image acceptance.

## Verification completed

- Required-database verification: 475 server/application tests; 58 domain; 3 contracts;
  69 database; 154 integrations. Total 759, no skipped tests in that run.
- Tooling: 10 passing tests. Root/package typechecks, ESLint and production build passed.
- Release harness against the local production server: all 6 tests passed, including the
  nested browser regression suite. The development simulation regression now explicitly
  verifies that production hides simulation controls instead of expecting a dev-only button.
- Production dependency audit: zero known vulnerabilities at verification time.
- Docker image built successfully. Runtime UID is 1000. Onboarding/startup/runtime-safety
  file hashes match the checkout. No root .env, standalone .env or deployment secret file
  exists at the checked image locations. Build context excludes nested environment files,
  local node_modules, deployment configuration and backup archives.
- Docker Compose and Caddy configuration validation passed. Backup/worker wrapper syntax
  checks passed; backup service activation and off-site delivery require real infrastructure.
- Image acceptance run: all 6 release tests passed against `finos:pilot-candidate`,
  including real browser invoice posting and the existing browser regressions.
  Image ID: `sha256:750a659939aa62f92bd4a45aed8aac645e04d03eb18ecf7cb6e8c463aeae604d`.
  The container reported healthy during acceptance; the harness cleaned up its
  disposable web/database containers and test network after completion.

## Review and limitations

Review found and fixed a test-harness environment type error, the dev-only browser test
assumption, privileged role membership escalation, and nested local dependency directories
entering the Docker context. Existing unrelated untracked review/routing files were preserved.

This work does not certify a production environment. Before real customer use, select
hosting/PostgreSQL, provision credentials, verify HTTPS, connect log alerts, demonstrate
off-site backup/restore and rollback, measure capacity with representative data, and obtain
accountant acceptance. Initial pilot remains single-web-instance because login throttling is
process-local. Cache bounds limit tenant count, not one tenant's historical data size.
Self-service signup/recovery, MFA and billing are not included. Live IRN/e-way issuance still
requires a verified provider and sandbox acceptance. See ../PILOT-DEPLOYMENT.md for procedures.
