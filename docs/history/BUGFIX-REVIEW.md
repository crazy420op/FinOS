# Bug review and simplification — 11 November 2026

Applied the requested code-review, code-review-and-quality, code-simplification and debugging workflows. Three independent non-Codex audits covered client recovery, server/accounting boundaries and frontend complexity. Existing UI and palette work remains intact and uncommitted.

## Confirmed and fixed

1. Successful POST followed by failed state refresh threw away the confirmed result, leaving create forms open. Command results now return after confirmed success; failed refresh sets a persistent warning, blocks new commands and offers a read-only retry. HTML gateway failures retain their HTTP status. The conflict's original error survives a failed recovery fetch.
2. Multiple clicks could send simultaneous commands to the same endpoint. A pending-request guard rejects the second attempt until completion, with cleanup on success or failure.
3. A command refresh could overwrite settings waiting for autosave. Server snapshots now preserve dirty local settings; authoritative hydration does not echo back as a settings write. Settings requests run serially, failures keep the draft and show the server message, and a retry action is available. Serialization is intentional: aborting an HTTP request cannot undo an already-started database transaction.
4. Concurrent GETs could observe mutations to the cached domain store before database persistence committed. Commands now use a private hydrated working copy, published only after commit. Tests prove reads retain the old state during a pending or rejected commit. The copy adds memory/CPU proportional to workspace size; no performance benchmark is claimed.
5. Common JSON commands previously read unbounded bodies. A streamed byte limit now protects the shared parser and settings; Copilot enforces its smaller cap while reading. Oversized bodies return 413. The 12 MiB JSON ceiling accommodates typical imports within the existing 5 MiB CSV budget plus JSON escaping/metadata. Follow-up migrated the remaining invoice-post, GST-review and sign-in readers. Sign-in has a 16 KiB ceiling; malformed sign-in JSON now returns 400 instead of 500. Optional action bodies still accept empty input, but malformed nonempty JSON is rejected rather than silently treated as an empty command. Copilot JSON null now returns a useful input-validation message rather than a TypeError.
6. Removed duplicated CSRF parsing and three copies of module-then-create orchestration. Provider failure messages in Sales/Collections now include the actual API error. This changes no provider capabilities or financial formulas.

## Verification

Final provider-reader closure: a reviewer found that the earlier request.json/text search missed req.json(). Migrated UPI link generation, e-invoicing, reminders and UPI verification to jsonBody as well; four parameterized endpoint tests failed before this migration and pass afterward. The test stubs isolate authentication/snapshot access and never invoke real providers. A variable-name-independent search for zero-argument json/text/arrayBuffer/formData calls under API route source now returns no matches. Latest root suite: 149 tests pass; six existing Edge tests passed on the full recovery/capture changes. The provider-only migration does not change those browser flows. TypeScript, focused lint, whitespace check and final production build pass. Earlier counts below record intermediate checkpoints.

The original command-result, HTML-error, settings-overwrite, double-submit and server visibility cases were reproduced with failing tests before fixes. The focused stale-workspace mutation guard was temporarily disabled; its regression test failed, and the original file was restored from exact bytes. Request size limits are new hardening covered by boundary and 413-mapping tests.

Latest unit/server suite: 145 passing. Latest Edge suite: 6 passing, including a confirmed invoice response followed by refresh failure: form closes, refresh warning appears, read-only retry clears it, only one POST is sent. Browser API responses are isolated fixtures; no real financial writes were performed. TypeScript, focused lint and final production build pass. The first build caught BigInt literals in a new test against the app's older TypeScript target; changing them to BigInt() constructors fixed that, and both compilation and workspace tests were rerun successfully.

## Adjudicated or retained

- Rejected unsupported P0 labels for JSON serialization and mocked UI tests. Settings contain JSON-compatible data, and the browser suite explicitly tests the shell rather than backend contracts. No new deep-equality dependency is needed.
- Retained the tested dialog focus behavior; the speculative accessibility regression was not reproduced.
- Retained PartnerPortal rather than deleting a large future-facing module without a product decision. Its partner state also feeds Settings/persistence; the claim that it is exclusively used by that module was not established.
- Numeric trigger increments use a functional Zustand update; the claimed lost-increment race was not demonstrated.
- The client guard is not a complete exactly-once guarantee across lost POST responses, page reloads or multiple clients. Durable retry-intent handling remains a broader limitation; no such guarantee is claimed.
- Settings write serialization covers this browser instance, not cross-client concurrent editing. No cross-client settings conflict protocol was added.

## Independent fix reviews

Antigravity approved the client recovery and simplification changes at 9.6/10 with no concrete blockers. Its claim that the server deduplicates a new retry after a lost POST response is not accepted: the client generates a new key for each invocation, so a new attempt is not guaranteed to deduplicate. The documented unknown-outcome limitation above remains. The approval applies to this bounded fix pass, not an assertion that the entire financial product is production-certified.

OpenCode independently passed 139 tests, typecheck, lint and build and approved at 9/10 with no blockers. Its optional null-input and remaining unbounded-reader observations were implemented with failing-then-passing regression cases. Its claimed worst-case JSON escaping of only 2x is not universally true for all control characters; the 12 MiB JSON limit is an intentional total envelope limit, not a guarantee that every possible 5 MiB control-heavy string fits. Typical CSV imports remain supported. The optional cache invalidation optimization was left alone because correctness is already established and avoiding needless change is preferable.

The follow-up OpenCode review remained 9/10 and approved the bounded set, but identified the four req.json readers missed by the parent's narrower scan. Those mechanical migrations were then completed and regression-tested directly by the parent; no new reviewer score is invented for them.

## JEV

Called the supplied evaluate() engine with correctness impact 0.5, reproducibility 0.3, maintenance benefit 0.2. It ranked cleanup, server boundaries, settings and mutation recovery in that order. The engine is a generic deterministic name-hash mock, so actual reproduced severity overrode that ranking: financial outcome and settings recovery were fixed first. Its numbers are not evidence of safety or model capability.
