"""Download pinned public safetensors checkpoints; inference never downloads files."""
import hashlib
import json
import os
from pathlib import Path
import sys

os.environ.update(HF_HUB_DISABLE_IMPLICIT_TOKEN='1', HF_HUB_DISABLE_TELEMETRY='1')
from huggingface_hub import snapshot_download

MODELS = [
    ('convaiinnovations/laya', '85cc74ddae6109077ebe2853a9b3077fb6606a78',
     'laya-english', 'model-provenance.json',
     ['README.md', 'encoder/config.json', 'model.safetensors', 'rl_agent_config.json',
      'tokenizer/tokenizer.json', 'tokenizer/tokenizer_config.json']),
    ('cross-encoder/ms-marco-MiniLM-L6-v2', '233902d25c440f23af6f7d6e94d2946bac0bee0a',
     'minilm-reranker', 'reranker-provenance.json',
     ['README.md', 'config.json', 'model.safetensors', 'special_tokens_map.json',
      'tokenizer.json', 'tokenizer_config.json', 'vocab.txt']),
]


def main():
    home = Path(sys.argv[1])
    for model, revision, directory, manifest, files in MODELS:
        target = home / 'models' / directory
        snapshot_download(model, revision=revision, token=False, allow_patterns=files, local_dir=target)
        hashes = {}
        for name in files:
            with (target / name).open('rb') as stream:
                hashes[name] = hashlib.file_digest(stream, 'sha256').hexdigest()
        (home / manifest).write_text(json.dumps({'model': model, 'revision': revision,
            'files': files, 'sha256': hashes, 'device': 'cpu'}, indent=2), encoding='utf-8')
        print(json.dumps({'downloaded': model, 'revision': revision, 'files': len(files)}))


if __name__ == '__main__':
    main()
