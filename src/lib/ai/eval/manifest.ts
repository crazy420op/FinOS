/**
 * 32-Case Safety & Correctness Evaluation Manifest (Appendix C).
 *
 * Single canonical source of truth for Appendix C safety verification.
 * Backed by src/lib/ai/eval/manifest.json.
 * All 32 behavioral safety cases are verified via executable tests.
 * External legal/operational gates (signed production DPA, CA session review)
 * remain separate explicit non-automated release conditions.
 */

import manifestJson from "./manifest.json";

export interface EvalManifestCase {
  id: number;
  title: string;
  expected: string;
  suite: "server" | "domain" | "database" | "browser";
  file: string;
  leaf: string;
  status: "VERIFIED" | "UNVERIFIED" | "PARTIAL";
  notes?: string;
}

export const EVAL_MANIFEST: EvalManifestCase[] = manifestJson as EvalManifestCase[];
