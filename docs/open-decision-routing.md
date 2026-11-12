# Local decision routing

The open-source replacement runs locally without a Vercel, TypeSafe, or other API key. It is a development recommendation tool, separate from the FinOS application and worker. It does not execute agents, approve changes, post accounting entries, or modify provider configuration.

## Installed runtime

Windows runtime: `%LOCALAPPDATA%\finos-decision\venv\Scripts\python.exe` (Python 3.11).
Weights and download manifests: `%LOCALAPPDATA%\finos-decision\models`.
No model weights, virtual environment, or credentials are stored in the repository. There is no persistent model server consuming memory after a command exits.

- Decision model: [Laya English](https://huggingface.co/convaiinnovations/laya), Apache-2.0, revision `85cc74ddae6109077ebe2853a9b3077fb6606a78`.
- Relevance model: [ms-marco-MiniLM-L6-v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2), Apache-2.0, revision `233902d25c440f23af6f7d6e94d2946bac0bee0a`.
- Runtime: Laya 0.3.20, PyTorch 2.15.0+cpu, Transformers 5.22.2. Dependencies are pinned in `scripts/decision/requirements.txt`. Initial compatibility pins were upgraded after a dependency audit; the upgraded runtime reproduced the smoke results.

Laya's model card warns that its base checkpoint performs poorly on general zero-shot decisions. This setup therefore uses MiniLM to rank supplied descriptions, then checks only the top three with Laya in both option orders. Unstable or weak decisions abstain. The probability threshold is a conservative policy, not calibration evidence. The checkpoint has a temperature warning for 11+ options; this adapter never supplies more than four options, and makes no local calibration claim for any option count.

## Reproduce setup and inference

From the repository root, with `uv` installed:

```powershell
& .\scripts\decision\setup.ps1
$decisionPython = "$env:LOCALAPPDATA\finos-decision\venv\Scripts\python.exe"
& $decisionPython -m unittest discover -s scripts/decision -p test_route.py
& $decisionPython scripts/decision/evaluate.py "$env:LOCALAPPDATA\finos-decision" docs/review/open-decision-evaluation.json
```

Setup downloads only allowlisted JSON/tokenizer files, README files and safetensors from pinned Hugging Face revisions, without using saved Hugging Face credentials. It records SHA-256 hashes in the local manifests. Inference sets offline flags, uses local files, and disables remote model code. Downloads require network access; subsequent inference does not.

Input to `scripts/decision/route.py` is UTF-8 JSON on stdin:

```json
{
  "task": "Audit SQL tenant isolation and CSRF authentication.",
  "candidates": [
    {"id": "security-and-hardening", "description": "Audit authentication, CSRF and SQL tenant isolation.", "available": true},
    {"id": "frontend-ui-engineering", "description": "Build responsive accessible React layouts.", "available": true}
  ]
}
```

```powershell
& $decisionPython scripts/decision/route.py --input request.json --output result.json
```

`available` and `failed` must be booleans. Availability is supplied evidence: the model cannot verify credentials or quotas. Failed candidates, unverified candidates, and Codex are excluded deterministically. Candidate names never become executable commands. `selected: null` is an expected outcome; examine `reason` and the advisory relevance ranking.

For installed skills, refresh the existing resource inventory against allowlisted actual `SKILL.md` files:

```powershell
& $decisionPython scripts/decision/skill_catalog.py docs/review/agent-resource-inventory.json "$env:LOCALAPPDATA\finos-decision\skill-catalog.json"
& $decisionPython scripts/decision/route.py --input "$env:LOCALAPPDATA\finos-decision\skill-catalog.json" --output docs/review/open-skill-recommendation.json
```

The refreshed catalog covers 124 distinct installed skills; 62 paths were skipped because they were missing, outside the allowlist, oversized, or lacked supported metadata. Duplicate skill names are collapsed. This is not a claim to cover every skill in every provider's private runtime.

## Evidence and limits

`docs/review/open-decision-evaluation.json` stores real inference outputs on a small authored 14-case smoke set: twelve engineering requests and two unrelated/insufficient requests. Reported accuracy is limited to those fixtures. It is not an independent model benchmark or a basis for universal provider rankings. Initialization/model loading is additional to the per-request latency reported in each row.

`docs/review/open-skill-recommendation.json` records a real pass over the 124-skill catalog. Relevance logits are uncalibrated retrieval scores, not probabilities or measures of model competence. Catalog-only models in the larger provider inventory remain unverified; no invented quality ranking is assigned to them.

`docs/review/open-offline-verification.json` records a real recommendation with Python audit hooks rejecting socket connections and DNS lookups for the complete model-load-and-inference run.

`docs/review/open-decision-dependency-audit.json` records a pip-audit check of the installed pinned package set. The CPU-local build version is normalized to its upstream PyTorch version for advisory matching. No known vulnerabilities were reported at the check time; this is not a guarantee against undisclosed vulnerabilities.

Task text is capped at 160 Laya tokens, and each CPU request accepts at most 256 eligible candidates. Each shortlisted description has a 28-token decision budget; an oversized description forces abstention and is identified in `oversized_shortlist`. The complete input description is still used for bounded MiniLM relevance scoring. All scores and exact decision descriptions are visible. Inputs should be short task-specific evidence, not entire source files.

This tool is vulnerable to misleading or adversarial metadata. Reversed option checks do not establish prompt-injection resistance. Recommendations cannot grant permissions or replace code review, tests, runtime verification, or measured model evaluations. Do not put secrets or customer financial records in routing requests.
