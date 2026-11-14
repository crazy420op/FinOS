# Browser verification — 2026-11-14

## Results

- Focused party-balance E2E: 2 passed.
- Full Playwright UI suite: 35 passed, 0 failed, 0 skipped (1.4 minutes).
- Browser: Microsoft Edge on Windows. The party-balance tests recorded no page exceptions or console errors.
- All test API calls were intercepted with synthetic fixtures. No database or real financial mutation was used. The mounted-refresh case intercepts a fake invoice request and the subsequent workspace refresh to exercise the app's existing recovery control.

Screenshots and traces are retained locally under `docs/review/evidence/party-balances/`; generated browser artifacts are not included in the PR.

## Reproduction

From the package root, with Node 22, npm dependencies, Microsoft Edge, and an unused local port:

```powershell
node .\node_modules\next\dist\bin\next dev -p 3100
```

This invokes the installed Next CLI directly, so it does not run `predev` or rebuild workspace packages while another agent is editing them. In a second PowerShell session:

```powershell
$env:FINOS_TEST_URL = 'http://localhost:3100'
npm run test:ui -- e2e/party-balances-regression.spec.ts --trace on
npm run test:ui -- --trace on
```

The full suite uses the same mocked API fixtures and requires no database. The development server may load `.env`; do not print or copy its values. Stop only the server process started for this run before any integrated build.

## Limits and observations

The dev server was started without `npm run build:packages`, so workspace package output may predate concurrent domain source edits. These browser tests validate UI wiring with mocked workspace snapshots; the integrated build and domain tests remain separate gates.

Next dev logged hydration mismatch warnings in existing fixed-clock browser cases: server markup showed “November 2026” while the frozen client showed “October 2026” in the Sidebar period label. It also logged a script-tag-in-React warning. The suite still passed; the party-balance page listeners observed no console or uncaught errors. The owned dev server was stopped after verification, leaving `.next` free for the integrated build.
