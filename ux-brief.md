# FinOS UX Brief

> REJECTED DESIGN RECORD. The user rejected this Bahi direction on 11 November 2026. Do not implement or resume it. Follow REDESIGN-RESET.md and COUNCIL-REDESIGN-REVIEW.md for the current work, which evolves the original UI.

## Phase 2 outcome

FinOS will use a **Pure Money Command Center** model. The product opens with the business position, explains the financial consequence, promotes one safe next action for the active role, and keeps fast capture within reach.

The governing sequence is:

**Business position -> financial consequence -> next safe action -> fast capture**

This brief defines structure, flow, content, states, and interaction behavior. It does not define color, type, illustration, spacing, or final visual composition. Those decisions belong to Phase 3.

## Inputs and decision method

This brief uses the signed requirements, source-derived role and lifecycle audits, three distinct UX concepts, a comparative review, a red-team review, and complete source-faithful screen inventories.

`jev.evaluate()` was used as a deterministic tie-breaker. It selected the Money Command Center direction. Model outputs were accepted only when they matched the code and signed requirements. Unsupported controls and invented capabilities were removed.

### Model evidence used

- OpenCode models produced the concept set, comparison, red-team review, journeys, information architecture, flows, and screen inventories.
- Antigravity models were included in the JEV model ranking and used for an additional inventory review.
- The Antigravity review strengthened provider-state, period-lock, and recovery coverage. Its unsupported ideas, including manual journal creation, adding ledger accounts, adding locations, and automatic opening-equity balancing, were rejected.
- The source-faithful DeepSeek inventory remains the authority when model outputs disagree.

## Concepts explored

| Concept | Core idea | Strength | Main risk | Decision |
|---|---|---|---|---|
| Carbon | Record Sold, Received, Bought, or Paid once, with the accounting consequence shown beside the business story | Fast entry and strong consequence clarity | Two-face density on mobile; weak support for batch work and daily orientation | Not selected as the product model. Keep consequence preview inside entry flows. |
| Money Command Center | Show five financial positions, one safe next action, and fast capture | Strong daily orientation and broad fit across owner work | Can drift into a generic dashboard or hide entry behind metrics | Selected, with fixed content and strict anti-dashboard rules. |
| Open Loops | Put unresolved money, authority, conflicts, and provider failures into a work queue | Strong recovery and handoff clarity | Weak when nothing is wrong; can become a second source of truth | Not selected as home. Keep unresolved states inside their source modules. |

## Chosen concept

### Product promise

FinOS tells the user where the business stands, why that position matters, and what action is safe next. It then makes the most common transaction quick to record without hiding tax, stock, payment, period, or ledger consequences.

### Structural rules

1. Home has exactly five financial positions:
   - Cash and bank
   - Receivables
   - Payables
   - Stock value
   - GST and tax position
2. Home promotes one role-scoped next safe action with a one-line reason.
3. Fast capture is always reachable from Home and relevant module headers.
4. Home is not configurable. It has no widget marketplace and no growing wall of secondary metrics.
5. Exceptions are filtered states of source records. They do not become a second inbox or a duplicate data model.
6. Dense work stays in the module designed for it. Reconciliation remains a table, reporting remains report-oriented, and imports remain controlled workflows.
7. The authoritative workspace and accounting period are visible before the user commits financial work.

## Users and role behavior

### OWNER

The default experience. Can perform all currently authorized operational and administrative work, including settings and period close or reopen.

### ACCOUNTANT

Can post operational records, reconcile, report, prepare GST information, import balances, and view audit information. Cannot manage workspace settings or close and reopen periods under the current permission contract.

### STAFF

Can view Home, draft sales, record and allocate collections, manage parties, and view permitted settings. Cannot post sales or perform accounting, GST, purchasing, inventory, reporting, or period work unless server permissions change.

### SUPPORT

Receives read-only access to selected modules. Mutation controls are absent. State, responsible role, and available read or export actions remain visible where allowed.

### Permission rule

Navigation, command-palette items, primary actions, secondary actions, fields, empty-state prompts, and bulk actions derive from the active permission list. A 403 response is a fallback, not the first explanation of authority.

## End-to-end journey

### 1. Sign in

The user signs in and receives a distinct response for invalid credentials, expired session, inactive account, or missing active membership. A recoverable form is not cleared merely because authentication must be restored.

### 2. Confirm workspace context

The user sees the active legal entity, GSTIN, and role. If more than one active membership exists, switching sends the selected business context, clears stale tenant state, and reloads the application before showing financial data.

### 3. Complete prerequisites

The product makes missing business identity, GST, place-of-supply, fiscal-period, and opening-balance prerequisites visible before they block a transaction. Only OWNER can change workspace settings.

### 4. Establish opening position

OWNER or ACCOUNTANT validates trial balance, receivable, payable, and stock opening data. The import can be reviewed and corrected before its one-time commit. Posted opening history is never silently replaced.

### 5. Record the first transaction

The user opens fast capture, chooses a customer and items, sees the server-computed tax and stock consequence, and saves a valid draft. STAFF stops at draft. OWNER or ACCOUNTANT can post where authorized.

### 6. Run daily work

Home presents the five positions, a concise consequence or attention summary, one next safe action, and fast capture. The user can act or open the relevant source view without interpreting raw journals.

### 7. Handle partial or unmatched money

The user records the receipt without forcing an incorrect match. Partial, unallocated, and advance amounts remain visibly distinct until allocation is valid.

### 8. Reconcile the bank

The accountant reviews statement rows, accepts server suggestions, records a missing movement where supported, excludes with a reason, or removes a wrong match. Statement evidence remains separate from book records.

### 9. Prepare GST information

The user reviews GSTR-1, GSTR-3B, HSN, and reconciliation information, creates a reproducible snapshot, reviews it, and exports supported JSON. Preparation and export never imply live filing.

### 10. Close or reopen the period

OWNER reviews blockers, supplies a reason, and closes the period. All entry points use the same server-authoritative lock. Read and export remain available where permitted. Reopen is an audited correction with a reason.

### 11. Recover from failure

A failed save, version conflict, unknown mutation outcome, provider timeout, or missing precondition keeps entered values and states what happened. Network retries reuse the same idempotency key until the outcome is known. A conflict resolution attempt uses freshly validated server state.

### 12. Restore an expired session

The product names session expiry, preserves the intended destination, and returns the user after authentication. Any locally retained form is labelled as uncommitted and separate from server truth.

### 13. Return as a habitual user

The user can read the five positions, act on the one promoted item, use keyboard commands, and save a repeat draft within the 30-second target. Familiar paths do not gain extra confirmation steps unless the action is irreversible or high consequence.

## Core flow contracts

### Repeat sale and receipt

1. Start Sale from Home, Sales, or the command palette.
2. Select the customer, date, and items. Recent choices may be ordered for speed, but server rules remain authoritative.
3. Show taxable value, CGST and SGST or IGST, stock effect, total, period status, and posting authority.
4. Save a valid draft within 30 seconds.
5. If the actor may post, present Post as the next explicit action. If not, show who can post.
6. Record a receipt against the posted invoice or record it as unallocated or advance money.
7. Refresh the source record and affected Home positions from server results.

Failure behavior includes field-level tax or stock errors, period lock, permission denial, duplicate submission, and version conflict. The form remains recoverable.

### Partial or unmatched receipt

1. Record payer, amount, date, and method.
2. Suggest eligible invoices without forcing allocation.
3. Prevent allocation beyond the receipt or document balance.
4. Save unmatched money as unallocated or advance according to the existing contract.
5. Keep unresolved amount visible in Collections, invoice detail, party detail, and the Receivables consequence summary.

### Receivable follow-up

1. Home may promote an overdue invoice when it is the role's safest high-value action.
2. The user opens the source invoice or party statement.
3. The view shows amount, age, prior receipts, remaining balance, and available follow-up.
4. Reminder state is labelled configured, unconfigured, simulated, pending, succeeded, or failed as the provider reports.
5. Recording money returns the user to the updated invoice state.

### Supplier bill and payment

1. Record supplier, supplier bill reference, date, items, and tax.
2. Show stock, input tax, payable, and period effects.
3. Post only with the required permission.
4. Record one or more payments without exceeding the remaining balance.
5. Keep unpaid and partially paid amounts visible in Purchases, party detail, and Payables.

### Bank reconciliation

1. Import a supported statement file.
2. Review unmatched statement rows alongside server suggestions.
3. Accept a suggestion, record a supported missing movement, exclude with a reason, or unmatch.
4. Show matched, unmatched, and excluded totals and the remaining difference.
5. Preserve statement evidence and audit reasons.

### Period close and GST preparation

1. Review source-native blockers and GST workpapers.
2. Create and review a GST snapshot where permitted.
3. Export supported return data without implying filing.
4. OWNER closes the period with a reason.
5. All posting surfaces display the same lock and prevent commit.
6. OWNER may reopen with a reason; the audit record preserves both actions.

### Opening balances

1. Enter or import trial balance, open receivables, open payables, and stock.
2. Show row-level validation and control-total differences.
3. Require the complete opening set to reconcile before commit.
4. Commit once with clear audit consequence.
5. Reject duplicate commit without creating a second financial event.

### Workspace switch

1. List active memberships with business name, GSTIN, and role.
2. Warn if an unsaved local form exists.
3. Switch only after the current tenant state is cleared.
4. Reload permissions, period, positions, and module data for the selected business.
5. Never show records from both workspaces in the same client state.

### Conflict recovery

1. Preserve the user's entered values on 409 or 428.
2. Explain that the workspace changed or the required version was missing.
3. Reload authoritative data and identify the record that needs review. A field-by-field diff is desirable only if the API supplies enough data.
4. Let the user reapply or discard local values.
5. Revalidate before retry. Reuse the original idempotency key only while the original outcome remains unknown.

## Information architecture

### Global shell

- **Workspace context:** active business, GSTIN, and active role.
- **Period context:** selected accounting period and its authoritative open, closed, or reopened state.
- **Global search and command palette:** permission-filtered navigation, creation, resolution, export, and help.
- **Language and theme:** English or Hindi, dark or light.
- **Copilot:** explanation, navigation, filtering, and suggestions only.
- **User menu:** identity, role, supported preferences, and sign out. Unsupported member administration is absent.

### Primary navigation

1. **Overview**
   - Home
2. **Commerce**
   - Sales
   - Purchases
   - Inventory
   - Parties
3. **Money**
   - Collections
4. **Books**
   - Accounting
   - GST
   - Reports
5. **Operate**
   - Operations
   - Settings

The navigation is permission-filtered. Mobile uses the same hierarchy in a drawer. Contextual tabs remain within each module and do not replace workspace or period context.

### Source-native unresolved views

- Overdue and unposted invoices stay in Sales.
- Partial, unallocated, and advance receipts stay in Collections.
- Unpaid and partially paid supplier bills stay in Purchases.
- Low stock and movement exceptions stay in Inventory.
- Unmatched and excluded statement rows stay in Bank Reconciliation.
- GST preparation and snapshot issues stay in GST.
- Period blockers and audit events stay in Operations.
- Opening-balance validation stays in the import workflow.

Home may show a count, amount, consequence, and link. It does not own a second copy of the record.

## Home contract

### Purpose

Give the owner-operator a reliable starting position and a clear next step without turning Home into a report catalog.

### Content priority

1. Active workspace, role, selected period, and period lock.
2. The five financial positions, using server-computed totals.
3. A concise consequence or attention statement tied to a source record.
4. One role-scoped next safe action with its reason.
5. Fast capture for the actions the role may start.
6. A restrained recent-activity or source-link area where it helps orientation.

### Primary action

The one next safe action. If no safe action is pending, the fallback is the highest-frequency permitted capture action, normally New invoice for OWNER, ACCOUNTANT, or STAFF.

### States

- Loading without fabricated totals
- Empty workspace and first transaction
- Ready
- Stale or failed load with last successful sync time when available
- Closed period
- Read-only role
- Missing prerequisite
- No pending action

### What must be obvious

- Which business and period the figures belong to
- Whether posting is allowed
- Which amounts are authoritative
- Why the promoted action matters
- What the active role can do

## Screen and major-state inventory

### Authentication and session

**Sign in:** Primary action is Sign in. Key content is email, password, credential error, and connection failure. Preserve the email after failure.

**Session recovery:** Primary action is Sign in again. Distinguish expired session, inactive account, suspended or revoked membership, and missing membership. Preserve destination and recoverable form data.

### Workspace switch

Primary action is Select workspace. Show only active memberships with business name, GSTIN, and role. States include loading, single membership, multiple memberships, switching, revoked access, and unsaved-form warning.

### Home

Primary action is the role-scoped next safe action. Secondary actions are permitted fast captures and links into each position's source. Use the exact five positions. Do not add sales, profit, or chart widgets as new top-level positions.

### Sales

**Invoice register:** Primary action is New invoice when permitted. Key content is invoice number, customer, date, total, remaining balance, posting state, payment state, and overdue age. States include loading, empty, filtered empty, draft, posted, partial, paid, overdue, and failed load.

**Invoice entry:** Primary action is Save draft for draft-only roles and Post invoice for posting roles after a valid draft exists. Show customer, place of supply, items, quantity, price, tax, stock effect, total, period, and authority. States include clean, dirty, validating, saved draft, insufficient stock, invalid tax data, locked period, submitting, unknown outcome, and conflict.

**Invoice detail:** Primary action is Record receipt for an authorized unpaid invoice. Secondary actions include PDF, supported e-invoice action, and credit note. Show journal and allocation evidence. Posted records are not edited in place.

**Credit note:** Primary action is Issue credit note where permitted. Show original invoice, remaining creditable quantity or amount, tax reversal, reason, and posting consequence.

### Collections

**Receipts register:** Primary action is Record receipt. Show payer, amount, method, allocated amount, unallocated amount, confirmation state, and reference.

**Receipt entry and allocation:** Primary action is Save receipt or Allocate, depending on stage. Show available document balances, prevent over-allocation, and keep advance or unallocated money explicit.

**Payments:** Primary action is Record payment where the role may do so. Show supplier, bill, amount, remaining payable, method, and period.

**Reminder handoff:** Primary action is the supported reminder or manual fallback. Provider state must be honest.

### Parties

**Party directory:** The current Add party control is incomplete. Until implemented, the redesign must not present it as a working production action. The register prioritizes name, party type, GSTIN, state, receivable or payable balance, and contact details.

**Party detail:** Primary action is the most relevant permitted source action, such as New invoice or Record receipt. Show open documents, ledger activity, credit terms, and net position with an explicit debit or credit meaning.

### Purchases

**Bills register:** Primary action is New bill for authorized roles. Show supplier reference, date, total, remaining payable, due date, and payment state.

**Bill entry:** Primary action is Post bill after validation. Show supplier, items, place of supply, input tax, stock effect, payable, period, and errors.

**Bill detail:** Primary action is Record payment for an unpaid bill. Secondary actions include return or adjustment where supported. Posted records are corrected through the existing return or adjustment behavior.

### Inventory

**Inventory overview:** Primary action is View item for the selected row. The current source does not provide a complete production item-creation flow, so Add item must not be presented as finished. Show on-hand quantity, location context, valuation, reorder state, and recent movement.

**Item detail:** Primary action is View movements or a supported stock action. Show valuation and quantity from server data. Do not invent direct edits to posted stock history.

**Movements:** Primary action is Filter movements. Show date, source document, quantity in or out, location, and running quantity where available.

### Accounting

**Trial balance:** Primary action is Export or open an account. Show debit and credit totals and make imbalance a system-integrity warning.

**Journals:** Primary action is View journal. The current UI does not provide a complete manual journal entry flow, so the command palette must not promise one until implemented. Show source, reference, lines, debit, credit, reversal relationship, actor, and time.

**Profit and loss:** Primary action is Export. Show server-computed income, cost, expenses, and net result for the selected period.

**Balance sheet:** Primary action is Export. Show assets, liabilities, equity, and the accounting equality.

**Chart of accounts:** Primary action is Filter or inspect account. Do not invent account creation or deletion controls.

### GST

**GSTR-1, GSTR-3B, HSN, and reconciliation workpapers:** Primary action is Create snapshot or Export, depending on state. Show output and input tax, tax components, exceptions, and selected period.

**Snapshot history and review:** Primary action is Mark reviewed for an authorized unreviewed snapshot. Show creator, reviewer, time, period, source totals, and immutable review state.

Live filing is not presented. Exports and preparation are named accurately.

### Reports

**Report catalog:** Primary action is Open report. Group AR aging, AP aging, general ledger, cash flow, stock valuation, reconciliation or exceptions, and party statement.

**Report view:** Primary action is Export. Show report-specific filters, selected period, server-computed totals, dense tables, empty state, loading, and fetch failure. Mobile may stack rows, but it must retain required amounts and status meaning.

### Operations

**Operations hub:** Primary action is the most consequential permitted operation, usually Resume reconciliation, Continue opening balances, or Close period for OWNER. Show current period, reconciliation status, import status, and recent audit context.

**Bank reconciliation:** Primary action is Accept suggestion for the selected row. Secondary actions are exclude with reason, unmatch, and supported missing-movement recording. Show statement balance, book balance, difference, row evidence, and match state.

**Opening balances:** Primary action changes by stage: Validate, Continue, or Commit. Show trial balance, receivable, payable, stock, control totals, and row errors. Commit is one-time and requires confirmation.

**Period close and reopen:** Primary action is Close period or Reopen period for OWNER. Require a reason. Show blockers, prior action history, actor, time, and the consequences of the lock.

**Audit log:** Primary action is Filter. Show actor, action, target, timestamp, reason, and source context. It is read-only.

### Settings

**Business profile:** Primary action is Save. OWNER only for workspace changes. Show legal identity, GSTIN, state, place of supply, fiscal start, and validation consequences.

**Invoice and document preferences:** Primary action is Save. Preview only what the current PDF contract can render.

**Custom fields:** Primary action is Save. Do not imply that a field changes accounting behavior.

**Localization and interface preferences:** Primary action is Save. Show language, number and date presentation, and available theme behavior.

**Compliance and integration status:** Primary action is the supported configuration or fallback. Clearly label configured, unconfigured, simulated, pending, succeeded, and failed.

**Security:** Current 2FA, session-timeout, and auto-cancel controls are not enforced by the server. Hide them or label them as unavailable until implementation exists.

### Command palette and shortcuts

Primary action is Execute selected command. Navigation, creation, resolution, and export commands are permission-filtered. Remove or disable dead commands for party, item, and journal creation until their target flows are implemented. Preserve supported global and two-key shortcuts.

### Copilot

Primary action is Submit question. It may explain, navigate, apply a view filter, or suggest a safe action. It never posts, allocates, closes, reviews, or changes financial records.

## Global state contracts

### Loading

Use a stable structural placeholder or explicit progress state. Do not show fabricated financial values.

### Empty

Explain whether the workspace is new, filters removed all results, or the role cannot create the missing record. Only show an action the role can complete.

### Read-only

Show the record state and name the responsible role. Do not show a dead mutation button.

### Field error

Place the plain-language error beside the affected input. Preserve the submitted values and include the next correction.

### Permission denial

Name the active role and the role or permission required. Offer a safe return or workspace switch. Do not render a generic failure.

### Period lock

Show period, lock state, reason, actor, and time when available. Permit read or export where authorized. Offer Change date or an OWNER reopen path only where valid.

### Conflict

Preserve inputs, explain the stale version, reload server truth, and let the user review before retrying. Never silently refresh a form and discard work.

### Duplicate or unknown outcome

Disable repeat submission while in flight. Retrieve authoritative state. Reuse the idempotency key while the outcome is unknown. Treat an already-completed identical request as success when the contract returns the original result.

### Provider state

Use distinct labels for configured, unconfigured, simulated, pending, succeeded, failed, timed out, and rejected. Always provide the supported manual fallback when one exists.

## Status vocabulary

- Invoice: Draft, Posted, Partially paid, Paid, Overdue, Credited
- Bill: Draft or Recorded, Posted where applicable, Partially paid, Paid, Returned or Adjusted
- Receipt: Pending, Confirmed, Failed, Reversed; Unallocated, Partially allocated, Allocated, Advance
- Bank row: Unmatched, Matched, Excluded
- Period: Open, Closed, Reopened
- GST snapshot: Prepared, Reviewed
- Opening balances: Draft, Validated, Committed
- Provider: Configured, Unconfigured, Simulated, Pending, Succeeded, Failed

Final labels must follow actual server values and a reviewed English-Hindi glossary.

## Product-specific UX principles

1. **Position before action.** The user first sees which business, period, and financial position an action will affect.
2. **Consequence before commit.** Tax, stock, payment, period, and ledger effects are stated before a high-consequence action.
3. **One safe next action.** A screen has one primary action for the active role and current state. Other actions remain secondary.
4. **Ambiguity stays visible.** Partial, unmatched, simulated, failed, locked, and unallocated states do not collapse into success.
5. **Fast capture without hidden controls.** Frequent entry is short, but validation, authority, audit, and recovery remain explicit.

## Content voice

- Use short, specific labels: `Save draft`, `Post invoice`, `Record receipt`, `Close period`.
- State the business consequence before the accounting term.
- Prefer `₹4,800 remains unpaid` to a bare status code.
- Use `Prepared, not filed` when a GST export exists without a filing provider.
- Use `Saved as draft. Owner or accountant can post it.` for STAFF handoff.
- Never use success language when the provider or server outcome is unknown.

## Phase 2 acceptance criteria

- All in-scope modules have a defined job, primary action, content priority, and state set.
- Home uses exactly the five fixed positions and one role-scoped next action.
- Exceptions remain source-native.
- The repeat-invoice flow supports the under-30-second valid draft target.
- Permission, period, conflict, session, idempotency, and provider states are defined.
- Unsupported current actions are removed or labelled unavailable.
- No flow changes the accounting state machine or duplicates server computation.
- The structure works at 360 pixels and preserves dense desktop work.
- Phase 3 can explore visual expression without reopening the product architecture.
