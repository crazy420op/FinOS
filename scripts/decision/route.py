"""Local advisory routing. Reads JSON on stdin; never executes the selected tool.

Run with the isolated Python documented in docs/open-decision-routing.md.
Sources: https://huggingface.co/convaiinnovations/laya
https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2
"""
import argparse
import json
import math
from importlib.metadata import version
import os
from pathlib import Path
import sys
import time

MAX_INPUT_BYTES = 2_000_000


def validate(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get('task'), str):
        raise ValueError('task must be a string')
    task = payload['task'].strip()
    candidates = payload.get('candidates')
    if not task or len(task) > 1500:
        raise ValueError('task must contain 1–1500 characters')
    if not isinstance(candidates, list) or not 1 <= len(candidates) <= 10000:
        raise ValueError('provide 1–10000 candidates')
    eligible, seen = [], set()
    for candidate in candidates:
        if not isinstance(candidate, dict):
            raise ValueError('each candidate must be an object')
        key, description = candidate.get('id'), candidate.get('description')
        if not isinstance(key, str) or not 1 <= len(key) <= 200 or key in seen:
            raise ValueError('candidate ids must be unique strings of 1–200 characters')
        seen.add(key)
        if not isinstance(description, str) or not 1 <= len(description) <= 2000:
            raise ValueError('descriptions must contain 1–2000 characters')
        provider = candidate.get('provider', '')
        if not isinstance(provider, str):
            raise ValueError('provider must be a string')
        if any(flag in candidate and not isinstance(candidate[flag], bool) for flag in ('available', 'failed')):
            raise ValueError('available and failed must be booleans')
        # Availability is evidence supplied by the harness, never guessed by a model.
        if candidate.get('available') is True and candidate.get('failed') is not True:
            if 'codex' not in (provider + '/' + key).lower():
                eligible.append({'id': key, 'description': description})
    if len(eligible) > 256:
        raise ValueError('shortlist to at most 256 eligible candidates per CPU request')
    return task, eligible


def adjudicate(forward, reverse, aliases):
    def checked(answer):
        probs = answer.get('probabilities', {})
        if set(probs) != set(aliases) or any(
            not isinstance(p, (float, int)) or not math.isfinite(p) or not 0 <= p <= 1
            for p in probs.values()
        ) or abs(sum(probs.values()) - 1) > .01:
            raise ValueError('model returned invalid probabilities')
        ordered = sorted(probs, key=lambda key: (-probs[key], key))
        choice = answer.get('choice')
        if choice not in probs or abs(probs[choice] - probs[ordered[0]]) > .0001:
            raise ValueError('model choice disagrees with probabilities')
        return choice, probs[choice]
    a, confidence_a = checked(forward)
    b, confidence_b = checked(reverse)
    if a != b:
        return None, 'option_order_disagreement'
    if a == 'none':
        return None, 'no_suitable_candidate'
    if min(confidence_a, confidence_b) < .60:
        return None, 'insufficient_evidence'
    return aliases[a], 'advisory_recommendation'


class LocalRouter:
    def __init__(self, home):
        # All inference is offline, with no remote Python code or saved HF credentials.
        os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1',
                          HF_HUB_DISABLE_TELEMETRY='1', HF_HUB_DISABLE_IMPLICIT_TOKEN='1')
        import torch
        import laya
        from transformers import AutoModelForSequenceClassification, AutoTokenizer
        self.torch = torch
        torch.set_num_threads(4)
        model_dir = str(home / 'models' / 'minilm-reranker')
        self.tokenizer = AutoTokenizer.from_pretrained(model_dir, local_files_only=True, trust_remote_code=False)
        self.reranker = AutoModelForSequenceClassification.from_pretrained(
            model_dir, local_files_only=True, trust_remote_code=False, use_safetensors=True).eval()
        self.decision = laya.load(str(home / 'models' / 'laya-english'), device='cpu')
        self.provenance = {name: json.loads((home / file).read_text(encoding='utf-8'))
                           for name, file in [('decision', 'model-provenance.json'),
                                              ('reranker', 'reranker-provenance.json')]}
        self.provenance['runtime'] = {name: version(name) for name in
                                      ('laya', 'torch', 'transformers', 'huggingface-hub')}

    def route(self, payload):
        task, candidates = validate(payload)
        start = time.perf_counter()
        if not candidates:
            return {'selected': None, 'reason': 'no_eligible_candidates', 'ranking': [],
                    'advisory_only': True, 'evaluated_candidates': 0, 'decision_answers': [],
                    'latency_ms': 0, 'provenance': self.provenance,
                    'limits': 'No eligible candidates; no inference was performed.'}
        if len(self.decision.tok.encode(task, add_special_tokens=False)) > 160:
            raise ValueError('task exceeds the 160-token decision budget; shorten it')
        ranked = []
        for offset in range(0, len(candidates), 16):
            chunk = candidates[offset:offset + 16]
            features = self.tokenizer([task] * len(chunk), [c['description'] for c in chunk],
                                      padding=True, truncation='only_second', max_length=512,
                                      return_tensors='pt')
            with self.torch.inference_mode():
                scores = self.reranker(**features).logits.flatten().tolist()
            ranked.extend({**candidate, 'relevance_logit': round(score, 5)}
                          for candidate, score in zip(chunk, scores))
        ranked.sort(key=lambda c: (-c['relevance_logit'], c['id']))
        shortlist = ranked[:3]
        aliases = {f'candidate_{i}': c['id'] for i, c in enumerate(shortlist)}
        descriptions = {key: self.decision.tok.encode(c['description'], add_special_tokens=False)
                        for key, c in zip(aliases, shortlist)}
        oversized = [aliases[key] for key, tokens in descriptions.items() if len(tokens) > 28]
        criteria = {key: self.decision.tok.decode(tokens[:28]) for key, tokens in descriptions.items()}
        aliases['none'] = None
        criteria['none'] = 'None of these descriptions fits this task, or evidence is insufficient.'
        question = {'type': 'choice', 'instructions': 'Which capability best fits the task?', 'criteria': criteria}
        first = self.decision.predict(task, {'route': question})['answers']['route']
        second = self.decision.predict(task, {'route': {**question, 'criteria': dict(reversed(list(criteria.items())))}})['answers']['route']
        selected, reason = adjudicate(first, second, aliases)
        if oversized:
            selected, reason = None, 'shortlist_descriptions_exceed_decision_budget'
        return {'selected': selected, 'reason': reason, 'advisory_only': True,
                'ranking': [{'id': c['id'], 'relevance_logit': c['relevance_logit']} for c in ranked[:10]],
                'evaluated_candidates': len(candidates), 'decision_answers': [first, second],
                'decision_descriptions': criteria, 'oversized_shortlist': oversized,
                'latency_ms': round((time.perf_counter() - start) * 1000),
                'provenance': self.provenance,
                'limits': 'Logits measure metadata relevance, not model quality. Probabilities are not locally calibrated.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--home', type=Path, default=Path(os.environ.get('LOCALAPPDATA', Path.home() / '.local/share')) / 'finos-decision')
    parser.add_argument('--input', type=Path, help='Read UTF-8 JSON from a file instead of stdin')
    parser.add_argument('--output', type=Path, help='Write UTF-8 JSON to this file instead of stdout')
    args = parser.parse_args()
    try:
        if args.input:
            with args.input.open('rb') as stream:
                raw = stream.read(MAX_INPUT_BYTES + 1)
        else:
            raw = sys.stdin.buffer.read(MAX_INPUT_BYTES + 1)
        if len(raw) > MAX_INPUT_BYTES:
            raise ValueError('input exceeds 2 MB')
        payload = json.loads(raw.decode('utf-8-sig'))
        validate(payload)
        result = json.dumps(LocalRouter(args.home).route(payload), ensure_ascii=True, indent=2)
        if args.output:
            args.output.write_text(result, encoding='utf-8')
        else:
            print(result)
    except (ValueError, OSError) as error:
        print(json.dumps({'error': str(error)}), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
