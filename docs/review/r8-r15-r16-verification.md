# R8, R15 and R16 verification record

Date: 2026-12-01. Scope: `scripts/verify-loop.mjs`, `next.config.ts`,
`deploy/Caddyfile`, `deploy/compose.yml`, `Dockerfile`, `.github/workflows/ci.yml`
and their tests. No push, merge or deployment was performed.

## R8 — verification helpers

The two stale helpers now run executable assertions instead of reading source
text or a removed module:

- `checkNoMutationIds` runs the `catalog contains no mutation ids` leaf in
  `src/lib/copilot/resolver.test.ts`.
- `checkSourceLinks` runs the fixed-report-path leaf in
  `src/lib/server/ai/signals.test.ts`.
- `checkConsentGating` runs three route-test leaves.
- `checkTokenUsage` was removed (the referenced token module no longer exists);
  `zero financial data egress` now runs `node scripts/ai-eval.mjs`, which
  evaluates the canonical manifest against executed test results.

`node --test scripts/verify-loop.test.mjs` passes 5 tests, including a test of
the actual default spec `docs/proposals/safe-ai-release-evidence.md`. The
default spec is parsed and every criterion dispatches to an executable check
or an explicit `unsupported` result; no ENOENT is produced.

## R15 — CSP report-only baseline

`next.config.ts` keeps the enforced header unchanged
(`frame-ancestors 'none'; object-src 'none'; base-uri 'self'`) and adds
`Content-Security-Policy-Report-Only` with a same-origin script policy,
`report-sample`, `report-uri /csp-reports` and `report-to csp-endpoint`.
Development adds `unsafe-eval` as required by Next.js/React. The baseline uses
`unsafe-inline` because this app renders Next.js inline framework scripts
without a per-request nonce; promotion to enforcement requires nonces through
Proxy or hash-based SRI first. This follows the Modern Web Guidance security
guide's Phase 2 report-only workflow.

`deploy/Caddyfile` publishes `Reporting-Endpoints: csp-endpoint="/csp-reports"`
and accepts only `POST /csp-reports` with a 204 response. It does not log or
store report bodies, so PII cannot enter report telemetry. The report-only
header does not block sign-in, hydration or navigation; those flows are
covered by the existing UI/release gates and must be re-run before any
enforcement change.

## R16 — CI permissions and immutable inputs

Reviewed immutable references (commit signatures verified through the GitHub
API; image digests read from Docker Hub on 2026-12-01):

- `actions/checkout` v4.2.2 — `11bd71901bbe5b1630ceea73d27597364c9af683`
- `actions/setup-node` v4.4.0 — `49933ea5288caeca8642d1e84afbd3f7d6820020`
- `aquasecurity/setup-trivy` v0.3.1 — `81e514348e19b6112ce2a7e3ecbafe19c1e1f567`
- `aquasecurity/trivy-action` v0.36.0 — `ed142fd0673e97e23eac54620cfb913e5ce36c25`
- `node:22-bookworm-slim` (multi-arch) — `sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb`
- `caddy:2-alpine` (multi-arch) — `sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0`

The workflow sets top-level `permissions: contents: read`, every checkout uses
`persist-credentials: false`, and `.github/dependabot.yml` proposes reviewed
updates for GitHub Actions, the Dockerfile and the Compose proxy image. The
build job installs pinned Trivy and scans the built `finos:ci` image with
`vuln-type: os`, `severity: CRITICAL,HIGH` and `exit-code: 1`, so unfixed OS
package findings fail CI.

## Commands and outcomes

| Command | Result |
| --- | --- |
| `node --test scripts/verify-loop.test.mjs` | 5 tests passed |
| `node --test scripts/security-config.test.mjs` | 5 tests passed |
| `npx -y yaml valid` on ci.yml, dependabot.yml and compose.yml | exit 0 |
| `docker run caddy@sha256:003a… caddy validate --config deploy/Caddyfile --adapter caddyfile` | `Valid configuration` |
| `docker build --check .` | Check complete, no warnings |
| `docker compose -f deploy/compose.yml config --quiet` with synthetic `FINOS_IMAGE=finos:ci` | exit 0 |

Full `npm run verify`, `npm run build`, `npm run test:ui` and
`npm run test:release` remain to be run by the shared verification owner after
parallel source edits settle. These are not claimed as passing here.

## Sources

- [Next.js CSP guide (installed docs)](../../node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md)
- [Next.js headers reference (installed docs)](../../node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/headers.md)
- [GitHub Actions security guidance](https://docs.github.com/en/actions/reference/security/secure-use)
- [Dependabot options reference](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference)
- [Trivy action README](https://github.com/aquasecurity/trivy-action/blob/ed142fd0673e97e23eac54620cfb913e5ce36c25/README.md)
