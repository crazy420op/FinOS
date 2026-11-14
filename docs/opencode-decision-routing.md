# OpenCode Decision Transport (d3 / d3-flash / Clef)

Status: implemented and live-verified against the local OpenCode 2.3.0
service on 2026-11-14 with `d3`. `d3-flash` and `Clef` remain allowed through
the same typed path; the focused live check did not re-run them.

This document describes the supported, credential-safe way for FinOS tooling
to query the native decision models `tokenlab/d3`, `tokenlab/d3-flash`, and
`tokenlab/Clef`. The adapter is
[`scripts/decision/opencode_decision.py`](../scripts/decision/opencode_decision.py);
its focused tests are
[`scripts/decision/test_opencode_decision.py`](../scripts/decision/test_opencode_decision.py).

## 1. Why this is not the OpenCode CLI

OpenCode exposes a native one-shot route:

```
POST /api/experimental/generate/decisions
```

The installed CLI also has `opencode api post ... --data <JSON>`. That path
puts the request body, including prompts and evidence, into the client's
process argument list, and the CLI version in this checkout (2.3.0) has no
stdin body flag. Process arguments are visible to other local processes and
often end up in shell history, logs, and crash reports, so the adapter does not
use it.

T3 Code's orchestrator also does not discover these models for delegated
conversational tasks. They are single-turn classifiers with
`capabilities.tools: false` and `output: ["decision"]`, so delegation returns
`model_unavailable`. Relabelling them as chat or enabling tools would corrupt
their schema contract and is not a transport fix.

## 2. Transport

- Python standard library only: `http.client`, `socket`, `ssl`, `json`,
  `base64`, `urllib.parse`. No new package, SDK, or credential.
- The request body is sent as an HTTP request body over a validated loopback
  connection. It is not placed in a child process argument list, environment
  variable, temporary file, or log line.
- The service origin and the existing local credential are read from
  OpenCode's service state:
  `$XDG_STATE_HOME/opencode/service.json`, defaulting to
  `~/.local/state/opencode/service.json`. The state file supplies `url` and
  `password`.
- The credential comes from that state file. `OPENCODE_PASSWORD` and
  `OPENCODE_SERVER_PASSWORD` are only fallbacks when the state file has no
  password; an inherited stale value cannot override the running service
  credential.
- Authentication is HTTP Basic with username `opencode`, matching OpenCode's
  own local client. The credential is carried only in the `Authorization`
  request header and is never put in a URL.
- The endpoint is always `POST /api/experimental/generate/decisions` on a
  loopback host with an explicit port.

## 3. Fail-closed boundaries

The adapter rejects all of the following before or during transport:

- Non-HTTP schemes, missing ports, non-loopback hosts, and `localhost` names
  that resolve to any non-loopback address.
- Origins with embedded credentials, a path prefix, query, or fragment.
- Missing, empty, oversized, control-character, or non-ASCII service
  credentials.
- HTTP 3xx redirects are not followed, and non-200 statuses are errors.
- Proxy environment variables and platform proxy settings are not consulted;
  `http.client` connects directly.
- Request and response size caps (8 MiB request, 4 MiB response), finite
  positive timeouts, and bounded response reads.
- Empty, malformed, non-object, oversized, or server-error responses.

There is no CLI fallback and no insecure retry. Any missing credential,
network, status, size, JSON, or typed-response failure raises
`OpenCodeDecisionError` with a sanitized message. Error messages never include
the evidence, request or response body, credential, or server trace.

## 4. Typed contract

`ask_choice(name, instructions, choices, evidence, model="d3", provider_id="tokenlab", timeout=60)`
and
`ask_predicate(name, instructions, evidence, criteria=None, model="d3", provider_id="tokenlab", timeout=60)`
keep the existing interface. Allowed models are exactly `d3`, `d3-flash`, and
`Clef`; the default provider remains `tokenlab`.

The request is validated before any bytes leave the process:

- one unique, non-empty question name;
- `choice` questions have at least one unique string choice value;
- `predicate` criteria, when present, contain only string `true` / `false`
  labels;
- non-empty typed input parts, with text parts carrying text;
- valid JSON, within the request size cap.

The response is rejected unless it contains exactly one answer per requested
question, in request order, with no extra, duplicate, reordered, or mistyped
answers. For choices, the chosen value must be one of the requested values,
probability entries must be unique requested values, and every probability plus
`confidence` must be a finite number in `[0.0, 1.0]`. Predicate `probability` is
required and bounded; optional `confidence` is bounded. A per-question `error`
answer fails closed without echoing its reason or message.

## 5. Python usage

```python
from opencode_decision import ask_choice, ask_predicate

result = ask_choice(
    name="perf_strategy",
    instructions="Should we approve uiSnapshot pre-indexing?",
    choices=[
        {"value": "approve", "description": "Approve with benchmark gates"},
        {"value": "reject", "description": "Reject and defer"},
    ],
    evidence="Synthetic benchmark summary only.",
    model="d3",  # d3, d3-flash, or Clef
)
answer = result["data"]["answers"][0]
print(answer["choice"], answer["confidence"])

predicate = ask_predicate(
    name="invariants_preserved",
    instructions="Does the optimization preserve exact integer ledger balance?",
    evidence="Synthetic equivalence summary only.",
    model="d3-flash",
)
probability = predicate["data"]["answers"][0]["probability"]
```

Evidence is sent to the local OpenCode service and then to its configured AI
provider. The transport keeps it out of local process arguments and local logs;
it does not make the evidence private from the provider. Use synthetic or
redacted evidence only. Never send credentials, customer PII, bank account
numbers, tokens, or production records.

## 6. CLI usage

The CLI reads the full request JSON from a file or stdin. The request content is
never accepted as a command-line argument:

```powershell
# stdin: the prompt/evidence is not in the child process argument list
Get-Content request.json -Raw |
  python scripts/decision/opencode_decision.py --input - --output response.json
```

```powershell
# explicit request file; only its path is in the argument list
python scripts/decision/opencode_decision.py --input request.json
```

`--input -` reads stdin. `--output` is optional; otherwise the validated
response goes to stdout. The adapter creates no temporary files and prints no
credential or request body.

## 7. Verification

Offline focused suite (no network, all transport mocked):

```powershell
python -X utf8 -m unittest scripts.decision.test_opencode_decision -v
```

Result on 2026-11-14: exit 0, 36 tests run, 35 passed, 1 live test skipped.

Opt-in live `d3` smoke (actual local service, synthetic evidence only):

```powershell
$env:OPENCODE_DECISION_LIVE = '1'
python -X utf8 -m unittest scripts.decision.test_opencode_decision.LiveOpenCodeDecisionTests -v
Remove-Item Env:OPENCODE_DECISION_LIVE
```

Result: exit 0, 1 test passed in 3.7 s. Across the focused and live checks,
the transport asserts that:

- the request succeeds end to end through the native loopback route;
- the synthetic evidence is absent from argv, `GetCommandLineW`, environment
  values, logs, stdout, and stderr;
- the service-state credential is absent from argv, `GetCommandLineW`, logs,
  stdout, stderr, the response, and the endpoint repr, and the adapter adds or
  copies no credential into the environment.
- no child process or shell is spawned by the transport.

The real response is saved unchanged at
[`docs/review/decision-transport-live-2026-11-14.json`](review/decision-transport-live-2026-11-14.json).
The pre-implementation design consult is
[`docs/review/decision-transport-d3-2026-11-14.json`](review/decision-transport-d3-2026-11-14.json):
real `d3`, synthetic options, selected `loopback_http_basic` at
`0.9975192394118025` confidence (response id
`decision-kfYXH5luhInxV8YbWvye8U8oCWKwOKoE0cspZj1c`).

## 8. Limits

- Loopback HTTP is not TLS. The credential is protected from argv, env, temp
  files, logs, URLs, redirects, proxies, and error bodies, but a process with
  local machine access and the same user privileges can still inspect the
  loopback socket or the state file.
- The 8 MiB request and 4 MiB response caps are transport safety limits, not a
  provider token guarantee.
- `d3-flash` and `Clef` are allowed by code and covered by model validation, not
  by a new live transport run in this change. The old CLI smoke records are not
  evidence for this transport.
- This is an offline development aid. A decision model's answer is not a
  correctness or safety certification for FinOS.
