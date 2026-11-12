# FinOS redesign reset

## Accepted scope

The user rejected the Bahi UI on 11 November 2026 and requested the previous UI and UX as the reference for improvement. The 19 tracked files changed by that attempt were restored from HEAD. No database or authentication data was reverted. Changes remain uncommitted.

## Current design contract

Preserve full readable navigation, compact business forms, useful dashboard metrics, dense operational tables, existing shortcuts, and financial workflows. Improve hierarchy, spacing, responsive behavior, accessibility, discoverability, and component consistency. Reject paper/book metaphors, serif display headings, decorative stamps, narrow abbreviation navigation, and the previous fixed-five-position requirement.

The prior design briefs, system, progress file and designs directory record a rejected attempt. They are not implementation instructions. Requirements tied to accounting correctness remain valid; visual and UX decisions need reevaluation against the original application and latest user request.

## Requested skills

Apply api-and-interface-design, uxui-workflow, frontend-ui-engineering, code-review, code-review-and-quality, code-simplification, context-engineering and council. JEV also ranks additional relevant skills, with evidence and task relevance determining applicability.

## Model routing

Use non-Codex providers only for delegates. OpenCode, Antigravity and Pi are currently enabled. Claude, Grok, fx, Kiro and Muse are disabled. Catalog search is capped; discovered models must not be described as an exhaustive catalog unless all omitted entries are resolved.

JEV at the supplied path is a deterministic mock using hashes of option names. Its scores are recorded as requested, not treated as measured capability or visual evaluation. Filter unavailable models and models unsuitable for the task before routing work. Three read-only council delegates are assigned across OpenCode, Antigravity and Pi at high reasoning where supported.

## Next work

Collect council feedback. Reconcile recommendations against source and contracts. Create three visual directions building on the original UI, evaluate them with JEV and source-backed review, then implement in bounded slices with explicit file ownership. Review resulting changes and verify runtime behavior before claiming completion.

## Active implementation

- Parent owns Sidebar.tsx and app/page.tsx: preserve full labels, improve active/focus states, replace static period footer with selected context, and use existing Radix Sheet for accessible mobile navigation.
- Beam through OpenCode owns globals.css and fui.tsx: restrained refinement of the original shared styling.
- GLM through OpenCode owns Topbar.tsx and Dashboard.tsx: practical hierarchy, real period data, working quick capture and removal of fake status claims.
- Council reviews remain read-only. OpenCode review scored the restored baseline 7/10; Pi via Kilo scored it 6.5/10. Pi recommendations about token colors and an abbreviation rail were rejected because they conflict with source evidence or the accepted scope.
- Pi FastRouter lacked an API key and Pi Cline lacked credits. Pi Kilo completed the third-provider review successfully.
