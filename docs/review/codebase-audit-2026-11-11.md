# Codebase audit and simplification, 11 November 2026

Status: audit, fixes, verification and final bounded independent rechecks complete. No commit, push, deployment or changes to the existing business database. Migrations and synthetic financial fixtures were exercised only in a dedicated disposable PostgreSQL container.

## Scope and evidence

The initial source inventory covered 360 code, test, migration, configuration and public-asset files; the follow-up adds one regression-test file, for 361 current fingerprints. Generated output, dependencies, environment files and credentials are excluded. See `source-inventory.json` for paths and SHA-256 fingerprints. A filesystem inventory is not proof that every line was deeply reviewed.

Three independent read-only reviews used non-Codex providers:

| Reviewer | Primary scope | Initial score |
| --- | --- | --- |
| OpenCode / DeepSeek V4.1 Flash Free, high | API, auth, workspace, database/migrations | 6.5/10 |
| Pi / Nemotron 3.5 Super VL, high | Domain, contracts, integrations, worker, scripts | 7/10 |
| Antigravity / Gemini 3.8 Flash High | Client, components, state, Copilot, browser tests | 8.5/10 |

These are reviewers' opinions about their scopes, not general model benchmarks. Reviewers inspected overlapping live working-tree snapshots while the parent implemented fixes, so some findings were already fixed when their reports arrived. The parent reproduced accepted defects before fixing them and checked callers before accepting recommendations.

Deep review covered auth, command/workspace persistence, input boundaries, high-use forms, client state, financial services, provider parsers and worker processing. Some route bodies, row mappers, later migrations and large supporting UI modules received only entrypoint/search or partial inspection. No exhaustive accessibility audit, live multi-process database stress test, external-provider integration test or real financial E2E posting is claimed.

## Confirmed defects fixed

1. **Settings read/write race:** an old workspace read could replace settings acknowledged after that read started. Reads now capture a settings revision; later acknowledged settings survive. The deferred-read test failed before the fix and passes afterward.
2. **Worker acknowledgement and retries:** asynchronous handlers were acknowledged before completion, rejected promises escaped retry handling, and dead-lettered jobs restarted at attempt one. Drains now await handlers, cap retries, and track terminal failures separately from successes. An in-flight guard also prevents overlapping drains from invoking an active message twice. Four regression tests cover these paths. This remains an in-memory demonstration worker, not a durable production queue.
3. **Ledger replay after close:** an explicit idempotent replay was rejected by the period lock before reaching its existing journal. Existing journals can now be returned without new audit/outbox writes; new postings still require an open period.
4. **HTTP response handling:** report reads exposed HTML parser failures and accepted successful responses with missing data. Reports, GST and Copilot reuse the shared response reader; useful HTTP/server errors are preserved.
5. **Lost-response command retry:** the client retains unresolved idempotency keys by business, endpoint and serialized payload within the current page session. Confirmed operations release their key so a later intentional identical operation is distinct. Reloads and other browser instances do not share this retry state.
6. **Stale-version server replay:** invoice, bill, receipt and batch bill-payment routes pass explicit replay identity. A stale version is admitted only for an existing, matching, unexpired record. The callback runs on a private copy and any attempted write rejects before persistence. New keys still fail the version guard. Top-level body `version` is excluded from new request hashes. Older persisted hashes made from a body containing `version` are not retroactively rewritten.
7. **Tax-profile consistency:** supplied place of supply must begin with a two-digit GST state code. Profile writes increment and lock `business_state` in the same transaction as the profile update. Other instances therefore rehydrate, and commands using old tax context fail their commit guard. Autosave propagates the returned version through a callback and now sends only changed slices and edited business fields, avoiding stale full-profile overwrites and unrelated version bumps. Both legacy state-code and place-of-supply formats are normalized; an empty state-code falls back correctly.
8. **Malformed cookies and origins:** malformed percent encoding now fails closed instead of throwing in both client and server readers. Logout shares the safe server cookie reader. Explicit origins must match scheme and host.
9. **Logout client:** the account menu now sends its CSRF token and redirects only after a confirmed logout; failures remain visible.
10. **Internal error disclosure:** deliberate boundary failures use `InputError` and retain 400 messages. Unexpected failures receive a generic 500 instead of leaking driver/implementation messages. Money, quantity and workspace-version boundary errors remain useful validation errors.
11. **First database write:** persistence creates a version row before taking its row lock, so a missing row cannot bypass first-writer serialization. Offline tests verify query ordering; a live PostgreSQL test with two repository instances confirms exactly one concurrent first commit succeeds.
12. **Authoritative settings reset:** omitted settings slices now fall back to initial defaults rather than retaining another workspace's partner/template/settings values. Deliberately preserved dirty drafts remain preserved.
13. **Personal theme:** the global theme toggle uses the existing next-themes local preference, without attempting an owner-only workspace settings write. Language was already local and did not need this change.
14. **Framing protection:** responses set `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `X-Frame-Options: DENY` and `nosniff`. Actual production `/login` response headers were checked. This is not a complete nonce-based script CSP.
15. **Email identity:** migration 017 adds uniqueness on `lower(email)`, matching login normalization. It aborts if existing case-variant accounts conflict, without choosing or deleting accounts. It was applied and tested only in the disposable test database; the existing business database was not migrated.
16. **Date/error boundaries and preflight:** all four idempotent posting routes validate business dates before domain mutation. Invalid dates and null line rows return safe 400 errors. Explicit OPTIONS handlers expose the existing CORS origin policy and include the missing workspace-version header; they return no business data and execute no mutation. Existing optional version parameters remain optional on these four routes, while period/import preconditions remain mandatory. Stale-key rejection statements apply when a version is supplied.
17. **Database test bootstrap/teardown:** the first real-Postgres run exposed inventory-child cleanup missing since migration 016. Corrected the child-first order and replaced blind DDL reapplication with the real checksummed migration runner. Repeated runs against the same isolated database pass. Two independent repository instances also verify that exactly one concurrent first commit succeeds.

## Behavior-preserving simplifications

- Reused canonical UTC date arithmetic in reminder logic; removed an unused private date helper.
- Replaced repeated response parsing with the existing shared reader.
- Simplified authoritative-settings fallback branches around one set of initial defaults.
- Centralized development, production and CI package-build commands. Worker build/typecheck now join the shared checks.
- Database roundtrip tests invoke the real ordered/checksummed migration runner, avoiding the previous hardcoded list that stopped at migration 014 and making repeated runs safe.
- Retained the exported PostgreSQL ledger adapter: absence of current application callers is insufficient evidence to delete a public package export.
- Retained defensive deep cloning and safe cache invalidation. Removing them without profiling or a carefully specified ownership boundary would trade proven isolation for speculative performance savings.
- The worker recheck suggested generic timeouts and acknowledgement pruning. Neither was applied: all shipped handlers are immediate demo stubs, retries after a timeout need cancellation/idempotency guarantees, and pruning delivery state while retaining outbox messages would requeue old work. The source now explicitly documents process-lifetime delivery state.
- The worker recheck also requested payload comparison inside `PostingInstruction.idempotent`. This flag's existing contract is source/action deduplication, and no production caller enables it. HTTP request-payload identity remains checked by the command idempotency service. The period-lock fix did not introduce this contract, and no new comparison policy was added.
- Pi's adjudication accepted these objections and approved the bounded fix, while grading the demo worker's production durability at 6/10. Its accompanying claim that migration 017 was missing was incorrect: the file, migration checksum ledger, unique index and successful real-database test were independently verified. Reviewer assertions are not treated as evidence without checking them.

## Dependency audit

Initial full-root audit: 14 findings, including two critical and one high. Upgraded the related Vitest toolchain to 4.1.12 and fast-xml-parser to 5.12.0 separately, with lifecycle scripts disabled during installation. Reviewed upstream migration/release notes and the lockfile changes. Vitest's config is now explicitly ESM (`vitest.config.mts`); package test globs exclude compiled copies by selecting source test files.

The final full-root audit currently reports **seven moderate, zero high, zero critical** findings in the transitive TypeScript ESLint/minimatch chain. Production-only audit reports zero. A dry run of non-forced npm remediation still selects affected lint versions, so no blanket or cross-major override was applied. These are developer/CI lint paths over repository-controlled inputs, not an exposed production endpoint. Review again by **18 November 2026**, or when a compatible upstream fix is published.

Sources: [Vitest 4 migration guide](https://v4.vitest.dev/guide/migration.html), [Vitest 4.1.12 release](https://github.com/vitest-dev/vitest/releases/tag/v4.1.12), [XML parser changelog](https://github.com/NaturalIntelligence/fast-xml-parser/blob/master/CHANGELOG.md), [minimatch advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249).

## JEV, Hermes, model and skill inventory

`agent-resource-inventory.json` contains 8,861 non-Codex model entries from local OpenCode public and Pi caches, across 237 catalog provider labels; these are not 237 configured accounts. It also records 350 skill files representing 180 distinct names, including installed plugin-cache skill metadata. No credentials were inspected and no global routing configuration was changed.

The old `jev-decision-skill/jev-engine.js` is a deterministic name-hash mock. It was evaluated over the catalog, but its arbitrary numerical output was discarded and **not** used as capability evidence or build guidance. The inventory records that rejection under `mockJev`. Hermes `jev-model-routing`, `jev-skill-select` and setup instructions were found and read. The `jev` executable and Hermes JEV plugin were not found in the inspected executable/plugin locations; no live JEV classification or all-model quality ranking is claimed.

Operational selection for this audit is role-specific: OpenCode for server review, Pi for domain/worker review, Antigravity for client review. All three were enabled by the harness and completed a bounded task at high reasoning settings where supported. OpenCode exhausted its free usage quota at the final server recheck; that failed attempt has no score or approval. A separate Antigravity server recheck completed under the user-authorized fallback policy and approved the bounded fixes at 10/10, with no concrete findings. Disabled Claude/Cursor/Grok/fx/Kiro/Muse harness providers were not invoked. Codex was excluded from delegated work as requested.

These model names are requested harness selections; responses did not separately attest an `executedModel`. Unequal review scopes and reviewer scores cannot establish a general capability leaderboard. Untried catalog entries remain unbenchmarked.

Skill priority for building: (1) review-agent/code-review/security for defect discovery; (2) debugging-and-error-recovery for reproduction; (3) code-simplification for verified behavior-preserving cleanup; (4) code-review-and-quality/council for independent rechecks. Hermes guidance supplied routing constraints, not fabricated classifier results. The explicitly requested skills were used directly.

## Verification and limits

- Production build and the final `npm run verify` pass, including package/worker builds, typechecks, lint and all test groups: root 192, domain 48, contracts 3, database 22, integrations 154, tooling 6. Total: **425 passed, zero skipped**.
- The initially skipped database cases were subsequently run in a dedicated PostgreSQL 16 container. Tests cover normalized-email uniqueness, migration checksums/repeated runs, full workspace persistence and concurrent first commits. The owned temporary container was stopped and automatically removed afterward; existing containers/business data were untouched.
- Browser suite: nine tests passed against isolated API fixtures on real Edge, including local theme behavior, Copilot HTML errors and CSRF logout failure.
- Lint: zero errors; twelve pre-existing warnings in generated `.zcode/workflow-runs` files.
- No external provider calls or writes to existing business data were performed. Migration 017 was verified in the disposable database only; deployment migrations remain unapplied.
- The existing expensive-password-hash login policy was not silently replaced with a new rate-limit policy. A trusted-ingress/global resource-limit design remains a deployment consideration; the reviewer identified this as a documented intentional tradeoff.
- Retry keys remain page-session scoped, and shared settings slices remain last-write-wins across clients. Business-profile requests now contain field deltas, reducing unrelated overwrites; this is not a general collaborative merge system. Broad UI role-adaptation and a durable production worker are not claimed as completed features.

## Council history and disposition

Three review rounds, followed by a fallback server recheck. Scores refer to different bounded scopes and are not directly comparable.

| Delegate | Round 1 | Round 2 | Round 3 |
| --- | --- | --- | --- |
| OpenCode / DeepSeek | 6.5/10 | 8/10 | No score: free quota exhausted |
| Pi / Nemotron | 7/10 | 8/10 | 6/10; approved bounded demo scope |
| Antigravity / Gemini, client | 8.5/10 | 9.2/10 | 9.8/10; approved, no findings |

Pi's lower final score reflects production-worker durability, which this demo worker does not provide. The source/action replay contract and delivery-state limits are documented; unsafe timeout/pruning changes were not added to satisfy a score. Its migration-file assertion was independently disproved as described above.

The failed OpenCode attempt is not an approval. The separate Antigravity fallback server review approved at **10/10**, with no concrete reproducible findings in the requested replay/profile/date/CORS boundaries. This is a source-and-test review of the bounded fixset, not a whole-project production certification. Completed checks and all 360 source fingerprints were rechecked after resumption; no source changed since the recorded verification run.


Final disposition: accepted reproducible defects are fixed and covered by regression checks. Remaining deployment/demo limitations and development dependency advisories are listed above; no undocumented all-model ranking or production-readiness claim is made.

## Follow-up requested after the initial sign-off

The user requested further fixes and independent scores above 9, including AnyAPI decision models. Scores remain independent opinions: no score is fabricated and no unsupported finding is implemented merely to raise a rating.

- Replaced only TypeScript ESLint's nested minimatch with patched 11.0.1 using a scoped override. Other consumers remain unchanged. Full and production audits now report **zero vulnerabilities**. Full lint and an actual TypeScript parser project-service/default-project glob probe pass; no blanket forced dependency upgrade was used. The earlier seven-advisory paragraph is the historical pre-follow-up state.
- Login now admits at most two concurrent requests per process, before database/password work, without queuing unbounded requests. Failure tracking is capped at 5,000 reserved identities; expired entries are reclaimed, active account lockouts are never evicted to admit an email spray. Capacity always releases in finally. HTTP overload returns 429 with Retry-After. Four new tests reproduce/prove these controls. Limits are per-process; trusted ingress controls remain appropriate for distributed deployments.
- Worker fixes: unknown events throw instead of being acknowledged, pending retry leases are rechecked at actual claim time, and each lease starts from the actual dispatch clock. Both worker construction and the demo entrypoint reject production use. Removed the redundant process-global handler deduplication set; the handlers are explicitly log-only stubs.
- Delivery state now keys by business plus message ID. A regression test first reproduced silently skipped work when two businesses used the same ID, and then passed after the fix.
- Twelve worker tests cover async acknowledgement/failure, retry limits, overlapping drains past zero and nonzero lease expiry, late handler registration, slow earlier work, tenant isolation and both production guards. A lightweight AnyAPI review's claimed expired-lease duplicate is disproved by the in-flight guard and explicit clock-advanced overlap tests. Its suggested warning-and-skip for unknown events was rejected because it would acknowledge lost work.
- Generated .zcode/workflow-runs transcripts are excluded from application source linting. No source rules were weakened. Lint now reports zero warnings as well as zero errors; unused lint-configuration imports were removed.

AnyAPI availability: advertised Opus 4.7, Opus 4.6 and DeepSeek R1 were rejected as nonexistent; Gemini 2.5 Pro, Gemini 2.5 Flash and GPT-4.1 Mini require a paid plan. They are recorded as failed and are not retried. Gemini 2.5 Flash-Lite ran successfully on supplied source/evidence. Its initial filesystem-access attempt did not inspect the repo, and no such inspection is claimed. Its advice is checked against code and tests, not treated as authority.

Latest verification: **437 tests passed** across root 204, domain 48, contracts 3, database 22, integrations 154 and tooling 6, plus **nine Edge browser tests**. The main verify run skipped the eight database integration cases before Docker was ready; all 22 database tests then passed on a fresh disposable PostgreSQL 16 container. Production build, root/package typechecks and typed-parser compatibility pass. Source inventory now fingerprints 361 files.

Follow-up auth/dependency council approved at 9.5/10. Worker council approved the fixes at 8/10 with no concrete defects, but deducted for prototype production limitations. A final tenant-isolation/documentation recheck is pending. AnyAPI Flash-Lite supplied-source reviews scored 7/10; their alleged expired-lease overlap is disproved by the actual in-flight guard and clock-advanced tests. Those scores are retained, not converted into approvals or inflated. Durable external delivery, cross-browser exactly-once intent and general collaborative settings merging are not shipped by these demo fixes. No existing business database was changed.

Follow-up cleanup status: the preview server was stopped. Docker became unavailable after the successful isolated database run, so removal of owned container finos-followup-20261111 (ID 5b301c2b17a15f1f5cbf08d4a306de359c89e5952bfdff029a89d5ad30c070e0) could not be confirmed. No other container was stopped or reset. Cleanup will be retried when the daemon responds.

The README and ADR-0001 previously described background PDFs/imports/notifications as implemented. They now distinguish the intended topology from current behavior: PDFs use an authenticated HTTP endpoint, imports use API commands, and the worker is a log-only demo that blocks production use. The next real background-job preference was requested from the user; no reminder delivery or other external side effect is enabled by this audit.
