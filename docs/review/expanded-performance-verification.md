# Expanded performance verification

Verified the party-balance selector and MemoryStore transaction redesign on 2026-11-14.

- `npm run verify -- --require-db --build`: exit 0. Package builds, app/package typechecks, lint, 10 tooling tests, 496 server tests, and 296 package tests passed. The PostgreSQL integration suites executed; no skips were reported by these suites. The standalone Next.js production build succeeded.
- Full transcript is retained locally at `evidence/final-expanded-verification.log`; generated logs are not included in the PR.
- Independent MemoryStore review found `getDefaultLocation()` returned a shared record. Regression cases for both default/fallback paths failed before the fix. Cloning the selected location fixed both; the full domain suite then passed 70 tests and domain typecheck passed.
- Browser evidence: `browser-verification-current.md`. Edge suite passed 35 tests, including two party-balance cases, with no skips. The owned development server was stopped. These fixture-driven browser checks ran before the final package rebuild; they validate UI state wiring, while the gate above validates the current domain/build integration.
- Browser limitations: existing fixed-clock hydration/script warnings were observed and documented. This report does not claim their resolution.

Decision transport final verification passed: with `OPENCODE_DECISION_LIVE=1`, `python -X utf8 -m unittest discover scripts/decision` exited 0 with 52 tests and no skips, including the real d3 request and privacy assertions. The adapter uses a loopback-only HTTP request body, disables redirects/proxies, spawns no child process, and has no insecure CLI fallback. The CLI reads the request from stdin or a file, never a literal payload argument. Local credentials remain in HTTP authorization headers, not command arguments. Live synthetic response evidence is recorded in `decision-transport-live-2026-11-14.json`.

This fixes local command-argument exposure. The local service still forwards input to the configured decision provider, so external-provider data minimization and redaction remain applicable.

No commit, push, deployment, or business-database mutation was performed for this verification.
