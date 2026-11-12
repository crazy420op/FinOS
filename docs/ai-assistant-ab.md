# Approved local assistant A/B

Scope: visible assistant workspace, contextual help, local read-only explanations,
explicit action previews, exact action-to-filter binding, and existing list filters.
No external inference, new dependencies, financial writes, auth changes, schema
changes, deployment changes, or provider configuration changes are authorized.

## Work checklist

- [x] Add isolated assistant contracts and action-boundary regression tests.
- [x] Add authorized, bounded report reads and source-linked explanations.
- [x] Build workspace, context panel, dashboard briefing and mobile access.
- [x] Connect existing invoice/customer filter descriptors to existing filters.
- [x] Verify request isolation, failures, accessibility, regression checks and
      protected-file hashes against the pre-implementation working-tree baseline.
- [x] Close the review step per the user's instruction: non-Codex reviews were
      attempted but returned no usable verdict; stop waiting and finish checks.

## Verification and rollback

Run focused tests, npm run verify, npm run test:ui with isolated fixtures, and a
production build. Database tests require a dedicated disposable test database;
report skipped tests. Capture actual outcomes at completion.

Baseline: local temporary folder finos-ai-ab-20261112. Preserve all pre-existing
uncommitted changes. Disable isolated assistant source switches or reverse only
this task's edits; do not reset the working tree, restore a database, or change
production configuration. No commit, push, or deployment is authorized.

## Routing evidence

The local Laya/MiniLM router was run with short task-specific skill descriptions;
it abstained for insufficient evidence. Planning, security, UI engineering and
testing skills apply based on their documented scope. The requested JEV engine
was evaluated but is a name-hash mock. Its rankings do not authorize external
data transfer, select a safe design, or establish model quality.

## Implementation and evidence

Existing presentation files changed: app/page.tsx, components/CopilotPanel.tsx,
Sidebar.tsx, Topbar.tsx, modules/Sales.tsx, modules/Parties.tsx and lib/i18n.ts.
The existing shell browser test now verifies the local assistant's session
failure behavior instead of calling the old provider-backed panel.

Additions: components/ai (workspace hub, content, briefing and error boundary),
hooks/useAssistant.ts, lib/ai (contracts, session reads, exact action binding,
report projection and tests), and assistant/filter browser tests.

The expanded assistant never calls /api/v1/copilot or an external model.
Existing provider files and API endpoints remain unchanged. Opening an existing
form or export requires explicit selection and a fresh session permission read.
Report operations use their own fresh session check and existing GET endpoints.
Assistant prompts/results are not persisted. Reports retain exact monetary
strings and never calculate financial totals. Exceptions use fixed labels and
counts, with no automatic correction. Period status comes from the existing
period register. Client lock hints do not replace domain enforcement.

Verification performed:

- Final npm run verify -- --build --ui passed (package builds/typechecks, lint,
  tooling, server/package tests, production build and browser regressions).
  No dedicated FINOS_TEST_DATABASE_URL was configured.
- Final server suite: 424 passing, 11 database-dependent tests skipped.
- Package suites: domain 48, contracts 3, database 32 and integrations 154
  passing; 18 database-dependent package tests skipped.
- Tooling: 8 passing. Production build passed.
- Final full browser suite: 28 passing, with no browser tests skipped.
- Focused assistant unit tests: 42 passing, including a regression first shown
  failing for nullable non-control account metadata, then fixed in the adapter.
- Baseline SHA-256 comparison: 242 protected files unchanged, no unexpected
  existing-file changes. Invoice filter predicates match the baseline after
  normalizing only the selected filter variable name.

Source switches in lib/ai/types.ts disable assistant presentation/explanations.
The workspace also offers a session-only pause control. No package dependency,
model API cost, worker, migration or infrastructure was added. Existing-server
GET load increases only when users request explanations. No commits or
deployment were performed.

Limitations: database integration was not verified; report permissions are
conservative (all summaries require reports.view); multiple receivables control
accounts fail closed instead of being summed locally. Summaries show their
retrieval time and must be refreshed after financial changes. The old provider
endpoint remains available to existing API clients and retains its pre-existing
limitations; A/B does not expand its usage.

## Changed-file inventory

Existing files:

- src/app/page.tsx: assistant mounting and view state; existing financial
  dispatch/export handlers are preserved.
- src/components/CopilotPanel.tsx: local contextual content, desktop panel and
  mobile sheet with keyboard dismissal and focus restoration.
- src/components/Sidebar.tsx and Topbar.tsx: labelled assistant entry points.
- src/components/modules/Sales.tsx and Parties.tsx: consume existing filter
  descriptors; manual selection overrides the assistant filter.
- src/lib/i18n.ts: two assistant navigation labels, with existing locale fallback.
- e2e/shell.spec.ts: replace the former remote-copilot test with local
  permission-failure isolation coverage.

New files:

- src/components/ai/AssistantBoundary.tsx
- src/components/ai/AssistantBriefing.tsx
- src/components/ai/AssistantContent.tsx
- src/components/ai/AssistantHub.tsx
- src/hooks/useAssistant.ts
- src/lib/ai/actions.ts and actions.test.ts
- src/lib/ai/reports.ts and reports.test.ts
- src/lib/ai/reportContracts.test.ts
- src/lib/ai/session.ts
- src/lib/ai/types.ts
- e2e/assistant.spec.ts and assistant-filters.spec.ts
- docs/ai-assistant-ab.md

Non-Codex implementation agents completed the report adapter and existing-list
filter slices. Independent final review attempts produced no usable verdict;
the user instructed cancellation and completion of remaining checks. No
replacement review was started after that instruction. No independent approval
is claimed. Parent source inspection and executable checks are the final
verification evidence.
