# Task-Specific Model Comparison (2026-11-13)

Research sub-agent, read-only. No app edits, no commits, no delegates, no chat-model CLI execution, no secret reads, no provider-setting mutation. Owned files: this report and the new `task-model-comparison-2026-11-13-laya-rerun.json`. Advisory rerun used the authorized local Laya runtime (`scripts/decision/route.py`, pinned offline revisions) with bounded, task-specific input only. JEV mock scores were not used as evidence (CLAUDE.md: the local JEV engine is a deterministic mock).

## 1. What the 2026-11-13 scan actually did — exclusion failures

`scripts/decision/run_job_routing_2026_11_13.py` is the source of the "Gemini for every job" pattern. Verified defects:

1. **Candidates hand-limited to three** (script lines 65–87). The live T3 catalog (223 models, 9 providers, queried today) and the 8,861-model / 237-provider local inventory were never scanned for this run. The scan's own doc (`docs/open-decision-routing.md`) says catalog-only models remain unverified — but the routing doc then presented a 3-model comparison as a broad audit.
2. **Pre-baked role descriptions** decided the outcome. The three hand-written descriptions included `"Primary TypeScript API, database, UI and integration implementation."` — lexically and semantically matching all six task strings. Laya's pre-threshold choice was that blurb in 4 of 6 domains (e.g. GST: 0.5897 forward / 0.686 reverse — the strongest signal in the entire run), and MiniLM ranked it #1 for inventory_api_ui with an outlier logit (-5.61 vs ~-11 for the rest). The tool was measuring the blurb against the task, not capability against the task.
3. **Prohibition not enforced in code.** `route.py` filters only the substring `codex` (`provider + '/' + key`). The output JSON's `prohibited_providers: [codex, kimi, moonshot]` was honored only because the hand-written list omitted Kimi/Moonshot; nothing in code would have excluded them.
4. **Abstentions overridden silently.** Laya abstained on all six domains (5× `insufficient_evidence`, 1× `option_order_disagreement`), yet the summary table records `Primary: gemini-3.8-flash-high` for all six. The override lives only in the MD generator (line 177), not in the evidence.
5. **Skill counts inconsistent across artifacts**: 87 skills here vs 124 in `docs/open-decision-routing.md` (same machine, same inventory) vs 255 SKILL.md files / ~73 unique names on 2026-11-12. The `discover_skills()` root list misses directories the other two scans use.
6. **"Verified bootstrap model" overstates evidence.** `antigravity/gemini-3.8-flash-high` is not in the T3 catalog and not in the local OpenCode config; its enablement evidence is the 2026-11-11 inventory note ("enabled harness … completed independent source review"), not a fresh check.

## 2. Verified machine state (queried today, read-only)

- **Live T3 catalog**: 223 models / 9 providers — openrouter 134, opencode 37, anyapi 18, nvidia 11, cohere 9, sambanova 5, groq 4, respan 4, jev-ai 1. Catalog statuses are metadata (alpha/beta/deprecated/active), **not** quota verification.
- **Local OpenCode config** (`~/.config/opencode/opencode.jsonc`): **400 of 400 model entries carry `"disabled": true`** — openrouter 340, opencode 29, nvidia 14, cohere 7, sambanova 5, groq 4, jev-ai 1; `disabled_providers: []`. No local OpenCode chat model is enabled today. This refutes the framing that gemini was "the only enabled option": locally, *nothing* in that harness is enabled; the two verified-live seats are external harnesses (antigravity, pi/kilo) plus the T3 harness running this audit.
- **Quota-failed (recorded 2026-11-12, not retried)**: `opencode/deepseek-v4.1-flash-free` (free quota exhausted; also now disabled in config), OpenCodeZen free quota, AnyApi `doNotRetryFailedModels` list.
- **Key-unverified**: respan (key not read; not disabled but unverified).
- **Local inventory (2026-11-11, catalog-only)**: 8,818 catalog-only + 43 locally-listed-unverified. Family sizes: qwen 1092, glm 761, deepseek 667, gemini 602, kimi 416 (prohibited), codex 213 (prohibited), minimax 295, nemotron 162, stepfun 75, command-a 20.
- **Laya runtime present**: Python 3.11.16 venv, both pinned safetensors present, offline. Load warning observed: *"invalid temperatures or values outside [0.5, 5] … Treat confidence from the affected entries as uncalibrated."*

## 3. Candidate ledger (eligibility per policy: no Codex/Kimi/Moonshot; JEV mock excluded)

| Family | Verified usable (recorded work) | Disabled locally | Quota-failed | Catalog-only eligible |
|---|---|---|---|---|
| Gemini | `antigravity/gemini-3.8-flash-high` (invoice PDF + reminder jobs implemented) | all `opencode/*`, `openrouter/*` gemini entries (400-entry blanket disable) | — | anyapi gemini-3-flash/pro-preview; opencode gemini-4-hydrogen/3.8-flash; openrouter gemini-4-hydrogen/3.8-flash/~gemini-pro-latest; sambanova gemma |
| Nemotron | `pi/kilo/nvidia/nemotron-3.5-super-vl:free` (security + persistence audits) | opencode/openrouter/nvidia nemotron entries | — | nvidia nemotron-3.5-super-vl-120b-a12b; openrouter nemotron-3.5-super-vl:free; inventory nemotron-3-ultra-550b |
| Step (StepFun) | T3 harness itself (`nvidia/stepfun-ai/step-5-preview`, executed this audit) | — | — | openrouter step-5-preview, step-3.7-flash, step-3.5-flash; inventory 75 entries |
| DeepSeek | — | opencode deepseek entries | `opencode/deepseek-v4.1-flash-free` (do not retry) | anyapi deepseek-v4-flash/pro/chat; nvidia deepseek-v4.1-flash; openrouter v4.1-flash-1017/v4-pro-0813; sambanova DeepSeek-V3.2 |
| Qwen | — | opencode/openrouter qwen entries | — | groq qwen3.8-27b (**beta**); openrouter qwen3.8-max-prime/omni-flash/3.6-flash; inventory 1092 entries |
| GLM (z-ai) | — | opencode/openrouter/nvidia glm entries | — | nvidia glm-5.3-flash; opencode glm-5.3/glm-5.3-flash; openrouter glm-5.3-flashx-legal/glm-4.5-air |
| MiniMax | — | opencode/openrouter minimax entries | — | nvidia minimax-m3.1-flash; opencode minimax-m3.1-flash-free; sambanova MiniMax-M3 |
| Command A (Cohere) | — | **cohere 7/7 disabled** | — | cohere command-a-plus-05-2026; openrouter command-a-plus; anyapi command-r-plus |
| Other eligible | — | sambanova 5/5, groq 4/4, jev-ai 1/1 disabled | OpenCodeZen | anyapi claude/gpt-5.4/mistral/sonar; openrouter claude/grok/llama/mistral; non-codex `gpt-5.5*` — no recorded work, not shortlisted |

## 4. Why Laya abstained everywhere, and the description-bias proof

Laya sees only task text vs the **28-token truncated candidate description**; MiniLM ranks by metadata relevance. Abstention causes, all verifiable: (a) uncalibrated probabilities — the checkpoint even ships invalid temperatures (runtime warning above); (b) the 0.60 order-robust confidence policy in `adjudicate()`; (c) descriptions that carry no task-relevant capability signal. Abstention means *metadata cannot decide assignment* — not that no model fits.

Advisory rerun with 13 broad candidates and **metadata-only descriptions** (no role claims), same six tasks, same tool: Laya abstained on all six again — but the relevance top spot no longer collapses to one model:

| Domain | MiniLM top-3 (rerun) | Laya |
|---|---|---|
| Database & accounting | pi/nemotron · step-5-preview(nvidia) · glm-5.3-flash | option_order_disagreement |
| GST / IRN backend | pi/nemotron · antigravity/gemini · qwen3.8-max-prime | insufficient_evidence |
| Inventory API+UI | groq/qwen3.8-27b · command-a-plus · antigravity/gemini | option_order_disagreement |
| Compact UI | qwen3.8-max-prime · pi/nemotron · minimax-m3.1-flash | no_suitable_candidate |
| Security | pi/nemotron · step-5-preview · antigravity/gemini | insufficient_evidence (only order-stable domain: 0.3705 fwd / 0.4025 rev for pi/nemotron) |
| Verification & CI | pi/nemotron · antigravity/gemini · step-5-preview | option_order_disagreement |

Contrast with the prior scan: with the hand-written role blurb, Laya's pre-threshold choice was the gemini description in 4 of 6 domains and the MD hard-coded gemini primary in 6 of 6 despite abstaining; with metadata-only descriptions, gemini tops the relevance ranking in **0 of 6** (pi/nemotron tops 4, qwen variants top 2) and Laya never selects it. Same tool, same tasks, different input framing, different winner — the prior outcome was manufactured by the description author. Full evidence: `task-model-comparison-2026-11-13-laya-rerun.json`. The rerun also confirms the skill-side nonsense (e.g., GST ranked `council`/`full-send`/`sol-loop`, trigger-word skills whose entire description is "Trigger this if the user says …").

## 5. Task-specific shortlists (recorded evidence only; no invented benchmarks)

1. **Database & accounting residuals** (upsert collision, GSTR overstatement, isolated migrations) — *Implement:* `antigravity/gemini-3.8-flash-high` (only model with recorded persistence/implementation work in this repo). *Review:* `pi/kilo/nemotron` (recorded persistence audits). *Second implementer once quota verified:* nvidia-hosted `deepseek-v4.1-flash` or `glm-5.3-flash` (catalog-active, reasoning, 1M context). Skills: `deprecation-and-migration`, `test-driven-development`, `debugging-and-error-recovery`.
2. **IRN backend / GST** (current Nemotron-Ultra-on-Pi slice) — *Keep Pi Nemotron* as implementer: continuity plus recorded persistence/security audits match this task's invariants. *Reviewer must be a different family:* `antigravity/gemini-3.8-flash-high` (recorded independent implementation work). Do not move the slice mid-flight for routing aesthetics. Design objections the implementer must fix (verified read-only in `src/lib/server/gstOperations.ts`, `packages/integrations/src/einvoice/irn/nic-adapter.ts`):
   - **No sim fallback in production** is correctly fail-closed (line 405), but `getProviderAdapter()` returns `null` on *every* branch — NIC/GSP wiring is unimplemented, so production currently always fails closed with 501. An implementer tempted to "make it work" by defaulting to the simulation adapter would break the invariant.
   - **Cross-process idempotency before request** is ordered correctly (claim at line 378 precedes the provider call at line 440), but atomicity lives in `workspace.services.idempotency` shared with `gstJob.ts`/`reminderJob.ts` — verify its DB-level uniqueness, don't assume it.
   - **Unknown outcome**: the provider catch-all maps every thrown error to `FAILED retryable:false` and hardcodes `httpStatus=200` on success (lines 441–444). A post-receipt timeout must classify `UNKNOWN_OUTCOME` or the durable resend block never fires. Also `persistIrnOperation` hardcodes `provider_name "SIMULATION"` and `operation_type 'IRN_GENERATE'` (lines ~202–206), mislabeling live NIC/GSP and future cancel/status rows; and `reconcileIrnStatus` only looks up status when the UNKNOWN_OUTCOME payload already contains an IRN — a pre-response timeout leaves no document-number search path.
3. **Inventory APIs + UI** — No recorded inventory work by any model, so evidence does **not** justify defaulting to gemini again. *Pilot:* nvidia-hosted `deepseek-v4.1-flash` / `glm-5.3-flash` on one API slice behind a quota smoke check, gemini as recorded fallback; *review:* pi/nemotron. Skills: `api-and-interface-design`, `product-verification`, `frontend-ui-engineering`.
4. **Compact original UI** — *Keep `antigravity/gemini-3.8-flash-high`*: recorded invoice-PDF UI work in this exact interface, and the compact-interface decision (`REDESIGN-RESET.md`, `PALETTE-DECISION.md`) makes surface continuity the evidence-supported criterion. Skills: `frontend-design`, `code-simplification`.
5. **Security & multi-tenant** — *Audit:* `pi/kilo/nemotron` (recorded security audits; the only order-stable Laya preference in the rerun). *Fixes:* gemini implement + `careful`; optional second adversarial read from nvidia `glm-5.3-flash` (catalog-active). Skills: `security-and-hardening`, `product-verification`.
6. **E2E verification & CI** — No recorded browser/CI work by any model; evidence names no winner. *Execute:* the T3 harness (verified live, ran this audit) for CI verification, pi/nemotron as reviewer per `durable-jobs-review-history.md`; browser runs need Edge per CLAUDE.md regardless of model. Skills: `webapp-testing`, `browser-testing-with-devtools`, `ci-cd-and-automation`.

## 6. Assignments / evidence / unknowns (concise)

- **Assignments (recommended, human-approved):** DB residuals → gemini implement / pi-nemotron review. GST IRN → keep Pi Nemotron implement / gemini review + the four design objections above. Inventory → pilot DeepSeek or GLM (nvidia-hosted) after quota smoke / pi review, gemini fallback. UI → gemini. Security → pi audit / gemini fixes. Verification → T3 execute / pi review.
- **Evidence:** live T3 catalog 223 models/9 providers; local config 400/400 disabled; 2026-11-11 inventory 8,861 catalog-only; recorded completed work limited to gemini (implementation) and pi-nemotron (audits); Laya abstained 6/6 in both scans; temperature-uncalibrated runtime warning.
- **Unknowns (verify before assigning):** live quota/auth for every T3-catalog model named (catalog status ≠ usability); the Pi harness's current model list and whether "Nemotron Ultra" there is `nemotron-3-ultra-550b` (catalog-only in inventory) — not re-verifiable via T3 metadata; `workspace.services.idempotency` atomicity; whether antigravity/pi harness enablement recorded on 2026-11-11 still holds (no fresh check possible from T3).
- **Not done:** no quality benchmarks exist for any candidate; every ranking above is harness-availability plus recorded outcomes, never a capability score.