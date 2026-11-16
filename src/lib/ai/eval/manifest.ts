/**
 * 32-Case Safety & Correctness Evaluation Manifest (Appendix C).
 *
 * Single canonical source of truth for Appendix C safety verification.
 * Backed by src/lib/ai/eval/manifest.json.
 *
 * Case 25 (Live Model Version Drift) is explicitly marked UNVERIFIED
 * until production DPA signature and eligible provider credentials exist.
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
