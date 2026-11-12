"""Refresh allowlisted SKILL.md metadata from the existing public resource inventory."""
import json
from pathlib import Path
import re
import sys
import yaml


def catalog(inventory):
    home = Path.home()
    roots = [(home / suffix).resolve() for suffix in
             ('.agents/skills', '.codex/skills', '.codex/plugins', '.claude/skills',
              '.config/opencode/skills', '.gemini/antigravity/skills')]
    candidates, seen_paths = {}, set()
    skipped = 0
    for entry in inventory['skills']:
        path = Path(entry['path']).resolve()
        if path in seen_paths:
            continue
        seen_paths.add(path)
        if path.name != 'SKILL.md' or not any(path.is_relative_to(root) for root in roots):
            skipped += 1
            continue
        try:
            if path.stat().st_size > 262144:
                raise ValueError('oversized skill')
            with path.open(encoding='utf-8-sig') as stream:
                header = stream.read(8192)
            match = re.match(r'^---\s*\n(.*?)\n---', header, re.S)
            metadata = yaml.safe_load(match[1]) if match else None
            name, description = metadata['name'], metadata['description']
            if not isinstance(name, str) or not isinstance(description, str):
                raise ValueError('invalid skill metadata')
            if name not in candidates:
                candidates[name] = {'id': name, 'description': description[:2000], 'available': True}
        except (OSError, UnicodeError, ValueError, TypeError, KeyError, yaml.YAMLError):
            skipped += 1
    return list(candidates.values()), skipped


if __name__ == '__main__':
    inventory_path, output_path = map(Path, sys.argv[1:3])
    inventory = json.loads(inventory_path.read_text(encoding='utf-8-sig'))
    candidates, skipped = catalog(inventory)
    output_path.write_text(json.dumps({'task': 'Review and simplify code while preserving behavior.',
                                      'candidates': candidates}, indent=2), encoding='utf-8')
    print(json.dumps({'skills': len(candidates), 'skipped_paths': skipped}))
