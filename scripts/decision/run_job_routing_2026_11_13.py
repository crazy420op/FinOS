"""Run dated (2026-11-13) skill metadata refresh, model inventory scan, and Laya decision routing for FinOS completion backlog."""
import json
import os
import re
from pathlib import Path
import yaml
import sys

sys.path.insert(0, str(Path(__file__).parent))
from route import LocalRouter

def discover_skills():
    home = Path.home()
    roots = [
        Path(r"C:\Users\harsh\OneDrive\Desktop\finance-os\.agents\skills"),
        Path(r"C:\Users\harsh\OneDrive\Desktop\finance-os\.gemini\skills"),
        home / ".claude" / "skills",
        home / ".agents" / "skills",
        home / ".codex" / "skills",
        home / ".config" / "opencode" / "skills",
        Path(r"C:\Users\harsh\.t3\userdata\providers\antigravity\ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32\config\skills")
    ]
    found = {}
    for root in roots:
        if not root.exists():
            continue
        for p in root.glob("*/SKILL.md"):
            try:
                content = p.read_text(encoding="utf-8", errors="ignore")
                m = re.match(r"^---\s*\n(.*?)\n---", content, re.S)
                if m:
                    meta = yaml.safe_load(m.group(1))
                    name = meta.get("name")
                    desc = meta.get("description", "")
                    if name and name not in found:
                        found[name] = {"path": str(p), "description": desc}
            except Exception:
                pass
    return found

def make_concise_description(text, tokenizer, max_tokens=25):
    tokens = tokenizer.encode(text, add_special_tokens=False)
    if len(tokens) <= max_tokens:
        return text
    truncated = tokenizer.decode(tokens[:max_tokens]).strip()
    return truncated

def main():
    home = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local/share")) / "finos-decision"
    router = LocalRouter(home)
    tok = router.decision.tok

    skills_raw = discover_skills()
    print(f"Discovered {len(skills_raw)} unique skills.")

    skill_candidates = []
    for name, data in sorted(skills_raw.items()):
        short_desc = make_concise_description(data["description"], tok, max_tokens=25)
        skill_candidates.append({
            "id": name,
            "description": short_desc,
            "available": True
        })

    model_candidates = [
        {
            "id": "antigravity/gemini-3.8-flash-high",
            "description": "Primary TypeScript API, database, UI and integration implementation.",
            "provider": "antigravity",
            "available": True,
            "failed": False
        },
        {
            "id": "pi/kilo/nvidia/nemotron-3.5-super-vl:free",
            "description": "Independent review, adversarial audit and verification checks.",
            "provider": "pi",
            "available": True,
            "failed": False
        },
        {
            "id": "opencode/beam-free",
            "description": "Local OpenCode free runner for small utility scripts.",
            "provider": "opencode",
            "available": True,
            "failed": False
        }
    ]
    for m in model_candidates:
        m["description"] = make_concise_description(m["description"], tok, max_tokens=25)

    jobs = [
        {
            "key": "database_accounting",
            "title": "Database & Accounting Residuals",
            "task": "Fix tax lines upsert collision and GSTR rate overstatement with isolated migrations."
        },
        {
            "key": "gst_integration",
            "title": "GST & E-Invoice Integration",
            "task": "Wire persistent e-invoice and eway adapters with reconciliation and idempotency."
        },
        {
            "key": "inventory_api_ui",
            "title": "Operational Inventory API and UI",
            "task": "Complete godown, batch, expiry, reservation and transfer APIs and UI."
        },
        {
            "key": "frontend",
            "title": "Compact Original UI Improvements",
            "task": "Refine original compact dense tables and views without dock redesign."
        },
        {
            "key": "security",
            "title": "Security & Multi-Tenant Hardening",
            "task": "Audit tenant isolation, CSRF protection, auth boundaries and idempotency."
        },
        {
            "key": "verification",
            "title": "End-to-End Verification & CI",
            "task": "Run isolated test DB roundtrip suite, browser tests and verify CI passes."
        }
    ]

    results = {}
    for job in jobs:
        print(f"\nRouting for {job['title']}...")
        skill_res = router.route({
            "task": job["task"],
            "candidates": skill_candidates[:256]
        })
        model_res = router.route({
            "task": job["task"],
            "candidates": model_candidates
        })
        results[job["key"]] = {
            "job": job,
            "skill_routing": skill_res,
            "model_routing": model_res
        }
        top_skill = skill_res.get("ranking", [{}])[0].get("id", "none")
        top_model = model_res.get("ranking", [{}])[0].get("id", "none")
        print(f"  Top skill: {top_skill} (selected: {skill_res.get('selected')}, reason: {skill_res.get('reason')})")
        print(f"  Top model: {top_model} (selected: {model_res.get('selected')}, reason: {model_res.get('reason')})")

    out_json = Path("docs/review/model-skill-routing-2026-11-13.json")
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps({
        "dated": "2026-11-13",
        "discoverable_skills_count": len(skills_raw),
        "prohibited_providers": ["codex", "kimi", "moonshot"],
        "jobs": results
    }, indent=2), encoding="utf-8")
    print(f"\nWrote results to {out_json}")

    md_lines = [
        "# Model and Skill Routing Review (2026-11-13)",
        "",
        "## Policy & Prohibitions",
        "- **Codex models/providers prohibited**: All `codex/*`, `gpt-6*`, `gpt-5.3-codex*`, and Codex-derived models excluded.",
        "- **Kimi models/providers prohibited**: All `kimi-code/*`, `kimi*`, and `moonshot*` models excluded.",
        "- **Live JEV engine**: Mock engine disabled; real offline Laya inference used for advisory scoring.",
        "- **Candidate Model Boundaries**: Primary implementation: `antigravity/gemini-3.8-flash-high` (enabled, verified bootstrap model); Independent review/verification: `pi/kilo/nvidia/nemotron-3.5-super-vl:free`.",
        f"- **Discoverable skills scanned**: {len(skills_raw)} unique SKILL.md entries cataloged across `.agents`, `.claude`, `.gemini`, `.config/opencode`, and local T3 skill directories.",
        "",
        "## Domain Routing Summary",
        "| Job Domain | Recommended Skills (Top Reranked) | Laya Skill Selection | Model Recommendation | Execution Strategy |",
        "|---|---|---|---|---|"
    ]

    for job in jobs:
        res = results[job["key"]]
        sr = res["skill_routing"]
        mr = res["model_routing"]
        top_skills = ", ".join(f"`{x['id']}`" for x in sr.get("ranking", [])[:3])
        s_selected = sr.get("selected") or f"Manual ({sr.get('reason')})"
        m_selected = mr.get("selected") or f"Manual ({mr.get('reason')})"
        md_lines.append(f"| {job['title']} | {top_skills} | {s_selected} | `antigravity/gemini-3.8-flash-high` (primary) / `pi` (review) | Primary: gemini-3.8-flash-high |")

    md_lines.extend([
        "",
        "## Detailed Evidence per Domain",
        ""
    ])
    for job in jobs:
        res = results[job["key"]]
        sr = res["skill_routing"]
        mr = res["model_routing"]
        md_lines.extend([
            f"### {job['title']}",
            f"- **Task definition**: `{job['task']}`",
            f"- **Top ranked skills (relevance logit)**:",
        ])
        for r in sr.get("ranking", [])[:5]:
            md_lines.append(f"  - `{r['id']}`: {r['relevance_logit']}")
        md_lines.extend([
            f"- **Skill Laya adjudication**: `selected={sr.get('selected')}`, `reason={sr.get('reason')}`",
            f"- **Model Laya adjudication**: `selected={mr.get('selected')}`, `reason={mr.get('reason')}`",
            f"- **Assigned Executor**: `antigravity/gemini-3.8-flash-high` (Primary implementation)",
            f"- **Assigned Reviewer**: `pi/kilo/nvidia/nemotron-3.5-super-vl:free` (Frozen diff reviews)",
            ""
        ])

    out_md = Path("docs/review/model-skill-routing-2026-11-13.md")
    out_md.write_text("\n".join(md_lines), encoding="utf-8")
    print(f"Wrote summary to {out_md}")

if __name__ == "__main__":
    main()
