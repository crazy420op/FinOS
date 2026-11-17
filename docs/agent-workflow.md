# Agent workflow and verification

`AGENTS.md` is the provider-neutral project guide. `CLAUDE.md` is the short working agreement. Read both from the package root before editing. This checkout does not include the historical `.claude` rules, settings, or verification skill; do not assume a Claude Stop hook is installed or active.

## Verification loop

Follow the [verification-loop approach](https://claude.com/resources/articles/building-verification-loops-in-claude-code-with-skills): define the observable result, run the narrowest relevant check, inspect its output, fix the cause, and rerun the failed check. Run the project gate after the final source change. A model review supplements executable evidence.

1. Record acceptance criteria and the applicable surfaces before editing.
2. Reproduce logic, state, and protocol bugs with a failing test; use before/after captures for visual defects. Browser checks use synthetic API fixtures and must not post real financial records.
3. Run focused checks while iterating. Keep one writer per file when using agents; use the provider and model authorized by the user.
4. Before pushing, run `npm run verify` from the package root. Add `--require-db` to require Docker for disposable PostgreSQL tests. Report failures and skips explicitly.
5. Use `npm run verify -- --build` for production builds. Stop your own dev server first; do not build into the same `.next` directory as an active server or terminate another session's process.
6. For UI changes, run `npm run test:ui` against a running local app with Microsoft Edge. `FINOS_TEST_URL` selects the server. Inspect actual browser behavior and captured evidence, including relevant console errors.
7. Record commands, exit codes, test counts, skipped checks, remaining limitations and the final source revision. Keep secrets, caches, raw local logs and generated build artifacts out of commits.

## Portable tooling

`scripts/verify.mjs` builds library workspaces and the worker, typechecks app and packages, lints, and runs tooling, root and package tests. It stops at the first failed stage and rejects unsupported options. It invokes npm's JavaScript entrypoint directly to avoid Windows shell quoting differences. `--ui` adds browser checks; it does not start a server. `--build` adds the production build.

Database integration suites create isolated disposable PostgreSQL Docker clusters and roles. Some suites support an explicit `FINOS_TEST_DATABASE_URL`; it must identify a disposable database. Never use the business database as a test target. A green command with skipped cases does not establish database coverage. Local checks do not establish remote CI status.

`scripts/claude-stop-check.mjs` is an available lightweight typecheck helper. Its behavior is tested by `scripts/agent-tools.test.mjs`, including a temporary failing TypeScript fixture and a passing fixture. The script's presence does not mean a host invokes it. It does not replace tests, builds, browser verification, or review.

## Handoff and publication

Review the actual final diff and preserve unrelated work. Before publishing, check documentation links, commands, connection claims and staged files. Give each reviewer an explicit scope and require reproducible findings. Use the existing PR when it remains open; a merged PR needs a follow-up. Report local verification separately from observed remote checks and approvals.
