# FinOS UI Progress

> REJECTED DESIGN RECORD. The user rejected this Bahi direction on 11 November 2026. Do not implement or resume it. Follow REDESIGN-RESET.md and COUNCIL-REDESIGN-REVIEW.md for the current work, which evolves the original UI.

## Delivery mode

Design artifacts are being created as responsive HTML files because a Claude Design canvas is not available in this environment.

## Current round

Round 5 complete: approved system rolled into the application.

## Round 1 options

- A: Ledger Pulse, `designs/round-1/a-ledger-pulse.html`
- B: Money Horizon, `designs/round-1/b-money-horizon.html`
- C: Bahi Command, `designs/round-1/c-bahi-command.html`

All three use the same five positions, primary action, workspace, period, and real content. JEV will rank the directions against the approved design brief before Round 2.

## Round 1 pick

C: Bahi Command. JEV ranked it first for its local personality, memorability, financial clarity, and fit with the modern-minimal brief. A and B remain preserved in Round 1.

## Round 2 options

- A: Hierarchy, `designs/round-2/a-hierarchy.html`
- B: Signature, `designs/round-2/b-signature.html`
- C: Craft, `designs/round-2/c-craft.html`

## Round 2 pick

B: Signature. JEV ranked the visible binding, folio, and action leaf first while preserving the five-position scan.

## Round 3 critique and fixes

JEV approved the complete fix bundle:

- Raised small utility type and strengthened focus treatment.
- Improved navigation labelling.
- Compacted mobile position rows so the action remains reachable without hiding consequences.
- Refined the binding and action-leaf details.
- Defined loading, empty, stale, read-only, lock, error, conflict, unknown-outcome, and provider states in the design system.

The approved Home is `designs/final/home.html`.

## Design system

- Guide: `design-system.md`
- Tokens: `designs/final/tokens.css`

## Round 5 rollout

- Approved Home: `designs/final/home.html`
- Real application shell: `src/app/page.tsx`, `src/components/Sidebar.tsx`, `src/components/Topbar.tsx`
- Real Home: `src/components/modules/Dashboard.tsx`
- Sign-in: `src/app/login/page.tsx`, `src/components/login-form.tsx`
- High-consequence operations: `src/components/modules/Operations.tsx`, `BankReconciliation.tsx`, `OpeningBalancesImport.tsx`
- System-wide primitives: Bahi tokens in `src/app/globals.css`; buttons, badges, cards, inputs, tables, tabs, dialogs, selects, status, empty states, KPI summaries, and section surfaces

Sales, Purchases, Inventory, Parties, Collections, Accounting, GST, Reports, and Settings retain their working module logic and inherit the locked Bahi system through shared primitives and semantic tokens. Partner Portal remains excluded.

## Validation

- TypeScript: passed
- Focused ESLint: passed
- Production build: passed
- Server tests: 122 passed
