# Production readiness

Authorized scope: implement repository hardening and verify a deployable release.
Default launch assumption: supervised, invite-only pilot until the owner chooses otherwise.
Do not claim production activation without hosting, restore, monitoring and accountant acceptance evidence.

## Architecture
- Retain the modular monolith, PostgreSQL transactions, tenant roles and bounded worker.
- Fail startup on unsafe runtime roles; preserve the intentionally cross-tenant identity role but forbid ledger access.
- Build one immutable container image, with separate web and scheduled worker commands.
- Keep external statutory issuance disabled until a verified provider passes acceptance.
- Use structured metadata-only error logs; never log request bodies, cookies or database URLs.

## Order and acceptance
1. Baseline: run required-DB verification and dependency audit; preserve existing untracked files.
2. Runtime: test unsafe configuration/role rejection, bounded database waits and readiness failures.
3. Capacity: bound resident workspace cache and test eviction without loss of persisted state.
4. Deployment: build non-root container, provide worker scheduling and HTTPS deployment configuration.
5. Release: exercise real HTTP/database posting in an isolated disposable environment; make CI enforce it.
6. Operations: supply backup scheduling, recovery/rollback and launch gates with honest evidence.

External gates: hosting/domain selection, secrets, off-site backup destination, monitoring destination,
accountant sign-off, real provider account/protocol and sandbox approval. Public signup additionally
requires a complete customer identity lifecycle and commercial/privacy processes.

Verification: focused regression tests after each slice, then required-DB full verification, image build,
isolated production HTTP smoke and current dependency audit. No real financial records are test targets.

A separate planning proposal is retained in [safe AI assistance](../docs/proposals/safe-ai-assistance-plan.md). It does not replace these production-readiness records.
