# FinOS uiSnapshot Benchmark Results & Empirical Verification

- **Evaluation Date**: 2026-11-14
- **Target File**: `src/lib/server/uiSnapshot.ts`
- **Scope**: In-memory pre-indexing for repeated scans (`activeTaxRuleByCategory`, `lastSaleLineByItem`, `lastPurchaseLineByItem`, `openingByItem`, `paymentsByBill`, `allocationsByReceipt`, `invoiceIdsByReceipt`, `allocationsByInvoice`).
- **Approved Decision Reference**: `docs/review/d3-uisnapshot-decision-2026-11-14.json`
- **Opening Arithmetic Decision Reference**: `docs/review/d3-uisnapshot-opening-arithmetic-decision-2026-11-14.json`
- **Benchmark Suite**: `scripts/benchmark-uisnapshot.ts` (`vitest.benchmark.config.mts`)
- **Unit Test Suite**: `src/lib/server/uiSnapshot.test.ts` (16 unit and full-payload equality tests)

---

## 1. Environment & Execution Configuration

- **OS / Platform**: Windows 11 x64 (`win32 x64`)
- **Node.js Runtime**: v25.2.1
- **Test Runner**: Vitest v4.1.12
- **Benchmark Command**: `npx vitest run --config vitest.benchmark.config.mts --reporter=verbose`
- **Unit Test Command**: `npx vitest run src/lib/server/uiSnapshot.test.ts`

---

## 2. Benchmark Fixture Specifications & Limitations

### Small Fixture Profile
- Items: 25
- Parties: 15
- Invoices: 40 (mix of POSTED, DRAFT, CANCELLED)
- Bills: 30
- Credit Notes: 8 (scaled proportionally)
- Purchase Returns: 6 (scaled proportionally)
- Supplier Adjustments: 6 (scaled proportionally)
- Journals: 12 (scaled proportionally)
- Stock Movements: 60 (mix of OPENING_STOCK, PURCHASE_RECEIPT, SALE_ISSUE, PURCHASE_RETURN, SALES_RETURN)
- Bill Payments: 30
- Receipts: 35
- Allocations: 50 (including reversals, duplicate targets, non-invoice targets)
- Tax Categories: 4 (multiple rules: past active, current active, future, interstate, expired)
- Warmup Iterations: 10
- Sample Iterations: 30

### Large Fixture Profile
- Items: 500
- Parties: 150
- Invoices: 800 (with multi-lines)
- Bills: 400 (with multi-lines)
- Credit Notes: 80 (scaled proportionally)
- Purchase Returns: 60 (scaled proportionally)
- Supplier Adjustments: 60 (scaled proportionally)
- Journals: 150 (scaled proportionally)
- Stock Movements: 2,000
- Bill Payments: 600
- Receipts: 700
- Allocations: 1,200
- Tax Categories: 10
- Warmup Iterations: 3
- Sample Iterations: 10

### Fixture Workload Limitations
Proportional scaling of return documents and journals exercises mapping paths across document types. However, synthetic fixtures do not replicate production database RLS filtering, network latency, multi-tenant memory pressure, or skewed Pareto distributions.

---

## 3. Empirical Results: Unified Same-Process Run

Baseline and optimized implementations were run in the same process with warmups and alternating execution order per iteration to avoid cache order bias.

### Large Fixture Results

| Benchmark Phase | Baseline (ms) | Optimized (ms) | Speedup / Reduction |
|---|---|---|---|
| **Isolated Mapping (Mean)** | 93.266 ± 6.268 | 11.244 ± 0.701 | **8.3x faster** (-88.0%) |
| **Isolated Mapping (p50)** | 96.077 | 11.332 | **8.5x faster** |
| **Isolated Mapping (p95)** | 102.406 | 12.349 | **8.3x faster** |
| **Isolated Mapping (Min / Max)** | 85.620 / 102.406 | 9.925 / 12.349 | Lower variance bounds |
| **Full Snapshot (Mean)** | 121.545 ± 19.836 | 28.437 ± 3.977 | **4.27x faster** (-76.6%) |
| **Full Snapshot (p50)** | 117.280 | 28.949 | **4.05x faster** |
| **Full Snapshot (p95)** | 163.833 | 35.395 | **4.63x faster** |
| **Full Snapshot (Min / Max)** | 102.903 / 163.833 | 22.697 / 35.395 | Lower variance bounds |

### Small Fixture Results

| Benchmark Phase | Baseline (ms) | Optimized (ms) | Speedup / Reduction |
|---|---|---|---|
| **Isolated Mapping (Mean)** | 1.148 ± 0.716 | 0.683 ± 0.252 | **1.68x faster** (-40.5%) |
| **Isolated Mapping (p50)** | 0.967 | 0.662 | **1.46x faster** |
| **Isolated Mapping (p95)** | 1.947 | 1.241 | **1.57x faster** |
| **Full Snapshot (Mean)** | 1.607 ± 0.398 | 1.222 ± 0.352 | **Within noise** [1] |
| **Full Snapshot (p50)** | 1.505 | 1.078 | **Within noise** [1] |

> [!NOTE]
> **[1] Measurement Noise Notice**: For the small dataset full snapshot, the ~0.38 ms delta is within the ±0.35–0.40 ms standard deviation noise band. No production inference should be drawn from small fixture full change.

---

## 4. Raw Sample Captures

### Unified Same-Process Run (2026-11-14T05:26:44.365Z)

```json
{
  "timestamp": "2026-11-14T05:26:44.365Z",
  "runtime": {
    "nodeVersion": "v25.2.1",
    "platform": "win32",
    "arch": "x64"
  },
  "small": {
    "fixture": "Small Fixture",
    "baseline": {
      "full": {
        "samples": [
          1.814, 2.436, 1.505, 1.313, 1.798, 1.836, 1.278, 1.398, 2.170, 2.106,
          1.882, 1.602, 1.907, 2.218, 1.195, 1.269, 1.301, 2.231, 1.653, 1.255,
          1.370, 1.339, 2.313, 1.236, 1.164, 1.661, 1.124, 1.336, 1.256, 1.240
        ],
        "mean": 1.607,
        "stdDev": 0.398,
        "min": 1.124,
        "max": 2.436,
        "p50": 1.505,
        "p95": 2.313
      },
      "isolated": {
        "samples": [
          1.212, 0.854, 0.840, 0.727, 0.696, 0.768, 0.733, 1.300, 0.816, 0.982,
          0.897, 0.857, 0.869, 0.967, 0.842, 1.037, 0.905, 1.036, 0.724, 0.835,
          0.938, 1.270, 1.239, 1.362, 1.311, 1.339, 1.250, 1.234, 4.650, 1.947
        ],
        "mean": 1.148,
        "stdDev": 0.716,
        "min": 0.696,
        "max": 4.650,
        "p50": 0.967,
        "p95": 1.947
      }
    },
    "optimized": {
      "full": {
        "samples": [
          1.741, 1.638, 1.026, 1.014, 1.109, 1.024, 1.078, 0.980, 1.692, 1.038,
          1.136, 1.260, 1.760, 1.741, 0.907, 1.104, 0.918, 0.871, 1.001, 0.931,
          0.968, 1.387, 1.851, 1.774, 0.888, 1.737, 0.879, 0.843, 0.855, 1.515
        ],
        "mean": 1.222,
        "stdDev": 0.352,
        "min": 0.843,
        "max": 1.851,
        "p50": 1.078,
        "p95": 1.774
      },
      "isolated": {
        "samples": [
          0.564, 0.572, 1.241, 0.500, 0.454, 0.436, 0.450, 0.662, 0.459, 0.446,
          0.586, 0.563, 0.554, 0.670, 0.557, 0.742, 0.529, 1.577, 0.478, 0.453,
          0.758, 0.794, 0.769, 0.749, 0.723, 0.772, 0.713, 0.828, 1.059, 0.827
        ],
        "mean": 0.683,
        "stdDev": 0.252,
        "min": 0.436,
        "max": 1.577,
        "p50": 0.662,
        "p95": 1.241
      }
    }
  },
  "large": {
    "fixture": "Large Fixture",
    "baseline": {
      "full": {
        "samples": [
          108.274, 102.903, 128.775, 163.833, 117.280,
          123.219, 110.842, 108.771, 105.251, 146.300
        ],
        "mean": 121.545,
        "stdDev": 19.836,
        "min": 102.903,
        "max": 163.833,
        "p50": 117.280,
        "p95": 163.833
      },
      "isolated": {
        "samples": [
          97.959, 98.090, 87.905, 89.318, 99.953,
          85.847, 102.406, 89.488, 96.077, 85.620
        ],
        "mean": 93.266,
        "stdDev": 6.268,
        "min": 85.620,
        "max": 102.406,
        "p50": 96.077,
        "p95": 102.406
      }
    },
    "optimized": {
      "full": {
        "samples": [
          29.089, 25.367, 33.671, 28.949, 29.409,
          35.395, 28.707, 27.234, 22.697, 23.851
        ],
        "mean": 28.437,
        "stdDev": 3.977,
        "min": 22.697,
        "max": 35.395,
        "p50": 28.949,
        "p95": 35.395
      },
      "isolated": {
        "samples": [
          11.327, 11.332, 10.852, 11.724, 11.979,
          11.383, 9.925, 10.983, 12.349, 10.585
        ],
        "mean": 11.244,
        "stdDev": 0.701,
        "min": 9.925,
        "max": 12.349,
        "p50": 11.332,
        "p95": 12.349
      }
    }
  }
}
```

### Historical Captures (Separate Sequential Process Runs)
For reference, prior un-interleaved captures recorded at 2026-11-14T05:03Z and 2026-11-14T05:06Z:
- Historical Baseline Large Isolated: 99.417 ± 29.666 ms
- Historical Optimized Large Isolated: 8.218 ± 1.260 ms
- Historical Baseline Large Full: 103.952 ± 6.113 ms
- Historical Optimized Large Full: 18.888 ± 1.790 ms

---

## 5. Verification Test Invariants Covered

All 16 unit tests in `src/lib/server/uiSnapshot.test.ts` pass cleanly:
1. **Tax rule tie-breaking**: Preserves stable tie when two active rules have identical `effectiveFrom` dates.
2. **Tax rule filtering**: Correctly selects latest `effectiveFrom` among active intrastate rules and filters out future, expired, and interstate rules.
3. **Tax rule defaults**: Returns 0 for items without matching rules.
4. **Sale lines**: Selects last POSTED sale line across invoices and lines in array order, ignoring DRAFT and CANCELLED.
5. **Sale lines defaults**: Returns 0 when no posted sale lines exist.
6. **Purchase lines**: Selects last purchase line across bills and lines in array order.
7. **Purchase lines defaults**: Returns 0 when no purchase lines exist.
8. **Opening stock movements**: Accumulates opening movements by item using baseline Number arithmetic, ignoring non-opening movements (`PURCHASE_RECEIPT`, `SALE_ISSUE`).
9. **Opening stock defaults**: Returns 0 when no movements exist.
10. **Bill payment sums**: Sums payments per bill in BigInt paise and converts to Number accurately.
11. **Bill payment defaults**: Returns 0 for bills without payments.
12. **Receipt allocations**: Collects non-reversed `INVOICE` allocations preserving duplicate targets and array order, filtering reversals and empty targets.
13. **Receipt allocation defaults**: Returns empty array and 0 allocated for unallocated receipts.
14. **Date boundary and inclusive effectiveTo**: Tests frozen clock date boundaries with inclusive effectiveTo (`effectiveTo === todayIso` included, past excluded, future excluded) asserting baseline vs optimized equality.
15. **Full payload equality on small dataset**: Deep equality `expect(optimized).toEqual(baseline)` over entire snapshot payload.
16. **Full payload equality on large dataset**: Deep equality `expect(optimized).toEqual(baseline)` over entire snapshot payload.
