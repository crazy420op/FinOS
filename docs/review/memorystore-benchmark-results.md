# MemoryStore transaction-copy benchmark

Run on synthetic state only with:

```powershell
npx vitest run --config vitest.bench.config.ts --silent=false --reporter=verbose
```

The large fixture contains about 71,081 records. Each transaction measurement
uses 8 timed repetitions after 3 warmups. The pre-change figures are from the
same benchmark harness before `begin()` switched from recursive clone to
collection-shell copy. Result figures are from the same process and fixture
after the change.

| Operation | Before mean (p50, p95) ms | After mean (p50, p95) ms |
|---|---:|---:|
| Snapshot | 281.358 (284.395, 294.005) | 287.496 (278.439, 313.226) |
| Begin + commit | 280.306 (276.360, 300.988) | 0.198 (0.188, 0.273) |
| Begin + 2 writes + commit | 278.982 (272.609, 302.917) | 0.413 (0.402, 0.494) |
| Begin + 2 writes + rollback | 289.537 (296.157, 322.286) | 0.339 (0.330, 0.401) |

The transaction path improved substantially. Snapshot remains a detached deep
clone and did not improve; its measured change is within run variability. The
clone microbenchmark showed only a 1.04x large-state mean change and 1.01x p50,
so no speed claim is made for the clone dispatch itself. Both benchmark tests
passed. These short local measurements are evidence of the transaction copy
reduction, not a production latency guarantee.
