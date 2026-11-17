# FinOS working agreement

Read AGENTS.md for the full provider-neutral agent guide, including the installed Next.js documentation requirement. Work from this package directory, not its parent workspace.

## Commands

- Install: `npm ci` (Node 22).
- Full local checks: `npm run verify` (builds packages, typechecks, lints, runs root/package/tooling tests).
- One root test: `npx vitest run src/lib/commandClient.test.ts`.
- One domain test: `npm test -w @finos/domain -- test/ledger.test.ts`.
- Typecheck only: `npm run typecheck`; after package changes, build packages first with `npm run build:packages`.
- Browser regression checks: `npm run test:ui`; requires a running local app and Microsoft Edge. These use isolated API fixtures, not real financial posting.
- Production check: `npm run build`. `npm run verify -- --build` includes this after the other checks.
- Add `--require-db` to `npm run verify --` to fail before checks when Docker is unavailable.
- Database integration tests create disposable PostgreSQL Docker clusters and temporary roles; they do not use the business database. Report skipped integration tests explicitly.

## Decisions that must survive sessions

- Build on the original compact, fully labeled FinOS interface. The Bahi/dock/paper redesign was rejected; old design artifacts are historical. See docs/history/REDESIGN-RESET.md and docs/history/PALETTE-DECISION.md when changing presentation.
- Preserve existing uncommitted work. Commit, push, deploy, and real financial mutations require authorization from the current user request/session.
- JEV's supplied local engine is a deterministic mock. Its scores are not evidence of model capability, visual quality, or safety.
- Prefer bounded independent review tasks, with one writer per file. Delegate model selection follows the user's provider preferences; do not substitute providers silently.
- Reproduce bugs before fixing them. Report exact checks and limits, not unverified claims of completion. A reviewer score is an opinion, never a substitute for tests.
- Keep task handoffs short: accepted scope, changed files, check outcomes, remaining work. Load only the relevant source and current decision records.

For repeatable verification and handoff steps, use `docs/agent-workflow.md` and the portable `npm run verify` command. This checkout does not include the historical `.claude/skills/finos-verify/SKILL.md` package.
