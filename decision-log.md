# FinOS UX/UI Decision Log

## Decision method

The user delegated requirements choices and OpenCode model selection to `jev.evaluate()` from `C:\Users\harsh\.claude\skills\jev-decision-skill\jev-engine.js`.

The local engine identifies itself as a simulated, deterministic implementation. Its scores were used as ranked tie-breakers, not as research evidence. Source-code audits and hard constraints were used to reject unsafe or contradictory options. When a selected option violated a locked constraint, JEV was rerun with only valid options.

## Final requirements decisions

| Area | Selected decision |
|---|---|
| Primary user | Owner-operator first |
| Secondary roles | ACCOUNTANT, STAFF, SUPPORT with permission-accurate surfaces |
| Central job | Fast, correct transaction entry |
| Redesign depth | New UX architecture and design system across the full product, preserving domain and accounting behavior |
| Delivery order | Critical journeys first, then all in-scope modules |
| Speed target | Valid repeat-invoice draft saved in under 30 seconds |
| Role model | Role-adaptive surfaces |
| Shortcuts | Preserve existing commands unless a documented conflict requires replacement |
| UPI handling | Keep verification and exception handling explicit |
| Workspace | One legal entity per workspace |
| Permissions | Do not expose mutation controls to roles that cannot perform them |
| Posting authority | STAFF drafts; OWNER or ACCOUNTANT posts where current permissions require it |
| Partner access | Deferred until a dedicated, consent-based permission contract exists |
| Migration | Self-serve opening-balance import with honest validation and recovery states |
| Periods | One authoritative period state with visible lock status |
| Device priority | Mobile-first responsive web, with desktop support for dense work |
| Notifications | In-app notifications only in this version |
| AI | Explain and suggest only; never post financial data |
| Localization | English and Hindi |
| Accessibility | WCAG 2.2 AA across core journeys |
| Recovery | Recoverable drafts and lossless conflict handling |
| Brand | Warm, pragmatic, locally familiar, modern, and minimal |
| Success measurement | Task time, completion rate, validation errors, and recovery success |
| Commercial posture | One paid core product with role-based access |

## Constraint-safe corrections

- A first-pass JEV result selected a visual-only refresh and a clean-slate domain rewrite at the same time. Those choices could not coexist. The corrected evaluation selected a new UX architecture over stable domain contracts.
- A first-pass result selected discarding incomplete work. That violated the accounting-safety and data-loss constraints. The corrected evaluation selected recoverable drafts with conflict review.
- A first-pass result selected a formal institutional personality. It conflicted with the user's modern, minimal, personality-led direction. The corrected evaluation selected warm, pragmatic, and locally familiar.
- Backend-dependent capabilities are documented as separate product tracks. The UI does not imply that offline caching, live providers, branch accounting, deletion, team administration, or partner access already work.

## OpenCode model selection and fallbacks

### Source audit and requirements challenge

1. `openrouter/anthropic/claude-fable-5.2` selected first; failed because the OpenRouter account could not fund the requested context.
2. `opencode/claude-fable-5-2` selected next; failed for insufficient account funds.
3. `cohere/command-a-plus-05-2026` selected next; completed the requirements challenge and consistency review.

### Requirements synthesis

1. `openrouter/anthropic/claude-fable-5.2` selected first; failed on provider credits.
2. `nvidia/deepseek-ai/deepseek-v4.1-flash` selected next; timed out waiting for response headers.
3. `openrouter/recursive/flint-v1.0:free` selected next; completed the fresh synthesis draft.

Parallel OpenCode agents also audited role behavior, lifecycle states, accounting invariants, requirements coverage, user jobs, and scenarios. Claims with invalid paths or contamination from prior requirements were rejected or verified directly against source.

## Phase 2 UX decisions

### Concepts explored

| Concept | Disposition | Reason |
|---|---|---|
| Carbon | Rejected as the product model | Strong entry clarity, but weak mobile density, daily orientation, and batch-work fit |
| Money Command Center | Selected | Best broad fit for owner position awareness, role-scoped action, and fast capture |
| Open Loops | Rejected as Home | Strong recovery model, but weak when nothing is wrong and likely to duplicate source records |

JEV selected the Money Command Center direction. Red-team findings were used to constrain it: Home has exactly five fixed positions, no configurable widgets, no generic chart wall, one role-scoped next safe action, and a fast-capture path. Exceptions remain filtered states of source records.

The accepted mental model is `business position -> financial consequence -> next safe action -> fast capture`.

### OpenCode and Antigravity model ranking

The OpenCode catalog exposed 60 entries through capped searches. Family and provider sweeps discovered 54 unique models. JEV ranked the discovered set and a combined set that also included the three available Antigravity variants.

- The highest JEV-ranked OpenCode candidate, `openrouter/meta/muse-ember`, failed because the available provider credits could not fund its requested context.
- `openrouter/amazon/nova-micro-v1` completed but could not access the workspace and produced an ungrounded review, so it was disqualified.
- `openrouter/recursive/flint-v1.0:free` hit its daily rate limit.
- `openrouter/inclusionai/ling-3.0-flash` produced a useful short review, but a full inventory exceeded the remaining provider budget.
- DeepSeek V4.1 Flash Free and GLM 5.3 Flash produced the strongest large, source-grounded Phase 2 results.
- Antigravity `gemini-3.8-flash-low` ranked eleventh in the combined JEV list. A later `gemini-3.8-flash-high` inventory completed and was used as a cross-check.

The Antigravity inventory strengthened provider-state, period-lock, and conflict-recovery coverage. Unsupported proposed controls, including manual journals, new accounts, locations, and automatic opening-equity balancing, were rejected.

### Final Phase 2 artifacts

- `ux-brief.md` contains the chosen concept, journey, flows, information architecture, screen inventory, state contracts, voice, and acceptance criteria.
- `design-brief.md` contains the Phase 3 handoff, hierarchy, role expression, interaction rules, responsive and accessibility requirements, component families, and capability boundaries.

## Phase 3 UI decisions

### Round 1: directions

| Direction | Decision |
|---|---|
| Ledger Pulse | Rejected. Clear and calm, but less ownable. |
| Money Horizon | Rejected. Strong scan speed, but too close to a general software dashboard. |
| Bahi Command | Selected by JEV. Strongest local personality and memorability while keeping accounting clarity. |

### Round 2: variations

| Variation | Decision |
|---|---|
| Hierarchy | Rejected. The action dominated the financial position too strongly. |
| Signature | Selected by JEV. The binding, folio, and action leaf created the clearest ownable system. |
| Craft | Rejected. Refined and usable, but less distinctive than Signature. |

### Round 3: critique

JEV approved the complete fix bundle: larger utility type, stronger focus, clearer navigation labels, tighter mobile rows, refined signature details, and explicit state patterns.

### Round 4: system lock

The Bahi system was recorded in `design-system.md` and `designs/final/tokens.css`. It uses paper, ink, margin rules, numbered positions, folio metadata, a binding accent, and a single action leaf. Financial state is never communicated by color alone.

### Round 5: rollout

The new system was implemented in the application shell, Home, sign-in, Operations, Bank Reconciliation, Opening Balances, and shared primitives used across every in-scope module. Other modules retain their working logic and receive the system through shared tokens and components. Partner Portal remains excluded.

Two delegated implementation lanes exceeded their wait windows. The next-ranked OpenCode and Antigravity fallbacks were started as requested. Their edits reached the shared workspace before the orchestration wrapper was stopped. Compatibility errors in the resulting Radix wrappers and a fake delayed workspace-selection flow were corrected directly before validation.
