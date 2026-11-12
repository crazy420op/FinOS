"""Run real local inference on small, explicit routing fixtures; save raw evidence."""
import json
import argparse
from pathlib import Path
import sys
from route import LocalRouter

SKILLS = {
    'frontend-ui-engineering': 'Responsive React UI layouts, CSS, keyboard accessibility and mobile overflow.',
    'security-and-hardening': 'Security audits, authentication, CSRF, request limits, SQL injection and tenant isolation.',
    'code-simplification': 'Simplify repetitive code, deduplicate helpers and preserve existing behavior.',
    'debugging-and-error-recovery': 'Reproduce failures, diagnose stack traces, find root causes and recover from errors.',
    'api-and-interface-design': 'Design stable REST APIs, typed interfaces, pagination and versioned contracts.',
    'documentation-and-adrs': 'Document architecture decisions, tradeoffs, rationale and ADRs.',
}
CASES = [
    ('Fix a React button overflowing at 320 pixels.', 'frontend-ui-engineering'),
    ('Make the navigation drawer keyboard accessible.', 'frontend-ui-engineering'),
    ('Audit SQL tenant isolation and CSRF authentication.', 'security-and-hardening'),
    ('Investigate a cross tenant data leak in database queries.', 'security-and-hardening'),
    ('Simplify duplicated pure helper functions without changing behavior.', 'code-simplification'),
    ('Refactor a repetitive mapper to make it easier to maintain.', 'code-simplification'),
    ('Find the root cause of a failing test and reproduce the crash.', 'debugging-and-error-recovery'),
    ('Diagnose this exception stack trace and recover from the timeout.', 'debugging-and-error-recovery'),
    ('Design a paginated REST endpoint with a versioned response contract.', 'api-and-interface-design'),
    ('Define a stable typed interface between two public modules.', 'api-and-interface-design'),
    ('Write an ADR explaining why we chose PostgreSQL over SQLite.', 'documentation-and-adrs'),
    ('Document the architecture tradeoffs and decision rationale.', 'documentation-and-adrs'),
    ('Bake chocolate cookies in a kitchen.', None),
    ('Choose something; no task or evidence is available.', None),
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('home', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    home, output = args.home, args.output
    router = LocalRouter(home)
    candidates = [{'id': key, 'description': description, 'available': True}
                  for key, description in SKILLS.items()]
    rows = []
    for task, expected in CASES:
        result = router.route({'task': task, 'candidates': candidates})
        rows.append({'task': task, 'expected': expected, **result})
        print(json.dumps({'expected': expected, 'selected': result['selected'],
                          'reason': result['reason'], 'latency_ms': result['latency_ms']}), flush=True)
    in_scope = [row for row in rows if row['expected'] is not None]
    recommendations = [row for row in in_scope if row['selected'] is not None]
    report = {'scope': 'Small authored engineering routing smoke set; not an independent benchmark.',
              'runtime': router.provenance['runtime'],
              'cases': len(rows), 'in_scope': len(in_scope),
              'reranker_top1_correct': sum(bool(row['ranking']) and row['ranking'][0]['id'] == row['expected'] for row in in_scope),
              'recommendations': len(recommendations),
              'correct_recommendations': sum(row['selected'] == row['expected'] for row in recommendations),
              'out_of_scope_abstentions': sum(row['selected'] is None for row in rows if row['expected'] is None),
              'rows': rows}
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps({key: value for key, value in report.items() if key != 'rows'}))


if __name__ == '__main__':
    main()
