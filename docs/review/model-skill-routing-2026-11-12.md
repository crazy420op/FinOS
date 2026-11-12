# Model–skill routing review (2026-11-12)

Research sub-agent read-only discovery. Best fit for this task, not universal quality. No subagents, no Codex invocation, no credential/auth reads, no installs, no server launch, no model inference outside T3. No edits other than this report.

## Discovery counts

- `opencode models` (local CLI inventory, Codex-labelled providers excluded): **492 models** across 9 providers — openrouter 361, opencode 44, anyapi 32, nvidia 20, cohere 17, groq 7, sambanova 6, respan 4, jev-ai 1. No `codex` provider present; `opencode/gpt-5.3-codex*` are opencode-labelled only.
- `~/.config/opencode/opencode.jsonc`: **400 model entries marked `disabled": true`**, including `jev-ai/jev`. `disabled_providers: []`. Respan models are not flagged disabled but require `RESPAN_API_KEY` — key not read, live access unverified, not an actual account.
- Skill roots scanned (SKILL.md frontmatter/metadata only): **255 SKILL.md files** — `.agents/skills` 71, `.claude/skills` 73, `.config/opencode/skills` 33, `.codex/skills` 73, `.hermes/skills` 0 — about 73 unique skill names. Prior inventory (`docs/review/agent-resource-inventory.json`, 2026-11-11) catalogued 8861 models / 350 skills / 180 unique names / 237 providers; catalog-only, not verified working.
- Priority skills present: `api-and-interface-design`, `security-and-hardening`, `debugging-and-error-recovery`, `test-driven-development`, `product-verification`, `council`, `code-review`, `code-simplification`, `code-review-and-quality`, `xlsx` (spreadsheet/database-adjacent), `jev-model-routing`, `jev-skill-select`. No dedicated `database` skill.

## JEV availability — not live

- `jev`, `jevkit`, `hermes-jev`: none on PATH. `~/.hermes/jev` absent. `~/.config/jev` absent.
- `jev-ai/jev` exists in the opencode catalog but its config entry is `"disabled": true`. No credentials read; no live JEV classification performed (prior inventory: `cliOnPath: false`, `liveClassificationPerformed: false`).
- **Do not claim a live JEV rank.** JEV routing/skill-select SKILL.mds describe behaviour only; this machine cannot execute them. Routing decisions below are manual/static, not JEV-invoked.

## Operational ranking (primary → fallback), by work type

All grounds are harness availability + prior recorded outcomes, not invented benchmarks.

| Work type | Primary | Fallback | Grounds |
|---|---|---|---|
| Implementation — code-first high-security APIs, interfaces | antigravity `gemini-3.8-flash-high` | Pi `kilo/nvidia/nemotron-3.5-super-vl:free` | antigravity: enabled harness, successful implementations, independent provider, completed independent source review (inventory modelSelection). Pi: enabled harness, high reviews, domain/integration audit. |
| Debug / test / TDD | antigravity `gemini-3.8-flash-high` + `test-driven-development`/`debugging-and-error-recovery` skills | Pi `nemotron-3.5-super-vl:free` + same skills | Same enablement grounds; skills add structure, not model quality. |
| Security review | antigravity `gemini-3.8-flash-high` + `security-and-hardening` | Pi `nemotron-3.5-super-vl:free` + `security-and-hardening` | High-security API scope; codex excluded; no live JEV security rank claim. |
| Stress / testing | antigravity `gemini-3.8-flash-high` + `product-verification` | Pi `nemotron-3.5-super-vl:free` + `product-verification` | Enabled harness only; no stress benchmark run. |
| Routing decisions | Static manual lane rules (small/medium/high/escalate per `jev-model-routing` SKILL.md thresholds) | Keep current model; escalate to person on open decisions | JEV not available; no live rank claimed. |

## Exclusions / do-not-retry / unverified

- Do not retry failed AnyApi models; they sit on the AnyApi `doNotRetryFailedModels` follow-up list. AnyAPI `GoogleFlashLite` is supplied-evidence advice only; unsupported race claims disproved.
- Qwen official new model: unadvertised locally — not selectable. OpenCodeZen: free quota exhausted — unavailable. `opencode/deepseek-v4.1-flash-free`: quota exhausted, unavailable at final recheck (inventory).
- Recorded as disabled/unverified, not actual accounts: respan (key-unverified), cohere/groq/nvidia/sambanova models flagged disabled in config, `jev-ai/jev` disabled, AnyApi failed models, OpenCodeZen.
- `openrouter/*` catalogue entries are catalog-only; credentials/live inference not verified.

## Limits

- No model invoked; no live performance or quality numbers measured here. Rankings are task-specific operational fit based on enablement and prior recorded outcomes, not universal quality. Local legacy JEV engine hash-mock scores are not used as evidence.
- Word count under 900. Skill metadata read frontmatter only; provider model lists read via public CLI/cache only.
