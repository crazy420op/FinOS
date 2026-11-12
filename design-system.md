# FinOS Design System

> REJECTED DESIGN RECORD. The user rejected this Bahi direction on 11 November 2026. Do not implement or resume it. Follow REDESIGN-RESET.md and COUNCIL-REDESIGN-REVIEW.md for the current work, which evolves the original UI.

## System idea

The system is called **Bahi**. It borrows the order, margins, folios, and evidence structure of a business ledger without imitating old accounting software. The binding, numbered positions, action leaf, and source evidence give the product a distinct identity. Modern interaction rules, responsive behavior, and server-authoritative data keep the metaphor functional.

## Principles

1. Position before action.
2. Consequence before commit.
3. One safe next action.
4. Ambiguity stays visible.
5. Fast capture without hidden controls.

## Color roles

The source tokens are in `designs/final/tokens.css`.

| Role | Light token | Use |
|---|---|---|
| Canvas | `#f7f4ed` | App background |
| Navigation canvas | `#efe9dd` | Global navigation |
| Paper | `#fffefa` | Forms, tables, reports, document surfaces |
| Ink | `#201f1b` | Primary text and commit controls |
| Muted | `#6f6a61` | Supporting copy and metadata |
| Line | `#c9c1b3` | Rules, table dividers, input borders |
| Ledger red | `#a93429` | Active navigation, attention, source indexing |
| Binding | `#6f251e` | Signature structural accent |
| Action paper | `#efd28d` | One promoted safe action |
| Success | `#235d43` | Open, matched, paid, completed |
| Warning | `#8a5a12` | Partial, pending, stale, due |
| Danger | `#9b2e25` | Failed, invalid, blocked |
| Info | `#315c75` | Explanations, filters, system information |
| Focus | `#245f81` | Keyboard focus ring |

State meaning never relies on color alone. Each state includes text or an icon with an accessible name.

## Type

- Sans: interface controls, labels, navigation, tables, and dense operational content.
- Serif: page statements, key amounts, action consequences, and selected report totals.
- Mono: folios, dates, record numbers, source codes, and compact metadata.

The minimum routine text size is 12 pixels. Controls use at least 14 pixels. Decorative stamps never carry information that is unavailable elsewhere.

## Spacing

Use a four-pixel base with the scale `4, 8, 12, 16, 20, 24, 32, 40, 48`.

- 8 to 12: control internals and dense rows
- 16 to 24: related groups
- 32 to 48: page sections and major hierarchy

## Shape and depth

- Controls use an 8-pixel radius.
- General panels use a 14-pixel radius only where the book structure is not used.
- Ledger and report surfaces use a 3-pixel radius and a hard offset shadow.
- Use soft shadows sparingly. Financial hierarchy comes from rules, spacing, type, and paper layers.

## Icon style

Use simple one-color line icons with a consistent 1.75-pixel stroke. Icons support labels and do not replace unfamiliar accounting terms. Navigation can use compact abbreviations only when full labels are available through text, title, or an expanded mode.

## Core components

### Application shell

Contains permission-filtered navigation, workspace, role, period, lock state, language, theme, Copilot, and user controls. The active business and period remain visible before mutation.

### Money position row

Contains folio number, position label, authoritative amount, and one consequence sentence. Home contains exactly five rows. A position links to its source module or report.

### Action leaf

Contains category, plain-language action, reason, financial consequence, and one primary control. Only one action leaf is promoted on Home.

### Fast capture

Contains the highest-frequency actions allowed for the role. It is visually subordinate to the next action but reachable without opening navigation.

### Page header

Contains module name, selected period or filter context, one primary action, and compact supporting actions. It does not repeat global workspace controls.

### Status label

Uses exact vocabulary for draft, posted, partial, paid, unmatched, excluded, locked, prepared, reviewed, configured, simulated, pending, failed, and unavailable states.

### Data table

Supports sticky headers, numeric alignment, keyboard focus, row selection, filters, pagination, loading, empty, and failed states. Amount columns align on digits. Dense accounting work remains tabular on desktop.

### Form field

Includes visible label, input, optional help, server error, and recovery state. An error is placed beside the field and referenced with `aria-describedby`.

### Line-item editor

Shows item, quantity, unit, rate, tax, stock availability, and line total. The server remains authoritative for financial totals. Keyboard entry order follows the common capture sequence.

### Allocation control

Shows receipt amount, eligible documents, allocated total, and remaining amount. It never forces a match and never allows allocation past the server balance.

### Evidence block

Shows source document, ledger reference, actor, time, provider result, or audit reason. It supports trust without overwhelming the main business content.

### Dialog

Used for focused creation, confirmation, conflict review, session recovery, and high-consequence actions. Focus is trapped, Escape behavior is explicit, and focus returns to the trigger.

## State patterns

### Loading

Use structural placeholders that match the final layout. Never fabricate amounts or a successful state.

### Empty

Name the reason: new workspace, no results for filters, or no permitted records. Show only an action the role can perform.

### Stale or failed load

Keep last known values only when clearly labelled with the last successful sync time. Provide Retry as the primary action.

### Read-only

Show the state and responsible role. Remove mutation controls.

### Locked period

Show period, reason, actor, and time where available. Keep authorized read and export actions.

### Field error

Keep entered values. Put the error beside the input and state the correction.

### Conflict

Preserve the form, explain the workspace version change, reload server truth, and offer review before retry.

### Unknown mutation outcome

Do not show success or invite a duplicate. Retrieve authoritative state and reuse the idempotency key while the outcome remains unknown.

### Provider state

Label configured, unconfigured, simulated, pending, succeeded, failed, timed out, and rejected. Provide a supported manual fallback where one exists.

## Responsive rules

### Mobile

- Preserve business, period, amount, state, and primary action.
- Keep five positions in their fixed order.
- Compress position rows without hiding the consequence sentence.
- Keep tap targets at least 44 by 44 pixels.
- Present dense data as focused rows or controlled horizontal tables without dropping required columns.
- Keep primary actions clear of the mobile navigation bar and on-screen keyboard.

### Desktop

- Use width for comparison, filters, evidence, and simultaneous context.
- Keep reports, reconciliation, imports, and audit dense.
- Avoid stretching simple forms across the full viewport.

### Print

Remove application chrome, use white backgrounds, retain legal and financial content, and control page breaks for documents and reports.

## Accessibility

- WCAG 2.2 AA contrast
- Visible three-pixel focus ring
- Keyboard access to all actions and table functions
- Logical heading and landmark structure
- Text and icon support for every state
- Announced save, error, conflict, lock, and provider outcomes
- Associated labels and field errors
- Dialog focus management
- Meaning preserved at 200 percent zoom
- English and Hindi expansion support

## Prohibited patterns

- Configurable Home widgets
- A wall of identical KPI cards
- Color-only status
- Disabled controls for actions the role cannot perform
- Editable posted financial records
- Fake live filing or provider success
- Local financial calculations that compete with server totals
- AI mutation or approval
- Decorative ledger elements that obscure amounts, errors, or actions
