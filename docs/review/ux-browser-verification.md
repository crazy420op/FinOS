# UX readability and chart verification

Scope: existing compact FinOS interface, shared typography/contrast, responsive header/cards, Dashboard and Reports charts. No ledger, API or database contract changes.

## Acceptance checks

- Dashboard fits 1440px, 390px and 320px in light and dark themes after layout settles.
- Currency axes are abbreviated; tooltips and expandable native data tables retain paise.
- Keyboard users can expand chart data. Series use solid/dashed/dotted patterns.
- Empty charts explain the absence of data. Report loading and failed reads do not claim zero activity or settled balances; retry recovers.
- Synthetic fractional and sub-rupee fixtures remain visible, including 2,812.50 and 0.01 rupees.

## Evidence and provenance

The original `ux-before-*` files are NOT reliable before evidence: at least one already contains updated currency axes, dashed collections, and tax summaries. They are retained locally but excluded from before/after claims. The original mobile overflow readings were sampled immediately after resizing and do not establish a stable baseline defect. Current tests assert settled document widths instead.

The original report also incorrectly claimed the aging tooltip lacked rupee formatting; that tooltip already formatted currency. New axis formatting, accessible tables, and other tooltips are separate improvements.

Current synthetic captures use `docs/review/evidence/ux-after-*`. Real API calls are intercepted and no financial records are posted. The fixed browser clock can cause the existing development hydration warning; this is not a full accessibility or console-error audit.

## Commands and outcomes

- `npx tsc --noEmit`: exit 0 after resumed work.
- Initial focused UX run: 4 passed, 2 failed because summary locators also counted hidden data-table values. Corrected locators to visible summaries; exact table assertions retained.
- Full browser run: 40/41 passed, one legacy palette check failed because its empty fixture no longer renders legends. Added a synthetic receipt to that specific fixture; targeted palette rerun passed (1/1, exit 0). All 41 cases therefore pass across the full run and corrected targeted rerun, including all six new UX cases. `ux-final-browser.log` retains the original failure honestly.
- `npm run lint`: exit 0.
- `git diff --check -- src e2e`: exit 0.
- Docker-required gate initially stopped at preflight because Docker was down after the restart. Started installed Docker Desktop; engine 29.9.3 responded. Final rerun `npm run verify -- --require-db --build` exited 0. Root: 496 tests; domain: 70; contracts: 3; database: 69; integrations: 154; tooling: 10. No skipped tests. Package builds, typechecks, lint and standalone production build passed. Transcript: `docs/review/evidence/ux-final-verify.log`.

Reproduce browser tests with `FINOS_TEST_URL=http://localhost:3100` and `npm run test:ui -- --reporter=line` against a running local app. Captures/logs are local generated evidence, not production data.

## Final state

The owned dev server was stopped before the production build; port 3100 has no listener. No commits, pushes, deployments or business database mutations were performed for this UX slice. The prior performance PR is unchanged.

## Hydration follow-up

Initial period state is deterministic across SSR and hydration; the first workspace snapshot adopts the tenant accounting period unless the user has selected one. Later refreshes preserve the selection. The theme initialization script stays executable in server HTML and uses Next's documented client data-block pattern to avoid React's client-script warning.

Two browser regressions capture hydration console/page errors, freeze the browser clock independently of the server, exercise the loaded tenant period, and verify a dark-theme hard reload. Both passed. The full 43-case browser run passed 42 cases; a legacy toast selector failed because its message is also announced in a live region. Anchoring the visible message resolved it; the targeted rerun passed. All 43 cases pass across those runs. Chart hovering now targets plotted data coordinates rather than an optional auto-selected axis tick.

The original full gate/build results above predate this follow-up. Current final gate and isolated build results are recorded below when complete. The user-owned dev server on port3000 was used for fixture-only browser tests and left running; a separate source copy was built to avoid writing its .next directory. No generated captures or raw logs are included in the PR.

Final current-source verification: `npm run verify -- --require-db` exited 0 (802 tests, no skips; build/typecheck/lint/tooling/root/package gates passed). Isolated `next build --webpack` and standalone postbuild both exited 0; final wrapper log printing alone hit Windows cp1252 Unicode output, after successful build. Turbopack isolation attempt was rejected by its external node_modules junction restriction; webpack fallback passed.
