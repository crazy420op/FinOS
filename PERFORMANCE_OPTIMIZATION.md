# FinOS Performance Optimization Guide: `uiSnapshot.ts`

## 1. Overview & Architectural Context

`src/lib/server/uiSnapshot.ts` is responsible for building the persisted read model (`PersistedPayload`) from the current workspace memory state (`MemoryState`). This payload hydrates the client-side state of the finance-os application, providing views across business configuration, accounts, parties, items, sales, purchasing, payments, and banking.

In the FinOS architecture:
- Commands mutate state within an isolated `MemoryStore` instance backed by transactional write logging.
- Read operations and UI synchronizations invoke `buildUiSnapshot(workspace, business)`, which reads from an immutable snapshot of the store (`workspace.store.snapshot()`).
- Because snapshots are generated on read queries and after command execution, execution time in `uiSnapshot.ts` directly impacts API response times and synchronous command turnaround.

---

## 2. Problem Statement: Quadratic Scan Bottlenecks

Prior to this optimization slice, `buildUiSnapshot` executed multiple unindexed linear scans over domain collections inside collection mapping loops:

1. **Tax Rule Resolution ($O(I \times R)$)**:
   For every catalog item $i \in I$, `taxRateFor(i.taxCategoryId)` filtered the entire `state.taxRules` array ($R$), sorted matching active rules by `effectiveFrom` descending, and computed component rates.
2. **Last Sale Line Lookup ($O(I \times N_{inv} \times L_{inv})$)**:
   For every catalog item $i \in I$, the code traversed all posted invoices, flattened their lines, reversed the array, and searched for a matching `itemId`.
3. **Last Purchase Line Lookup ($O(I \times N_{bill} \\times L_{bill})$)**:
   For every catalog item $i \in I$, the code flattened all bill lines, reversed the array, and searched for a matching `itemId`.
4. **Opening Stock Movements ($O(I \times M)$)**:
   For every catalog item $i \in I$, the code scanned the entire `state.movements` array ($M$), filtering for `source.kind === "OPENING_STOCK"` and summing quantity and value.
5. **Bill Payments Allocation ($O(B \times P)$)**:
   For every bill $b \in B$, the code filtered all `state.billPayments` ($P$) where `payment.billId === b.id` and summed their amounts.
6. **Receipt Invoice Targets ($O(R_{rec} \times A)$)**:
   For every receipt $r \in R_{rec}$, the code filtered `state.allocations` ($A$) for non-reversed allocations and extracted target IDs.

When catalog items grew into hundreds and transactions into thousands, the nested traversal resulted in $O(N \times M)$ runtime characteristics, causing high CPU latency in the Node.js event loop.

---

## 3. Approved Optimization Scope & Invariants

Approved by design review (`docs/review/d3-uisnapshot-decision-2026-11-14.json`), the optimization slice replaces repeated scans with single-pass pre-indexes strictly within `uiSnapshot.ts`:

### Pre-Index Implementations

1. **Active Tax Rules by Category (`activeTaxRuleByCategory`)**:
   - Single forward pass over `state.taxRules`.
   - Filters for `supplyType === "INTRASTATE"`, `effectiveFrom <= now`, and `(!effectiveTo || effectiveTo >= now)` (inclusive effectiveTo boundary).
   - Implements stable tie-breaking: `effectiveFrom` strings are compared using `localeCompare`. If a candidate has a strictly later date (`> 0`), it replaces the existing rule. Equal dates (`=== 0`) do not replace, perfectly preserving V8 array order tie behavior.
2. **Last POSTED Sale Line by Item (`lastSaleLineByItem`)**:
   - Single forward pass over `state.invoices`.
   - Filters for `status === "POSTED"`.
   - In forward traversal of lines, later lines overwrite earlier lines in the `Map`, producing results identical to `.reverse().find()`.
3. **Last Purchase Line by Item (`lastPurchaseLineByItem`)**:
   - Single forward pass over `state.bills`.
   - Later lines overwrite earlier lines in the `Map`, preserving bill array and line order.
4. **Opening Stock Movements by Item (`openingByItem`)**:
   - Single forward pass over `state.movements`.
   - Accumulates `quantity` via `Number(move.quantity.toString())` and `value` via `paise(move.value)`.
   - **Important**: Opening totals strictly maintain baseline `Number` accumulation semantics to ensure zero rounding deviation and exact byte-for-byte baseline equivalence. This was verified and confirmed via native d3 decision (`docs/review/d3-uisnapshot-opening-arithmetic-decision-2026-11-14.json`, confidence 0.985).
5. **Bill Payments Sum by Bill (`paymentsByBill`)**:
   - Single forward pass over `state.billPayments`.
   - Accumulates total payment in BigInt paise per `billId`, converted to `Number` at assignment.
6. **Receipt Invoice IDs and Allocations (`allocationsByReceipt`, `invoiceIdsByReceipt`, `allocationsByInvoice`)**:
   - Single forward pass over `state.allocations`.
   - Filters out reversed allocations (`reversedByAllocationId`).
   - Collects `targetId` into array preserving duplicates and order for `targetType === "INVOICE"`.
   - Accumulates total allocated paise per receipt and per invoice.

### Non-Negotiable Invariants Preserved
- **Exact Numeric Representation**: Allocations and bill payments accumulate in BigInt paise before converting to JavaScript `Number`. Opening stock totals strictly preserve baseline `Number` accumulation.
- **Prototypes and Value Objects**: No changes made to `Decimal` or `Money` prototypes, domain stores, or serialization formats.
- **Edge Conditions Preserved**:
  - Reversals excluded cleanly.
  - Zero amounts handled identically.
  - Duplicate target IDs preserved in receipt `invoiceIds`.
  - Non-invoice targets (such as `ADVANCE`) correctly excluded from `invoiceIds` but included in `allocated` totals.
  - Unsold or unbought items return 0 for price and opening balances.

---

## 4. Benchmark Methodology

To measure performance without bias, a synthetic benchmark suite was developed:
- **Harness**: `scripts/benchmark-uisnapshot.ts` executed via Vitest runner (`vitest.benchmark.config.mts`).
- **Same-Process Comparative Execution**: Both baseline and optimized implementations are benchmarked in the same process, both warmed up, with alternating invocation order per iteration to eliminate cache warm/cold ordering bias.
- **Isolation Modes**:
  - **Full Execution**: Measures `buildUiSnapshot(workspace, business)` including the underlying `workspace.store.snapshot()` (which performs a deep clone of the in-memory state).
  - **Isolated Execution**: Measures `buildUiSnapshot` passing a pre-cloned immutable snapshot state directly, isolating pure indexing and mapping latency without inferring exact clone subtractions.
- **Warmup & Repetitions**:
  - Small Fixture: 10 warmup iterations, 30 timed repetitions.
  - Large Fixture: 3 warmup iterations, 10 timed repetitions.
- **Datasets**:
  - **Small Dataset**: 25 items, 15 parties, 40 invoices, 30 bills, 8 credit notes, 6 purchase returns, 6 supplier adjustments, 12 journals, 60 stock movements, 30 bill payments, 35 receipts, 50 allocations, 4 tax categories.
  - **Large Dataset**: 500 items, 150 parties, 800 invoices, 400 bills, 80 credit notes, 60 purchase returns, 60 supplier adjustments, 150 journals, 2,000 stock movements, 600 bill payments, 700 receipts, 1,200 allocations, 10 tax categories.
- **Workload Limits**:
  - Fixtures scale credit notes, purchase returns, supplier adjustments, and journals proportionally to invoice and bill volume to exercise document-mapping code paths.
  - **Limitation Notice**: Synthetic fixtures do not claim full production realism (e.g. skewed Pareto distributions of items and parties, database RLS overhead, network serialization, or GC pauses under concurrent multi-tenant loads).

---

## 5. Measured Empirical Results

All comparative benchmarks were executed on the target host runtime: **Node.js v25.2.1 on Windows x64 (`win32 x64`)**.

### Benchmark Comparison Summary (Unified Same-Process Run)

| Metric | Dataset | Baseline (Unoptimized) | Optimized (Pre-indexed) | Delta / Speedup |
|---|---|---|---|---|
| **Isolated Mapping (Mean)** | **Large** (500 items / 800 inv) | **93.266 ms** (± 6.268 ms) | **11.244 ms** (± 0.701 ms) | **8.3x faster** (-88.0%) |
| **Isolated Mapping (p50)** | **Large** | **96.077 ms** | **11.332 ms** | **8.5x faster** |
| **Isolated Mapping (p95)** | **Large** | **102.406 ms** | **12.349 ms** | **8.3x faster** |
| **Full Snapshot (Mean)** | **Large** | **121.545 ms** (± 19.836 ms) | **28.437 ms** (± 3.977 ms) | **4.27x faster** (-76.6%) |
| **Full Snapshot (p50)** | **Large** | **117.280 ms** | **28.949 ms** | **4.05x faster** |
| **Full Snapshot (p95)** | **Large** | **163.833 ms** | **35.395 ms** | **4.63x faster** |
| **Isolated Mapping (Mean)** | **Small** (25 items / 40 inv) | **1.148 ms** (± 0.716 ms) | **0.683 ms** (± 0.252 ms) | **1.68x faster** (-40.5%) |
| **Full Snapshot (Mean)** | **Small** | **1.607 ms** (± 0.398 ms) | **1.222 ms** (± 0.352 ms) | **Within noise** [1] |

> [!NOTE]
> **[1] Small Fixture Full Snapshot Notice**: On the small fixture, the full snapshot latency delta (~0.38 ms) is within measurement noise (sample standard deviations of ±0.35–0.40 ms). No production inference should be drawn from small fixture full change. Production benefit is observed on larger document and catalogue volumes where algorithmic pre-indexing dominates.

### Raw Sample Distribution (Unified Comparative Run)

- **Large Dataset, Isolated Mapping**:
  - Baseline: `[97.959, 98.090, 87.905, 89.318, 99.953, 85.847, 102.406, 89.488, 96.077, 85.620]` ms
  - Optimized: `[11.327, 11.332, 10.852, 11.724, 11.979, 11.383, 9.925, 10.983, 12.349, 10.585]` ms
- **Large Dataset, Full Snapshot**:
  - Baseline: `[108.274, 102.903, 128.775, 163.833, 117.280, 123.219, 110.842, 108.771, 105.251, 146.300]` ms
  - Optimized: `[29.089, 25.367, 33.671, 28.949, 29.409, 35.395, 28.707, 27.234, 22.697, 23.851]` ms

---

## 6. Practical Limitations & Future Scope

1. **State Snapshot Cloning in `MemoryStore`**:
   In Full execution mode, `workspace.store.snapshot()` performs a deep clone of the domain graph. Full execution and isolated mapping are measured separately; no inferred exact subtraction is attributed solely to cloning due to runtime JIT optimization and GC variance.
2. **Single-Pass Memory Overhead**:
   The pre-indexes allocate standard JavaScript `Map` structures during snapshot generation. Because these maps are scoped strictly to the lifecycle of the `buildUiSnapshot` invocation, they are garbage-collected immediately upon function exit and do not introduce persistent memory retention or cache invalidation risks.
3. **Memoization Trade-offs**:
   Blanket memoization across snapshot requests was avoided to prevent stale state issues in concurrent workspace sessions. The $O(N + M)$ pre-index strategy delivers predictable linear scaling while keeping the function purely deterministic and stateless.
4. **Synthetic Workload Realism**:
   Synthetic fixtures test scaling characteristics across proportional document types, but production workloads will have distinct skew, indexing, and I/O patterns.
