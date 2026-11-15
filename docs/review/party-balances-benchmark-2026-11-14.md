# Party balances grouped selector

Date: 2026-11-14
Slice: Parties module party-balance scans.

## Decision

Design decision recorded in
[`party-balances-design-decision-2026-11-14.json`](party-balances-design-decision-2026-11-14.json).

- Model: `tokenlab/d3` via `scripts/decision/opencode_decision.py`.
- Selected boundary: `indexed_selector` (probability `0.9990858325066794`).
- Meaning: pure grouped index in a new module; `Parties.tsx` builds it with
  `useMemo` keyed exactly on `state.parties`, `state.invoices`, `state.bills`,
  `state.receipts`. Store helpers remain the untouched parity baseline.

## Changed files

- `src/lib/partyBalances.ts` - pure single-pass receivable/payable index.
- `src/lib/partyBalances.test.ts` - parity and edge-case tests.
- `src/components/modules/Parties.tsx` - memoized index used by totals, rows and
  the detail drawer.
- `scripts/benchmark-party-balances.ts` - baseline vs grouped benchmark.
- `vitest.party-balances.config.mts` - focused benchmark runner config.

`src/lib/store.ts` is unchanged.

## Parity contract

The selector matches the current store helpers by construction:

- Receivable billed uses the same per-invoice left fold
  `s + total - (credited ?? 0)`; allocated and opening receipts are separate
  left folds.
- Payable billed, allocated and returned are separate left folds.
- Final combine order is `opening + billed - allocated - returned/advances`.
- The first party row with an id supplies both openings.
- Advance receipts are only `invoiceIds.length === 0`.
- Duplicate party rows are retained in output order and counted again by the
  totals cards; documents with an unknown `partyId` do not create output rows.
- Signed per-party values remain signed in the map; rows and totals apply
  `Math.max(0, value)` exactly as before.
- Type filters (`customer` / `supplier` / `both`) and assistant/manual
  tab precedence are untouched.

Amounts are integer paise, but the arithmetic order is kept identical so
non-integer or very large synthetic inputs still compare with `Object.is`.

## Commands and outcomes

Run from `z.ai2-prototype`.

| Command | Exit | Outcome |
| --- | --- | --- |
| `npx vitest run src/lib/partyBalances.test.ts` | 0 | 5 tests passed |
| `npx tsc --noEmit --pretty false` | 0 | no diagnostics |
| `npx eslint src/components/modules/Parties.tsx src/lib/partyBalances.ts src/lib/partyBalances.test.ts scripts/benchmark-party-balances.ts` | 0 | no output |
| `npx vitest run --config vitest.party-balances.config.mts --silent=false --reporter=verbose` | 0 | benchmark passed; table below |

The benchmark validates every fixture party against the store helpers and
validates full-render and keystroke checksums before timing.

## Benchmark

Runtime: Node `v25.2.1`, win32 x64. Same-process, synthetic, single run.
Baseline mirrors the current component work per render: totals card
helpers for every party, two helpers per visible row in each of three tab
contents, plus the drawer pair. Optimized warm runs reuse a prebuilt index
(what `useMemo` does across a keystroke). Cold includes index construction.
Fixture/document generation is outside the timed region.

| Fixture | Parties / invoices / bills / receipts | Baseline full render | Baseline keystroke | Selector cold + render | Selector warm render | Selector warm keystroke |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Small | 30 / 150 / 120 / 200 | 1.013 ms | 0.492 ms | 0.088 ms | 0.006 ms | 0.013 ms |
| Medium | 250 / 2,500 / 1,500 / 4,000 | 41.998 ms | 32.245 ms | 0.440 ms | 0.040 ms | 0.063 ms |
| Large | 1,000 / 12,000 / 6,000 / 20,000 | 2,129.638 ms | 933.197 ms | 3.419 ms | 0.154 ms | 0.425 ms |

Mean full-render speedup: 168.83x small, 1,049.95x medium, 13,828.82x large.
Mean keystroke speedup: 37.85x small, 511.83x medium, 2,195.76x large.

These are isolated arithmetic/selector measurements, not browser frame times.
They exclude React reconciliation, DOM work and real network/database data.
The large fixture is deliberately synthetic and should be reported as an
upper-bound workload shape, not production volume.

## Risks / follow-up

- `useMemo` freshness depends on the store replacing the four array slices.
  Current Zustand actions and `replaceState` do replace them; in-place
  mutation would go stale.
- The parity logic now exists twice (store helpers and selector). The unit
  test pins it, but a future helper change needs a matching selector change.
  Editing `store.ts` to delegate would remove the duplication and was out of
  this writer's ownership.
- Integrated browser verification is parent-owned. No dev server was started
  and no e2e file was modified in this slice.
