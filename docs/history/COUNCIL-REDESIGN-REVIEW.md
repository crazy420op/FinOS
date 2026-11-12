# Original FinOS evolution: council round 1

The council reviewed the restored original source, not the rejected Bahi design. These are baseline assessments, not approval scores for the new implementation.

| Delegate | Provider | Baseline score |
| --- | --- | --- |
| GLM 5.3 Flash | OpenCode | 7/10 |
| Gemini 3.8 Flash High | Antigravity | 7.2/10 |
| Nemotron Ultra | Pi through Kilo | 6.5/10 |

## Accepted findings

Preserve full navigation labels, compact forms, semantic emerald theme, useful metrics and charts, operational tables and keyboard shortcuts. Improve hierarchy and mobile navigation, remove unsupported status claims, replace hard-coded periods with actual data, and remove inert actions. Preserve financial and authentication contracts.

## Findings corrected against source

- Chart colors already use CSS custom properties; no replacement is necessary.
- ThemeToggle already has an accessible name.
- replaceState explicitly preserves activeModule, selectedPeriod and triggers. Claims that it necessarily wipes transient view state are not established.
- An icon-only navigation rail conflicts with the user's reference and is excluded.
- Full workspace refresh is the current authoritative synchronization contract. Incremental server changes need a separate interface design and are not part of visual polish.
- Do not change currency conversion or invoice defaults based only on quoted review snippets. Verify current callers, schemas and regression coverage first.

## Implementation slices

1. Restore original source and record rejected design status: complete.
2. Readable sidebar with actual workspace/period and accessible mobile Sheet: implemented; targeted TypeScript and lint checks passed.
3. Shared neutral/emerald tokens and compact components: implemented by Beam; component APIs unchanged.
4. Defer GST, Reports and Settings module code with documented next/dynamic named exports and explicit loading state: implemented.
5. Toolbar and dashboard hierarchy, real periods, fast capture and honest source-derived statuses: active GLM task.
6. Review the final combined diff and verify runtime rendering before completion.

No commit is authorized by this document. All changes remain available for local review.

## Implementation review: round 2

| Delegate | Score | Verdict |
| --- | --- | --- |
| GLM 5.3 Flash | 7.5/10 | Requested toolbar alignment fixes |
| Gemini 3.8 Flash High | 9.2/10 | Approved |
| Nemotron Ultra | 7/10 | Requested changes |

Verified fixes: right-align toolbar utility controls when search field is hidden; preserve visible search at every width with a compact button; restore balance chips from tablet width on a wrapping second row; associate period-fetch errors with the period selector; use canonical period formatting; avoid repeated loading announcement; add a skip link; use a memoized linear map for low-stock derivation; allow comfortable line height for KPI values.

Rejected claims: aria-current page is valid on a navigation button; Tailwind arbitrary shadows can contain CSS variables; decorative card borders are not automatically subject to non-text control contrast requirements. Do not reintroduce inert notification, profile, or membership controls to address review suggestions.

Production build and 122 server tests passed before these localized fixes. Subsequent TypeScript, focused lint and whitespace checks passed. Browser runtime verification remains outstanding; council viewport assessments are static code analysis only.

## Focused rechecks: round 3

GLM approved at 9/10 with no required changes. It confirmed capture triggers, canonical period helpers, loading announcements, accessible Sheet structure, and original navigation/dashboard preservation. Its low-stock description preceded the parent's linear-map optimization, which preserves the same last-encountered quantity semantics.

Gemini approved round 2 at 9.2/10. Pi approved its focused follow-up at 8.5/10 with a targeted Inventory optimization. Optional review notes do not authorize scope expansion or restoring the inert notification bell.

## Inventory follow-up

Inventory previously filtered the full movement list for every item. It now groups movements once inside useMemo and preserves each item's movement order, last running quantity/value, average cost, sale value, profit and reorder comparison. This addresses a pre-existing performance issue, not a redesign regression. TypeScript and focused lint passed. An equivalence experiment against the old calculation passed 200 deterministic cases, including empty and interleaved movements.

## Council result

### Latest independently assigned scores

| Reviewer | Latest score | Verdict |
| --- | --- | --- |
| OpenCode / GLM | 9.3/10 | Approve; independently reran 4 Edge tests successfully |
| Antigravity / Gemini | 9.6/10 | Approve; automated browser coverage reviewed, no required changes |
| Pi / Nemotron | 9.5/10 | Approve; no concrete remaining defects |

The strict all-above-9 target is achieved with these latest reviews. All requested council reviews are complete. OpenCode's remaining observations concern test-harness strictness and optional maintenance improvements, not blocking product defects. No commits or financial mutations were made. Earlier tables below preserve review history and do not represent the latest scores.

### Browser-verified review round 4

Follow-up: Pi independently approved at 9.5/10 after verifying the adjudicated findings and desktop period width. It found no remaining concrete defects. OpenCode approved at 9/10, withholding a point for manual-only accessibility coverage. Four automated Edge checks have since been added and pass; a fresh OpenCode and Antigravity review of that coverage is pending. Latest scores are 9.0 / 9.4 / 9.5, so the strict all-above-9 target remains open.

Antigravity/Gemini independently approved at 9.4/10 with no required defects. Its source assessment used the parent's browser evidence; it did not independently perform a full runtime audit. See BROWSER-VERIFICATION.md for actual coverage and diagnostic timeouts.

Pi initially scored 8.5/10. The desktop period selector was widened to 190px and verified at 1280px without document overflow. Other requested changes were rejected where the code already satisfied them (icon shrink protection, body exclusion in focus restoration), contradicted the intended emerald identity, or would create currency overflow. A fresh Pi recheck and OpenCode final review are pending. The requested all-above-9 target is not yet achieved.

| Delegate | Baseline review | Implementation review | Focused recheck |
| --- | --- | --- | --- |
| GLM 5.3 Flash | 7/10 | 7.5/10 | 9/10, approve |
| Gemini 3.8 Flash High | 7.2/10 | 9.2/10, approve | Not requested |
| Nemotron Ultra | 6.5/10 | 7/10 | 8.5/10, approve with Inventory follow-up implemented |

These scores reflect source review. No reviewer claimed browser runtime verification. Production build and 122 server tests passed on the combined UI; the final Inventory-only refactor also passes TypeScript, lint and equivalence checks. No commits were created.
