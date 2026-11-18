# Provider activation

The owner confirmed on 13 November 2026 that no NIC/GSP account is available.
The application can be used for bookkeeping, inventory, GST preparation and
local AI navigation without one. It cannot issue live IRNs or e-way bills yet.

## Current availability

| Feature | Available now | Required for external/live use |
| --- | --- | --- |
| AI navigation and read-only explanations | Local resolver and authorized reports | Optional OpenAI-compatible model endpoint |
| Multi-godown inventory | Stock, batches, quarantine, reservations, transfers | No external provider |
| IRN generation | Durable claims, reconciliation contract, isolated integration tests; development simulation | Verified NIC/GSP protocol, account and sandbox acceptance |
| E-way bills | Integration-package contracts and tested adapters/simulator | Verified provider plus application lifecycle APIs, persistence and screens |

Settings → Compliance shows deployment connection status. Configured AI
credentials are not a connectivity test. Live GST remains unavailable even if
a database provider configuration row is marked ACTIVE: there is no verified
live adapter factory in this release.

## Optional external AI

Set `COPILOT_BASE_URL`, `COPILOT_API_KEY` and `COPILOT_MODEL` in the server
environment, then restart the app. Use the provider's documented
OpenAI-compatible base URL. `COPILOT_TIMEOUT_MS` defaults to 3500 ms; supported
values are greater than zero and at most 15000 ms. Never expose the key through
`NEXT_PUBLIC_*`, commit it, or enter it in an invoice or chat message.

Remote routing is also hard-off unless `FINOS_COPILOT_PROVIDER_ENABLED=true` and
the session role is `OWNER`. The merchant assistant never calls it. Leave the flag
false for the pilot.

The assistant sends redacted navigation input and bounded context, validates
the closed action catalog and permissions, and falls back to local routing on
errors. It cannot post, delete, approve or otherwise write accounting records.
Leaving all `COPILOT_*` values empty is a supported deployment configuration.

## Live IRN and e-way onboarding

1. Obtain sandbox access to direct NIC or a named GSP. Obtain the account's
   API documentation, authentication/encryption requirements, test GSTINs,
   approved hosts, IP requirements and production approval process.
2. Implement that specific protocol behind the existing integration contracts.
   The generic GSP HTTP adapter is a foundation, not a vendor-certified adapter.
   Map real seller/buyer addresses, document amounts and transport details;
   do not substitute demo data for required fields.
3. Provision credentials securely on the server. Verify encryption and key
   rotation before connecting stored encrypted provider credentials. No live
   credentials form or automatic account registration is implemented.
4. Prove sandbox generation, status lookup by legal document identity,
   duplicate handling, cancellation and uncertain-outcome reconciliation.
   Preserve committed claims before external writes and avoid blind retries.
5. Complete e-way application lifecycle routes, environment-scoped persistence
   and UI against the verified provider protocol. Existing simulator validity
   rules must not be treated as current statutory rules.
6. Enable production only after provider approval and end-to-end acceptance.
   Keep development simulation separate from legal artifacts and PDF output.

No subscription purchase, account registration, production deployment or live
statutory submission is performed by this release.

## Release and recovery

Back up the business database before `npm run db:migrate`; migration 024
isolates unverified legacy IRNs from new live artifacts. Do not edit already
applied migrations or remove unresolved claims to force a resend. Stop provider
dispatch during an incident, preserve claims and audit records, and reconcile
against the provider before generating another document.

Verification uses `npm run verify -- --require-db --build`. Browser fixtures
run with `npm run test:ui` against the local app and do not post to your business
database. They complement the actual disposable-PostgreSQL tests.
