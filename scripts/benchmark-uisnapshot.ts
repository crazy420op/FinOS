import { describe, it } from "vitest";
import { performance } from "node:perf_hooks";
import { buildUiSnapshot } from "../src/lib/server/uiSnapshot";
import { buildUiSnapshotBaseline } from "../src/lib/server/uiSnapshot.baseline";
import {
  createSyntheticWorkspace,
  SMALL_FIXTURE_OPTIONS,
  LARGE_FIXTURE_OPTIONS,
} from "../src/lib/server/uiSnapshot.fixture";
import type { Workspace } from "../src/lib/server/workspace";
import type { BusinessView } from "../src/lib/server/auth";

export interface BenchmarkStats {
  samples: number[];
  mean: number;
  stdDev: number;
  min: number;
  max: number;
  p50: number;
  p95: number;
}

export function computeStats(samples: number[]): BenchmarkStats {
  if (samples.length === 0) {
    return { samples: [], mean: 0, stdDev: 0, min: 0, max: 0, p50: 0, p95: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = samples.reduce((acc, v) => acc + v, 0);
  const mean = sum / samples.length;
  const variance =
    samples.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) /
    (samples.length > 1 ? samples.length - 1 : 1);
  const stdDev = Math.sqrt(variance);

  const p50 = sorted[Math.floor(sorted.length * 0.5)];
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const min = sorted[0];
  const max = sorted[sorted.length - 1];

  return {
    samples: samples.map((s) => Number(s.toFixed(3))),
    mean: Number(mean.toFixed(3)),
    stdDev: Number(stdDev.toFixed(3)),
    min: Number(min.toFixed(3)),
    max: Number(max.toFixed(3)),
    p50: Number(p50.toFixed(3)),
    p95: Number(p95.toFixed(3)),
  };
}

export interface ComparisonResults {
  fixture: string;
  baseline: {
    full: BenchmarkStats;
    isolated: BenchmarkStats;
  };
  optimized: {
    full: BenchmarkStats;
    isolated: BenchmarkStats;
  };
}

export function benchmarkComparisonSuite(
  fixtureName: string,
  workspace: Workspace,
  business: BusinessView,
  warmupReps: number,
  measuredReps: number
): ComparisonResults {
  // 1. Warm both baseline and optimized in interleaved order
  for (let i = 0; i < warmupReps; i++) {
    if (i % 2 === 0) {
      buildUiSnapshotBaseline(workspace, business);
      buildUiSnapshot(workspace, business);
    } else {
      buildUiSnapshot(workspace, business);
      buildUiSnapshotBaseline(workspace, business);
    }
  }

  // 2. Measure Full snapshot (including store.snapshot() deep clone), alternating invocation order
  const baselineFullSamples: number[] = [];
  const optimizedFullSamples: number[] = [];

  for (let i = 0; i < measuredReps; i++) {
    if (i % 2 === 0) {
      // Baseline first
      const t0Base = performance.now();
      const payloadBase = buildUiSnapshotBaseline(workspace, business);
      const t1Base = performance.now();
      if (!payloadBase.business.id) throw new Error("Sanity check failed");
      baselineFullSamples.push(t1Base - t0Base);

      const t0Opt = performance.now();
      const payloadOpt = buildUiSnapshot(workspace, business);
      const t1Opt = performance.now();
      if (!payloadOpt.business.id) throw new Error("Sanity check failed");
      optimizedFullSamples.push(t1Opt - t0Opt);
    } else {
      // Optimized first
      const t0Opt = performance.now();
      const payloadOpt = buildUiSnapshot(workspace, business);
      const t1Opt = performance.now();
      if (!payloadOpt.business.id) throw new Error("Sanity check failed");
      optimizedFullSamples.push(t1Opt - t0Opt);

      const t0Base = performance.now();
      const payloadBase = buildUiSnapshotBaseline(workspace, business);
      const t1Base = performance.now();
      if (!payloadBase.business.id) throw new Error("Sanity check failed");
      baselineFullSamples.push(t1Base - t0Base);
    }
  }

  // 3. Prepare pre-cloned snapshot state for isolated mapping measurement
  const preClonedState = workspace.store.snapshot();
  const mockWorkspace: Workspace = {
    ...workspace,
    store: {
      snapshot: () => preClonedState,
    } as any,
  };

  // Warm isolated paths
  for (let i = 0; i < warmupReps; i++) {
    buildUiSnapshotBaseline(mockWorkspace, business);
    buildUiSnapshot(mockWorkspace, business);
  }

  // Measure Isolated snapshot mapping, alternating invocation order
  const baselineIsolatedSamples: number[] = [];
  const optimizedIsolatedSamples: number[] = [];

  for (let i = 0; i < measuredReps; i++) {
    if (i % 2 === 0) {
      // Baseline first
      const t0Base = performance.now();
      const payloadBase = buildUiSnapshotBaseline(mockWorkspace, business);
      const t1Base = performance.now();
      if (!payloadBase.business.id) throw new Error("Sanity check failed");
      baselineIsolatedSamples.push(t1Base - t0Base);

      const t0Opt = performance.now();
      const payloadOpt = buildUiSnapshot(mockWorkspace, business);
      const t1Opt = performance.now();
      if (!payloadOpt.business.id) throw new Error("Sanity check failed");
      optimizedIsolatedSamples.push(t1Opt - t0Opt);
    } else {
      // Optimized first
      const t0Opt = performance.now();
      const payloadOpt = buildUiSnapshot(mockWorkspace, business);
      const t1Opt = performance.now();
      if (!payloadOpt.business.id) throw new Error("Sanity check failed");
      optimizedIsolatedSamples.push(t1Opt - t0Opt);

      const t0Base = performance.now();
      const payloadBase = buildUiSnapshotBaseline(mockWorkspace, business);
      const t1Base = performance.now();
      if (!payloadBase.business.id) throw new Error("Sanity check failed");
      baselineIsolatedSamples.push(t1Base - t0Base);
    }
  }

  return {
    fixture: fixtureName,
    baseline: {
      full: computeStats(baselineFullSamples),
      isolated: computeStats(baselineIsolatedSamples),
    },
    optimized: {
      full: computeStats(optimizedFullSamples),
      isolated: computeStats(optimizedIsolatedSamples),
    },
  };
}

export function runAllBenchmarks() {
  const runtime = {
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
  };

  console.log("\n=======================================================");
  console.log("       FinOS uiSnapshot Comparative Benchmark           ");
  console.log(` Runtime: Node ${runtime.nodeVersion} (${runtime.platform} ${runtime.arch})`);
  console.log("=======================================================");

  console.log("\n[1/2] Initializing Small Fixture...");
  const small = createSyntheticWorkspace("small");
  console.log("Running Small Benchmark (Warmup: 10, Repetitions: 30, Alternating Order)...");
  const smallResults = benchmarkComparisonSuite("Small Fixture", small.workspace, small.business, 10, 30);

  console.log(`\nSmall Fixture Results:`);
  console.log(`  Baseline Full:     ${smallResults.baseline.full.mean} ms ± ${smallResults.baseline.full.stdDev} ms (p50: ${smallResults.baseline.full.p50} ms, p95: ${smallResults.baseline.full.p95} ms)`);
  console.log(`  Optimized Full:    ${smallResults.optimized.full.mean} ms ± ${smallResults.optimized.full.stdDev} ms (p50: ${smallResults.optimized.full.p50} ms, p95: ${smallResults.optimized.full.p95} ms)`);
  console.log(`  Baseline Isolated: ${smallResults.baseline.isolated.mean} ms ± ${smallResults.baseline.isolated.stdDev} ms (p50: ${smallResults.baseline.isolated.p50} ms, p95: ${smallResults.baseline.isolated.p95} ms)`);
  console.log(`  Optimized Isolated:${smallResults.optimized.isolated.mean} ms ± ${smallResults.optimized.isolated.stdDev} ms (p50: ${smallResults.optimized.isolated.p50} ms, p95: ${smallResults.optimized.isolated.p95} ms)`);

  console.log("\n[2/2] Initializing Large Fixture...");
  const large = createSyntheticWorkspace("large");
  console.log("Running Large Benchmark (Warmup: 3, Repetitions: 10, Alternating Order)...");
  const largeResults = benchmarkComparisonSuite("Large Fixture", large.workspace, large.business, 3, 10);

  console.log(`\nLarge Fixture Results:`);
  console.log(`  Baseline Full:     ${largeResults.baseline.full.mean} ms ± ${largeResults.baseline.full.stdDev} ms (p50: ${largeResults.baseline.full.p50} ms, p95: ${largeResults.baseline.full.p95} ms)`);
  console.log(`  Optimized Full:    ${largeResults.optimized.full.mean} ms ± ${largeResults.optimized.full.stdDev} ms (p50: ${largeResults.optimized.full.p50} ms, p95: ${largeResults.optimized.full.p95} ms)`);
  console.log(`  Baseline Isolated: ${largeResults.baseline.isolated.mean} ms ± ${largeResults.baseline.isolated.stdDev} ms (p50: ${largeResults.baseline.isolated.p50} ms, p95: ${largeResults.baseline.isolated.p95} ms)`);
  console.log(`  Optimized Isolated:${largeResults.optimized.isolated.mean} ms ± ${largeResults.optimized.isolated.stdDev} ms (p50: ${largeResults.optimized.isolated.p50} ms, p95: ${largeResults.optimized.isolated.p95} ms)`);

  const output = {
    timestamp: new Date().toISOString(),
    runtime,
    small: smallResults,
    large: largeResults,
  };

  return output;
}

describe("uiSnapshot benchmark execution", () => {
  it("runs synthetic benchmark suite and prints comparative statistics", () => {
    const results = runAllBenchmarks();
    console.log("\n--- RAW JSON RESULTS ---");
    console.log(JSON.stringify(results, null, 2));
  }, 120000);
});
