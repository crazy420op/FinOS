# Model and Skill Routing Review (2026-11-13)

## Policy & Prohibitions
- **Codex models/providers prohibited**: All `codex/*`, `gpt-6*`, `gpt-5.3-codex*`, and Codex-derived models excluded.
- **Kimi models/providers prohibited**: All `kimi-code/*`, `kimi*`, and `moonshot*` models excluded.
- **Live JEV engine**: Mock engine disabled; real offline Laya inference used for advisory scoring.
- **Candidate Model Boundaries**: Primary implementation: `antigravity/gemini-3.8-flash-high` (enabled, verified bootstrap model); Independent review/verification: `pi/kilo/nvidia/nemotron-3.5-super-vl:free`.
- **Discoverable skills scanned**: 87 unique SKILL.md entries cataloged across `.agents`, `.claude`, `.gemini`, `.config/opencode`, and local T3 skill directories.

## Domain Routing Summary
| Job Domain | Recommended Skills (Top Reranked) | Laya Skill Selection | Model Recommendation | Execution Strategy |
|---|---|---|---|---|
| Database & Accounting Residuals | `deprecation-and-migration`, `leaving-pr-comments`, `council` | Manual (insufficient_evidence) | `antigravity/gemini-3.8-flash-high` (primary) / `pi` (review) | Primary: gemini-3.8-flash-high |
| GST & E-Invoice Integration | `council`, `full-send`, `sol-loop` | Manual (insufficient_evidence) | `antigravity/gemini-3.8-flash-high` (primary) / `pi` (review) | Primary: gemini-3.8-flash-high |
| Operational Inventory API and UI | `product-verification`, `api-and-interface-design`, `uxui-workflow` | Manual (insufficient_evidence) | `antigravity/gemini-3.8-flash-high` (primary) / `pi` (review) | Primary: gemini-3.8-flash-high |
| Compact Original UI Improvements | `idea-refine`, `leaving-pr-comments`, `frontend-design` | Manual (insufficient_evidence) | `antigravity/gemini-3.8-flash-high` (primary) / `pi` (review) | Primary: gemini-3.8-flash-high |
| Security & Multi-Tenant Hardening | `security-and-hardening`, `careful`, `jev-setup` | Manual (option_order_disagreement) | `antigravity/gemini-3.8-flash-high` (primary) / `pi` (review) | Primary: gemini-3.8-flash-high |
| End-to-End Verification & CI | `browser-testing-with-devtools`, `webapp-testing`, `product-verification` | Manual (insufficient_evidence) | `antigravity/gemini-3.8-flash-high` (primary) / `pi` (review) | Primary: gemini-3.8-flash-high |

## Detailed Evidence per Domain

### Database & Accounting Residuals
- **Task definition**: `Fix tax lines upsert collision and GSTR rate overstatement with isolated migrations.`
- **Top ranked skills (relevance logit)**:
  - `deprecation-and-migration`: -10.66191
  - `leaving-pr-comments`: -11.23331
  - `council`: -11.25812
  - `jev-memory`: -11.26678
  - `full-send`: -11.33565
- **Skill Laya adjudication**: `selected=None`, `reason=insufficient_evidence`
- **Model Laya adjudication**: `selected=None`, `reason=insufficient_evidence`
- **Assigned Executor**: `antigravity/gemini-3.8-flash-high` (Primary implementation)
- **Assigned Reviewer**: `pi/kilo/nvidia/nemotron-3.5-super-vl:free` (Frozen diff reviews)

### GST & E-Invoice Integration
- **Task definition**: `Wire persistent e-invoice and eway adapters with reconciliation and idempotency.`
- **Top ranked skills (relevance logit)**:
  - `council`: -10.70665
  - `full-send`: -10.80243
  - `sol-loop`: -10.81066
  - `deprecation-and-migration`: -10.8489
  - `leaving-pr-comments`: -10.90436
- **Skill Laya adjudication**: `selected=None`, `reason=insufficient_evidence`
- **Model Laya adjudication**: `selected=None`, `reason=insufficient_evidence`
- **Assigned Executor**: `antigravity/gemini-3.8-flash-high` (Primary implementation)
- **Assigned Reviewer**: `pi/kilo/nvidia/nemotron-3.5-super-vl:free` (Frozen diff reviews)

### Operational Inventory API and UI
- **Task definition**: `Complete godown, batch, expiry, reservation and transfer APIs and UI.`
- **Top ranked skills (relevance logit)**:
  - `product-verification`: -7.96956
  - `api-and-interface-design`: -8.33812
  - `uxui-workflow`: -8.55441
  - `deprecation-and-migration`: -9.39113
  - `claude-api`: -9.72085
- **Skill Laya adjudication**: `selected=None`, `reason=insufficient_evidence`
- **Model Laya adjudication**: `selected=None`, `reason=insufficient_evidence`
- **Assigned Executor**: `antigravity/gemini-3.8-flash-high` (Primary implementation)
- **Assigned Reviewer**: `pi/kilo/nvidia/nemotron-3.5-super-vl:free` (Frozen diff reviews)

### Compact Original UI Improvements
- **Task definition**: `Refine original compact dense tables and views without dock redesign.`
- **Top ranked skills (relevance logit)**:
  - `idea-refine`: -11.0486
  - `leaving-pr-comments`: -11.20764
  - `frontend-design`: -11.31601
  - `code-simplification`: -11.31724
  - `council`: -11.33684
- **Skill Laya adjudication**: `selected=None`, `reason=insufficient_evidence`
- **Model Laya adjudication**: `selected=None`, `reason=insufficient_evidence`
- **Assigned Executor**: `antigravity/gemini-3.8-flash-high` (Primary implementation)
- **Assigned Reviewer**: `pi/kilo/nvidia/nemotron-3.5-super-vl:free` (Frozen diff reviews)

### Security & Multi-Tenant Hardening
- **Task definition**: `Audit tenant isolation, CSRF protection, auth boundaries and idempotency.`
- **Top ranked skills (relevance logit)**:
  - `security-and-hardening`: -10.66925
  - `careful`: -10.95645
  - `jev-setup`: -10.98113
  - `skill-audit`: -11.12744
  - `leaving-pr-comments`: -11.16642
- **Skill Laya adjudication**: `selected=None`, `reason=option_order_disagreement`
- **Model Laya adjudication**: `selected=None`, `reason=option_order_disagreement`
- **Assigned Executor**: `antigravity/gemini-3.8-flash-high` (Primary implementation)
- **Assigned Reviewer**: `pi/kilo/nvidia/nemotron-3.5-super-vl:free` (Frozen diff reviews)

### End-to-End Verification & CI
- **Task definition**: `Run isolated test DB roundtrip suite, browser tests and verify CI passes.`
- **Top ranked skills (relevance logit)**:
  - `browser-testing-with-devtools`: -4.98822
  - `webapp-testing`: -8.81154
  - `product-verification`: -8.95184
  - `babysit-pr`: -9.79768
  - `jev-search`: -10.41516
- **Skill Laya adjudication**: `selected=None`, `reason=insufficient_evidence`
- **Model Laya adjudication**: `selected=None`, `reason=insufficient_evidence`
- **Assigned Executor**: `antigravity/gemini-3.8-flash-high` (Primary implementation)
- **Assigned Reviewer**: `pi/kilo/nvidia/nemotron-3.5-super-vl:free` (Frozen diff reviews)
