# Browser verification — 11 November 2026

Authenticated localhost preview, isolated browser session, seeded owner account. No financial transactions were submitted. Changes remain uncommitted.

## Verified behavior

- Visited Dashboard, Sales, Purchases, Inventory, Parties, Collections, Accounting, GST, Reports, Operations and Settings at 320px. Lazy-loaded modules rendered.
- Fixed document overflow caused by Sales header controls, Accounting tabs, Dashboard reference strings, and Opening Balances action rows. Dense tables retain their own horizontal scrolling.
- After asynchronous Operations data loaded, its recorded-opening action row revealed a second overflow; wrapping that row fixed it. Final Operations document widths: 305/320, 753/768, 1009/1024 and 1425/1440 (document/viewport; scrollbar accounts for 15px).
- Compact KPI values fit at 320px; icons are reserved for wider cards. Search field text truncates instead of wrapping.
- New menu opens the invoice dialog across module navigation. At 320px the dialog is 304px wide with vertically scrollable content. Escape closes it; programmatic dialogs fall back to the focusable main landmark if the launching item has unmounted.
- Mobile navigation opens and closes; after the close animation, focus returns to the Toggle menu button. Command palette opens with its search input focused. Dark theme switches successfully.
- Visible button-name inspection found no unnamed buttons in the inspected Operations view across the tested widths.

## Checks on final code

### Automated browser regression coverage

Added Playwright with four real Edge browser checks, all passing (8.5 seconds): mobile drawer focus trapping/return; cross-module invoice dialog close focus and destination; failed period-service description and retained selectable period; Accounting mobile document containment and End-key access to the last tab. Tests use deterministic seed responses at the API boundary, a fixed clock, an isolated context and a synthetic session marker. Every non-GET API call is blocked. They do not validate authentication or backend financial posting.

Run a local app server first, then `npm run test:ui` (Microsoft Edge installed). `FINOS_TEST_URL` can select a different local server. The suite does not start or stop the developer's server. Generated browser output is ignored by git.

The initial run caught two test assumptions: background headings are absent from the accessible tree while a modal is open, and the selected period defaults to the current month. Assertions now check the destination after closing and fix the test clock. Product assertions were retained.

Dependency review: the lockfile adds only Playwright's three packages. npm audit reports 14 existing findings in other dependencies; none names Playwright. Dependency-wide upgrades are outside this UI verification change.

TypeScript and focused ESLint pass. Production build passes. Server tests: 122/122 pass. git diff --check passes (line-ending advisory only).

## Limits

Council follow-up: widened the desktop period control to 190px. Live 1280px check reports a 190px control and a 1265px document width, with no document overflow. Focused toolbar ESLint passes.

Review adjudication: ActionItem already uses a shrink-0 icon wrapper; the dialog already excludes document.body and falls back to main, confirmed by the browser checks. The emerald accent is intentional and matches the requested neutral/emerald direction. TabsList has native overflow scrolling and does not use scroll-slim; the claimed hidden scrollbar is absent. Do not add whitespace-nowrap to currency values: it would reintroduce overflow for sufficiently large values. Visible wrapping preserves the full number.

Earlier preview diagnostics showed no observed console warnings/errors. Final snapshot diagnostics timed out repeatedly, so a complete final console/network audit is not claimed. Live visual checks and DOM geometry succeeded. This is not a full WCAG conformance audit, performance benchmark, or test of every role, provider failure and financial posting path.
