"""Execute live d3 scoped decision on uiSnapshot pre-indexing performance proposal."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).parent))
from opencode_decision import ask_choice

EVIDENCE = """FinOS Performance and Architecture Proposal:

Context:
finOS is an AI-native double-entry accounting system where ledger determinism, tenant isolation, and strict money representation are non-negotiable invariants.

Proposal:
1. Targeted Optimization: Implement behavior-preserving uiSnapshot pre-indexing with mandatory benchmark gates and automated equivalence verification gates.
2. Deferred Scope:
   - Defer MemoryStore multi-tenant isolation redesign (preserving verified transaction-local PostgreSQL RLS and repository architecture without premature architectural churn).
   - Defer blanket React memoization (avoiding unmeasured cache churn and memory retention leaks across dense views).

Guarantees & Invariants:
- Equivalence gates: Verifies that pre-indexed UI snapshots produce identical deterministic output matching existing baseline fixtures without affecting ledger calculations.
- Benchmark gates: Requires reproducible latency improvements before accepting optimizations.
- No money math, journal entries, or permission boundaries are altered.
"""

def main():
    question_name = "uisnapshot_preindexing_approval"
    question_text = (
        "Should FinOS approve the targeted behavior-preserving uiSnapshot pre-indexing "
        "with benchmark and equivalence gates, while deferring MemoryStore isolation redesign "
        "and blanket memoization?"
    )
    choices = [
        {
            "value": "approve",
            "description": (
                "Approve targeted behavior-preserving uiSnapshot pre-indexing with benchmark "
                "and equivalence gates, deferring MemoryStore redesign and blanket memoization."
            )
        },
        {
            "value": "reject",
            "description": (
                "Reject uiSnapshot pre-indexing; prioritize immediate MemoryStore isolation redesign "
                "or blanket memoization instead."
            )
        }
    ]

    print("Submitting scoped decision request to live d3 (tokenlab)...")
    res = ask_choice(
        name=question_name,
        instructions=question_text,
        choices=choices,
        evidence=EVIDENCE,
        model="d3"
    )

    out_path = Path("docs/review/d3-uisnapshot-decision-2026-11-14.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(res, indent=2), encoding="utf-8")
    print(f"Recorded real output to {out_path}")
    print(json.dumps(res, indent=2))

if __name__ == "__main__":
    main()
