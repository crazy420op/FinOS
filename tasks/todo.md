# Production readiness tasks

- [x] Baseline verification and dependency audit.
- [x] Runtime configuration and database privilege checks; rejection tests.
- [x] Bounded database waits and workspace cache; regression tests.
- [x] Non-root deployment image and scheduled worker configuration; build verification.
- [x] Real production HTTP/database release smoke in disposable infrastructure; CI gate.
- [x] Structured error reporting, readiness and operations runbook.
- [x] Final full verification and review; record external launch gates separately.

Evidence: docs/review/pilot-production-readiness-2026-11-13.md.
Hosting, DNS activation, off-site backup/restore, alert delivery and accountant
acceptance remain external go-live gates; see docs/PILOT-DEPLOYMENT.md.

Checkpoints: verify runtime changes before packaging; verify packaging before final release checks.

A separate planning proposal is retained in [safe AI assistance](../docs/proposals/safe-ai-assistance-todo.md). It does not replace these production-readiness records.
