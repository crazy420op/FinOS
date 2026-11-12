# FinOS UI/UX Revamp Requirements

## Summary

FinOS is a financial operating system for Indian small businesses. This project replaces its interface architecture and design system across the full authenticated product while preserving domain contracts, APIs, accounting state transitions, and working integrations.

The primary user is an owner-operator who needs to record sales, receipts, purchases, payments, stock movements, and tax events while running the business. The product must make frequent work fast without hiding the financial effect or weakening accounting controls. The new experience should feel warm, pragmatic, locally familiar, modern, and minimal.

## Problem framing

### Problem statement

An Indian small-business owner-operator needs a faster way to record daily business activity and understand its financial effect because operational work currently competes with accounting structure, permissions, and exception handling.

### Primary user snapshot

The primary user owns and operates a GST-registered small business. They move between counter work, customer and supplier conversations, inventory decisions, collections, and compliance. They may work in English, Hindi, or both. Mobile use is frequent, but bookkeeping and period-close work may move to a larger screen.

They know the business but may not know which ledger, state transition, or tax rule sits behind an action. They need the product to state what happened, what remains unresolved, and what action is safe next.

### Key scenarios

1. **Sale and receipt:** A repeat customer buys goods and pays by cash, bank, or UPI. The owner saves a valid invoice draft in under 30 seconds, posts it with the required authority, and records or allocates the receipt without duplicating the financial event.
2. **Partial or unmatched payment:** Money arrives without an exact invoice match. The user records it without silently forcing an allocation. The amount remains visibly partial, unallocated, or available as an advance until someone resolves it.
3. **Receivable follow-up:** An invoice becomes overdue. The user sees the amount, customer, age, and available follow-up action without interpreting a raw ledger.
4. **Supplier bill and payment:** A bill is recorded, stock and tax effects remain accurate, and a later payment settles the correct payable without exceeding the remaining balance.
5. **Period close and GST preparation:** The owner reviews exceptions, closes a period with a reason, and prepares GST information while locked-period, audit, and role rules remain visible and enforceable.

### How might we

- How might we make a repeat transaction fast without concealing its tax, stock, payment, or ledger effect?
- How might we make partial, unmatched, and duplicate money movements understandable before they damage the books?
- How might we show each role only the work it can perform while keeping the broader process understandable?
- How might we make period close and GST preparation routine without weakening the audit trail?
- How might we keep the product useful on a small screen without reducing accounting clarity?

## Problem

The implemented product covers a broad operating cycle, but the current interface does not consistently express the rules already enforced by the server.

- Navigation and action visibility are not permission-aware even though the server defines OWNER, ACCOUNTANT, STAFF, and SUPPORT capabilities.
- Workspace memberships exist, but the visible workspace switcher does not perform a complete tenant switch.
- Accounting periods have a server-enforced closed state, while a second client setting is used by the Copilot. Users need one authoritative lock state.
- Version conflicts can refresh state after a mutation failure without preserving the user's form input.
- Field-level validation details exist in API responses but are not consistently rendered beside the affected inputs.
- Some controls are inert, simulated, or depend on providers that return an unconfigured response. The interface must not present them as working production capabilities.

## Goals and success metrics

- A user can save a valid repeat-invoice draft in under 30 seconds. Downstream PDF generation and synchronization may continue after the draft is saved.
- Core journeys work at a 360-pixel viewport without hiding required amounts, states, or actions.
- All core journeys meet WCAG 2.2 AA and are operable by keyboard.
- Every visible navigation item and action matches the active role's permissions. A server 403 is not the first indication that an action is unavailable.
- A 409 or 428 conflict preserves entered values and explains how to reload and retry.
- Retried mutations reuse a stable idempotency key until their outcome is known.
- API field errors appear beside the affected fields with a plain-language next action.
- English and Hindi are supported with an explicit fallback rule and no mixed untranslated system states.
- Existing keyboard shortcuts remain available unless a conflict is documented and replaced.
- No redesigned workflow changes money precision, tax calculation, journal balance, period locking, audit history, or duplicate-posting behavior.

## Users

### Primary user

**OWNER:** Runs the business and can access every authorized operational and administrative capability, including settings and period management.

### Secondary users

- **ACCOUNTANT:** Can perform operational accounting, posting, reconciliation, reporting, GST preparation, imports, and audit work. Cannot manage workspace settings or close and reopen periods.
- **STAFF:** Can view the dashboard, draft sales, record and allocate collections, and manage parties. Cannot post sales or perform accounting, GST, purchasing, inventory, or period-management work unless permissions change.
- **SUPPORT:** Has read access across selected operational and compliance areas. Must not see mutation controls.

### Roles and permissions

- Navigation, commands, buttons, fields, and empty-state actions must reflect the caller's permission list.
- STAFF can prepare a draft. OWNER or ACCOUNTANT performs posting where the current permission model requires it.
- Read-only users see the state and responsible role, not a dead action.
- Session expiry, missing membership, suspended membership, and permission denial use distinct messages.
- Cross-workspace partner access is deferred until a dedicated role, client consent model, and tenant-safe permission contract exist.

### Context of use

- Mobile use for quick entry, status checks, collections, and lookup.
- Desktop use for long tables, reconciliation, reporting, migration, settings, and period close.
- Mixed English and Hindi.
- Variable connection quality.
- Concurrent work by more than one authorized user.

## Core jobs, ranked

1. Record business activity quickly and correctly.
2. Know the current cash, receivable, payable, stock, and tax position.
3. Resolve partial, unmatched, duplicate, and failed transactions.
4. Follow up receivables and settle payables.
5. Reconcile accounts, close periods, and prepare GST information.
6. Import opening data and recover safely from errors or conflicts.

## Scope

### Must have

- A new UX architecture, content hierarchy, navigation model, interaction presentation, and design system across Dashboard, Sales, Purchases, Inventory, Parties, Collections, Accounting, GST, Reports, Operations, and Settings.
- Consistent treatment of Bank Reconciliation and Opening Balances within Operations.
- Permission-aware navigation, commands, actions, fields, and states.
- A real workspace switch that lists active memberships, sends the selected business context, clears stale client state, and reloads without mixing tenant data.
- One authoritative accounting-period state across create, post, report, Copilot, close, and reopen experiences.
- Lossless form recovery for version conflicts, missing preconditions, network errors, expired sessions, and provider failures.
- Stable retry behavior that does not create duplicate financial events.
- Field-level handling for validation and domain errors.
- Accurate loading, empty, success, partial, failed, locked, unavailable, and read-only states.
- Honest labels for simulated or unconfigured UPI, reminder, GST filing, and e-invoice provider behavior.
- English and Hindi content, mobile-first responsive behavior, dark and light themes, print behavior, WCAG 2.2 AA, and preserved keyboard commands.
- AI that explains, navigates, filters, and suggests. It does not post or mutate financial data.

### Should have

- Progressive disclosure for advanced accounting fields.
- Recoverable local form drafts that are clearly separate from authoritative server records.
- Visible last successful synchronization time.
- User-facing audit context for high-consequence actions, including actor, time, reason, and affected period or record.
- Measured task time, completion rate, validation-error rate, and recovery success for the five key scenarios.

### Won't have in this version

- Domain-contract or accounting-state-machine changes.
- Autonomous AI posting or approval.
- Full offline mutation or background posting.
- Live GST filing or IRN provider implementation when a provider is not configured.
- Branch accounting, branch numbering, or consolidated branch reporting.
- Account deletion and statutory retention implementation.
- Team invitation and membership administration.
- Cross-workspace partner access or the current mock Partner Portal.
- New unrelated modules.

## Content and data

- Money remains integer paise in application contracts and BigInt in the domain layer. UI conversion never uses floating-point arithmetic for authoritative calculations.
- Fixed-scale values use the existing HALF_UP rounding policy.
- The UI displays server-computed financial totals and does not become a second accounting engine.
- GST content distinguishes CGST and SGST from IGST based on seller state and place of supply.
- Sensitive identifiers, customer and supplier data, tax data, and financial records follow the existing tenant boundary.
- Locked, posted, reviewed, reversed, matched, excluded, partial, and unallocated states use distinct language.
- English and Hindi terminology requires a reviewed glossary before final copy is locked.

## Platform and integrations

- Responsive web from 360 pixels through desktop widths.
- Existing authentication, API, export, PDF, Tally, GST JSON, UPI, reminder, and e-invoice contracts remain unchanged.
- Provider-backed actions expose configured, unconfigured, simulated, pending, succeeded, and failed states accurately.
- Offline behavior in this version is honest failure handling. The product preserves unsaved form input where safe but does not imply that a server mutation succeeded.

## Constraints

- Every journal remains balanced. A line cannot contain both a debit and a credit, and total debits equal total credits.
- Closed periods reject posting. Read and export remain available where permissions allow.
- A source and action cannot post twice.
- Corrections preserve audit history through the existing reversal or adjustment behavior.
- GST supply type, GSTIN format, place of supply, allowed state transitions, allocation limits, stock limits, and tax rounding remain server-authoritative.
- Mutations keep CSRF, business context, workspace version, and idempotency requirements.
- Tenant data never survives incorrectly when the active workspace changes.
- The redesigned UI must pass existing domain, contract, database, integration, server, and build checks.

## Brand and tone

- **Personality:** warm, pragmatic, locally familiar, modern, minimal, and quietly distinct.
- **Must never feel:** decorative at the expense of clarity, consumer-fintech playful, institutional and cold, or like a generic admin template.
- **Writing:** short sentences, specific labels, familiar business language, and clear consequences.
- **Visual references:** selected in Phase 3. No existing interface is treated as a design constraint.

## Lifecycle

1. Sign in and restore the intended destination after session expiry.
2. Select an active workspace without mixing cached tenant data.
3. Complete business profile prerequisites and opening-balance migration.
4. Perform daily sales, collections, purchasing, inventory, and party work.
5. Review exceptions, reconcile, report, prepare GST information, and close the period.
6. Reopen or correct through audited actions when authorized.
7. Sign out or lose membership with an explicit explanation and safe local cleanup.

Team invitation, password reset, account deletion, full data portability, and in-app restore are not currently supported. The UI must not show production-ready controls for them.

## Edge cases and states

- Empty workspace, empty module, first transaction, and first accounting period.
- Loading, stale data, failed load, failed save, and retry.
- Expired session, inactive user, suspended or revoked membership, missing workspace, and permission denial.
- Version conflict, missing workspace version, duplicate submission, and unknown mutation outcome.
- Closed period, reopened period, missing close reason, and draft created before posting is blocked.
- Partial payment, overpayment, unmatched receipt, allocation beyond balance, duplicate bill, insufficient stock, and unbalanced journal.
- Provider unconfigured, simulated response, provider timeout, rejected request, and delayed result.
- Long names, large amounts, dense tables, Hindi expansion, small screens, keyboard-only use, screen readers, and print.
- Unsaved form during navigation, workspace switch, session expiry, or reconnect.

## Assumptions, signed off by delegated JEV decisions

1. The application remains a responsive web product.
2. The existing domain model and accounting behavior are correct inputs to this UX project.
3. The current authenticated modules remain in scope, except the mock Partner Portal.
4. Owner-operator needs define the default experience. Other roles receive permission-appropriate surfaces.
5. Critical journeys are designed and validated first, then the system is extended across every in-scope module.
6. New backend capabilities are separate product tracks and are not implied by visual affordances.
7. JEV results that conflict with hard constraints are rerun using only constraint-safe options.

## Open questions

- Which Hindi accounting terms should remain in English, use transliteration, or use formal Hindi?
- Which existing shortcuts conflict with browser, operating-system, or assistive-technology commands?
- What baseline Android devices and browsers will be used for performance and accessibility verification?
- Which provider integrations will become production services, and on what independent timeline?
- Which current module actions require additional product work before the redesign can present them as complete?

These questions do not block Phase 2 UX discovery. They must be resolved before final copy, provider flows, and release acceptance are locked.

## Decision log

| Decision | Options considered | Chosen | Why |
|---|---|---|---|
| Requirements source | Reuse prior requirements; start fresh | Start fresh | User instruction |
| Primary lens | Owner; accountant; equal multi-role | Owner-operator | JEV selection, then role audit |
| Design depth | Visual refresh; full product rewrite; new UX over stable domain | New UX over stable domain | Satisfies full revamp while protecting accounting behavior |
| Delivery order | All modules at once; shell first; critical journeys first | Critical journeys first, then all modules | JEV selection |
| Role behavior | One interface; configurable modules; role-adaptive | Role-adaptive | JEV selection and permission audit |
| AI authority | Suggest; confirm and execute; autonomous | Explain and suggest only | JEV selection and current guardrails |
| Partner workspace | Ship mock; reuse a role; defer | Defer | No safe partner permission contract exists |
| Unsupported capabilities | Show planned controls; hide status; state availability honestly | State availability honestly | Prevents fake production affordances |
| Draft recovery | Discard; warn only; recover | Recover with conflict review | Constraint-safe JEV rerun |
| Brand personality | Institutional; editorial; warm and pragmatic | Warm, pragmatic, locally familiar | Constraint-safe JEV rerun |
