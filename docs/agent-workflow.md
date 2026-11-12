# Agent workflow and verification

This implements the project-relevant parts of [Claude Code best practices](https://code.claude.com/docs/en/best-practices): concise context, scoped rules, repeatable procedures, executable checks and independent evidence-based review.

## What loads where

- CLAUDE.md contains the short shared working agreement; AGENTS.md retains the generated Next.js guidance and points other agents to that agreement.
- `.claude/rules/financial-code.md` and `interface-code.md` load for matching paths in Claude Code.
- `.claude/skills/finos-verify/SKILL.md` describes verification and handoff for this repository without copying a generic engineering handbook into every session.
- `.claude/settings.json` configures a single Stop hook. Personal settings and `CLAUDE.local.md` remain ignored. No model, provider, permission-mode, network or deployment settings are changed.

## Run the checks

From the package root, install with `npm ci`, then run `npm run verify`. The runner builds the four library workspaces and the worker first, typechecks app and packages, lints, and runs tooling, root and package tests. It stops on failure. It launches npm's JavaScript entrypoint directly, avoiding Windows `.cmd` and shell-quoting differences.

Use `npm run verify -- --build` to include the production build. `--ui` adds the fixture-isolated Playwright suite; start the local app first and install Microsoft Edge. `FINOS_TEST_URL` selects another local test server. Browser checks are deliberately not run on every Claude stop.

Database roundtrip tests require `FINOS_TEST_DATABASE_URL` pointing to a disposable PostgreSQL database. Without it, the existing database suite skips those cases: a successful verification command does not imply database integration coverage. CI retains its PostgreSQL-backed test job and now also runs tooling tests. Local workflow changes do not configure GitHub branch protection or prove remote CI passed.

## Claude Stop hook

The hook uses the documented Node exec form. The installed Claude Code is 2.1.287, so the newer `onFailure: block` field (introduced in 2.1.295) is deliberately omitted. It consumes the hook's JSON input, locates the package root from `cwd`, and runs the installed TypeScript compiler. This follows an active worktree instead of accidentally checking the main checkout. A failure, launch error or compiler timeout caught by the script returns exit code 2 and diagnostics on stderr. A successful check returns 0. Host-level hook launch/timeouts remain subject to this Claude version's behavior; this is not a security boundary.

Repeated stop attempts still check the current source; they are not bypassed merely because `stop_hook_active` is true. The compiler has a 90-second timeout inside the hook's 120-second budget; Claude Code's own repeated-block cap remains in control. This is a lightweight typecheck gate, not proof that tests, browser behavior, or review passed.

Claude enforces the hook only after it loads/trusts this project's settings. The current T3/Codex session does not execute Claude hooks. Use `/hooks` and `/context all` in Claude Code to inspect the loaded configuration. No claim is made that Claude's live host was exercised here; the script and failure/pass behavior are tested locally.

## Review and handoff

Keep independent tasks bounded and give each writer separate files. Review against the accepted behavior and actual final source; require reproducible correctness findings, not cosmetic score chasing. Record check commands, outcomes, skipped integration cases, remaining limitations, and the next incomplete step. Existing decisions and user authorization take precedence over generic workflow suggestions.

References: [hooks and exec-form arguments](https://code.claude.com/docs/en/hooks), [scoped project memory](https://code.claude.com/docs/en/memory), [skills](https://code.claude.com/docs/en/skills).

## Initial implementation validation

`npm run verify` passed: 149 root tests, 217 package tests and 6 tooling tests. Six database roundtrip cases were skipped without a disposable test database; lint retained 12 existing warnings in generated .zcode workflow files and reported no errors. `npm run build` passed. The Stop script passed against the current package and a temporary real TypeScript failure/fix fixture. Hook JSON parsed, intended shared files are not ignored, personal settings remain ignored, and the skill passed the bundled quick validator using an isolated uv environment for its PyYAML dependency. No runtime/project dependency was added for validation. These are local results, not remote CI or live Claude-host results. Changes remain uncommitted.

An independent Antigravity review approved the bounded setup with no concrete defects and independently reran all six tooling tests. A prior OpenCode review was interrupted without findings; no approval is claimed for that attempt.

### Direct verification follow-up

At the user's request, the primary agent reran `npm run verify -- --build` itself: exit 0, 149 root + 217 package + 6 tooling tests passed, six database roundtrip cases skipped, and production build succeeded. Lint still reported only the 12 existing generated-workflow warnings.

The exact command and arguments from settings.json were also executed as a real child process with JSON stdin, from a separate temporary package path containing spaces. A real TypeScript error produced exit 2 and TS2322 diagnostics; corrected source produced exit 0; malformed hook JSON produced exit 2. The verification CLI rejected an unknown --skip-tests flag with exit 1. Git-ignore and whitespace checks passed. `claude doctor` reported no installation issues for 2.1.287. These checks did not run a model conversation or prove a Stop event inside a live Claude session; that remaining host-level limit is unchanged. No commits or financial writes were made.

## Latest codebase audit checkpoint

The [11 November audit](review/codebase-audit-2026-11-11.md) supersedes the earlier test counts: 425 unit/package/database/tooling tests passed with zero skips using a dedicated disposable PostgreSQL container, plus nine fixture-isolated Edge tests. Production build, typechecks and lint passed; twelve generated-workflow lint warnings remain. The temporary database was removed after verification, and the existing business database was untouched. Normal local runs still require a dedicated `FINOS_TEST_DATABASE_URL` to execute the eight database integration cases.
