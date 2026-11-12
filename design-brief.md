# FinOS Design Brief

> REJECTED DESIGN RECORD. The user rejected this Bahi direction on 11 November 2026. Do not implement or resume it. Follow REDESIGN-RESET.md and COUNCIL-REDESIGN-REVIEW.md for the current work, which evolves the original UI.

## Purpose

Create a new visual and interaction system for FinOS around the approved Pure Money Command Center UX. The design must feel modern, minimal, warm, pragmatic, locally familiar, and quietly distinct without looking like a generic admin template or playful consumer-finance app.

This brief is the handoff from UX structure to Phase 3 visual exploration. It does not select final colors, typography, component styling, or illustration.

## Product model

FinOS is a financial operating system for Indian small businesses. Its interface begins with financial position and leads to safe action.

The governing sequence is:

**Business position -> financial consequence -> next safe action -> fast capture**

Home contains exactly five fixed positions:

1. Cash and bank
2. Receivables
3. Payables
4. Stock value
5. GST and tax position

It also contains one role-scoped next safe action with a reason and a compact fast-capture path. It is not configurable and must not grow into a chart wall.

## Primary user and context

The primary user is an Indian GST-registered owner-operator. They move between counter work, collections, purchases, inventory decisions, and compliance. They may use English, Hindi, or both. Phone use is common for capture and lookup. Desktop is important for tables, reconciliation, reports, migration, settings, and period close.

Secondary roles are ACCOUNTANT, STAFF, and SUPPORT. The same component system must express their different authority without dead controls.

## Design goals

- Make a valid repeat-invoice draft possible in under 30 seconds.
- Make workspace, period, financial amount, state, and authority clear before commit.
- Keep partial, unmatched, failed, locked, simulated, and unallocated states visible.
- Support a 360-pixel viewport without hiding required information.
- Support dense desktop work without turning every row into a card.
- Meet WCAG 2.2 AA and keyboard requirements.
- Support English and Hindi expansion.
- Preserve dark and light themes, print behavior, and existing valid shortcuts.

## Personality

### Should feel

- Calm under financial pressure
- Direct without being cold
- Familiar to an Indian business owner without copying paper-accounting software
- Precise around amounts and consequences
- Characterful through rhythm, language, and crafted details rather than decoration

### Must not feel

- Like a generic analytics dashboard
- Like a consumer payments wallet
- Formal for the sake of formality
- Decorative at the expense of scan speed
- Artificially friendly during errors or compliance work
- As if simulated or unconfigured integrations are live

## Information hierarchy

### Global context

Workspace, GSTIN, role, selected period, and lock state form the application context. They must remain discoverable across all modules and precede high-consequence actions.

### Home

Order content as follows:

1. Workspace and period context
2. Five financial positions
3. Consequence or attention statement
4. One next safe action with reason
5. Fast capture
6. Restrained source links or recent activity

The five positions must share one visual grammar. The next action must read as a decision, not an advertisement. Fast capture must remain available without competing with the promoted action.

### Module screens

Each screen has one primary action derived from permission and record state. Secondary actions remain available without equal visual weight. Dense screens prioritize columns, totals, filters, status, and source evidence.

### Detail and entry screens

Entry screens state the consequence before posting. Detail screens separate business document content, money allocation, ledger evidence, provider state, and audit context without duplicating the same action in multiple regions.

## Navigation model

- Overview: Home
- Commerce: Sales, Purchases, Inventory, Parties
- Money: Collections
- Books: Accounting, GST, Reports
- Operate: Operations, Settings

Desktop uses persistent navigation. Mobile uses the same hierarchy in a drawer. Navigation and command-palette contents are permission-filtered.

Global controls include workspace, period, search or command palette, language, theme, Copilot, and the user menu. Contextual tabs belong to the active module.

## Role expression

### OWNER

Receives operational and administrative actions, including period management and workspace settings.

### ACCOUNTANT

Receives posting, reconciliation, reporting, GST preparation, import, and audit actions. Settings management and period close or reopen remain absent.

### STAFF

Receives drafting, collection, allocation, party, and permitted settings behavior. Posting actions are replaced by clear handoff state, not disabled controls.

### SUPPORT

Receives read-only surfaces and supported exports. The interface names the responsible role when action is required.

## Key screen contracts

### Home

Primary action: the role-scoped next safe action. Fallback: the most frequent permitted capture action.

Key information: exact five positions, workspace, role, period, lock, reason for the promoted action, and last successful sync when available.

Critical states: loading, empty workspace, ready, stale or failed load, closed period, read-only, missing prerequisite, and no pending action.

### Invoice entry

Primary action: Save draft for a draft-only actor; Post invoice only after a valid draft and with posting authority.

Key information: customer, place of supply, items, quantity, price, tax split, stock effect, total, period, authority, and errors.

Critical states: dirty, validating, draft saved, insufficient stock, invalid GST data, locked period, submitting, unknown outcome, and conflict.

### Receipt and allocation

Primary action: Save receipt or Allocate, based on stage.

Key information: payer, amount, method, eligible documents, allocated total, unallocated balance, advance state, and validation.

Critical states: unallocated, partial, allocated, advance, over-allocation, duplicate, provider pending or failed, and conflict.

### Invoice or bill detail

Primary action: Record receipt or Record payment when permitted and still outstanding.

Key information: document total, paid, remaining, posting state, tax, source lines, allocations, journal evidence, provider state, and audit context.

Posted content is not edited in place. Correction actions must name their reversal, credit, return, or adjustment effect.

### Bank reconciliation

Primary action: Accept suggestion for the selected statement row.

Key information: statement balance, book balance, difference, row description, date, amount, suggestion evidence, target record, and state.

Dense comparison must remain a table on desktop. Mobile can use a focused row review, but it must preserve amount, evidence, and action meaning.

### Opening balances

Primary action: Validate, Continue, or Commit according to stage.

Key information: trial-balance totals, receivable control, payable control, stock value, row errors, and commit consequence.

Commit must feel final and audited. Validation may repeat without implying that anything was posted.

### GST

Primary action: Create snapshot, Mark reviewed, or Export, depending on state.

Key information: period, CGST, SGST, IGST, taxable values, input and output tax, exceptions, snapshot identity, reviewer, and provider availability.

Use `Prepared, not filed` where appropriate.

### Period management

Primary action: Close period or Reopen period for OWNER.

Key information: period, open or closed state, blockers, reason, actor, time, and consequences.

Read and export remain available where permitted. Posting controls across the app must reflect the same lock.

## Interaction rules

### One primary action

Every screen or bounded flow has one primary action for the active role and state. A menu may contain lower-frequency operations, but it must not conceal the normal next step.

### Consequence preview

Before posting, allocating, closing, reviewing, committing opening balances, or issuing a correction, state what will change. Use amounts and business language first; expose accounting detail as supporting evidence.

### Draft versus server truth

Label drafts and locally retained form values clearly. Never style them as posted records. After a server response, refresh authoritative totals and states from the server.

### Form recovery

On network error, session expiry, 409, or 428, preserve entered values. State whether the server accepted anything. Provide a single safe recovery action and keep copy or discard as secondary choices.

### Idempotent retry

Disable repeated submission while a request is in flight. Reuse a stable idempotency key while an outcome is unknown. Do not invite the user to create another record merely because a response timed out.

### Permission behavior

Hide unavailable mutation controls. When the broader process matters, replace the control with a concise responsibility statement such as `Waiting for owner or accountant to post`.

### Provider honesty

Use distinct states for configured, unconfigured, simulated, pending, succeeded, failed, timed out, and rejected. Pair an unavailable provider with the supported manual fallback.

### Source-native exceptions

An overdue invoice remains an invoice, an unmatched row remains a bank row, and an unallocated receipt remains a receipt. Home can link to them but does not duplicate their workflow.

## Content system

### Voice

- Short and specific
- Familiar business language
- Consequence before jargon
- Calm during failure
- No celebration for routine accounting actions

### Action labels

Use verb and object labels such as:

- Save draft
- Post invoice
- Record receipt
- Allocate ₹5,000
- Issue credit note
- Exclude row
- Create GST snapshot
- Mark reviewed
- Close period
- Reopen period

### State copy examples

- `₹4,800 remains unpaid on INV-214.`
- `₹1,000 is unallocated. Keep it as an advance or allocate it later.`
- `August 2026 is closed. You can view and export, but you cannot post.`
- `Saved as draft. Owner or accountant can post it.`
- `Prepared, not filed. Download the JSON for portal submission.`
- `We do not know whether the request completed. Check the record before retrying.`

### Localization

Final English and Hindi copy requires a reviewed glossary. Allow for Hindi expansion in labels, table headers, status text, and confirmation content. Do not mix untranslated system states within one locale.

## Responsive behavior

### 360-pixel core

- Preserve workspace, period, amount, state, and primary action.
- Keep the five Home positions in the same information order.
- Use focused detail disclosure rather than hiding consequences.
- Keep forms single-column where possible.
- Use bottom action placement only when it does not cover errors or totals.
- Convert dense tables into focused row review or horizontally scrollable data only when semantics remain intact.

### Desktop

- Use width for comparison, evidence, filters, and simultaneous context.
- Keep reconciliation, reports, imports, and audit as dense data tools.
- Do not inflate simple forms merely to fill space.

### Print

Printed invoices and reports must remove navigation and interaction chrome, retain legal and financial content, preserve page breaks, and avoid dark-theme backgrounds.

## Accessibility

- Meet WCAG 2.2 AA contrast and interaction requirements.
- Provide visible focus and logical focus order.
- Support keyboard access to navigation, command palette, tables, dialogs, and primary actions.
- Do not communicate status only by color.
- Announce save, error, conflict, lock, and provider outcomes.
- Associate field errors with inputs.
- Keep dialog focus trapped and return it to the invoking control.
- Provide text alternatives for any non-text financial visualization.
- Preserve meaning at 200 percent zoom and on small screens.
- Review shortcuts for browser, operating-system, and assistive-technology conflicts.

## Component families Phase 3 must cover

- Application shell and permission-filtered navigation
- Workspace and period context controls
- Five-position Home summary
- Next-safe-action block
- Fast-capture launcher
- Page and module headers
- Status and provider-state indicators
- Amount, delta, debit, and credit presentation
- Data table, filters, pagination, and focused mobile row
- Entry forms, line items, allocation controls, and validation
- Detail sections for document, money, ledger, provider, and audit evidence
- Confirmation, conflict, session, and permission dialogs
- Empty, loading, stale, locked, read-only, and failed states
- Command palette and shortcut reference
- Copilot explanation panel
- Print-only document and report treatment

## Capability boundaries

Do not design production-ready controls for:

- Live GST filing when no provider is configured
- Live IRN behavior beyond the current contract
- Offline posting or background mutation
- Team invitation or membership administration
- Account deletion or statutory erasure
- Cross-workspace Partner Portal access
- Manual journal creation, item creation, party creation, account creation, or location creation where the current product does not provide a complete working flow
- Autonomous AI posting, review, allocation, or period actions

## Phase 3 questions

The rule-of-three exploration should answer:

1. How can five positions feel like one coherent financial instrument without becoming five generic KPI cards?
2. How can the promoted action have personality without reading like advertising?
3. How can financial density remain calm on desktop and legible at 360 pixels?
4. How can Indian familiarity appear through language, rhythm, and detail without visual cliché?
5. How should light and dark themes preserve seriousness, warmth, and print compatibility?
6. How can status, lock, provider, and permission states remain distinct without badge overload?

## Phase 3 success test

A visual direction is successful when a user can identify the active business and period, read the five positions, understand the next action and its reason, start a repeat invoice, and distinguish draft, posted, partial, locked, and unavailable states without explanation from the designer.
