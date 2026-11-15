from pathlib import Path
import sys
import unittest

_decision_dir = str(Path(__file__).resolve().parent)
if _decision_dir not in sys.path:
    sys.path.insert(0, _decision_dir)

from route import LocalRouter, adjudicate, exclusion_reason, screen_candidates, validate


class RoutingPolicyTests(unittest.TestCase):
    def test_prohibited_aliases_and_case_cannot_bypass_policy(self):
        for identity in [{'provider': 'CODEX'}, {'id': 'k_i_m_i-k3'}, {'aliases': ['MoonShot AI']}]:
            row = {'id': 'candidate', 'description': 'x', 'available': True, **identity}
            self.assertEqual(validate({'task': 'x', 'candidates': [row]})[1], [])

    def test_unknown_auto_identity_cannot_be_marked_available(self):
        row = {'id': 'router/auto/free', 'provider': 'router', 'description': 'x', 'available': True}
        self.assertEqual(validate({'task': 'x', 'candidates': [row]})[1], [])

    def test_non_codex_gpt_is_not_blanket_excluded(self):
        row = {'id': 'gpt-general', 'provider': 'external', 'description': 'x', 'available': True}
        self.assertEqual(len(validate({'task': 'x', 'candidates': [row]})[1]), 1)
    def test_excludes_codex_failed_and_unverified_candidates(self):
        rows = [
            {'id': 'working', 'description': 'review', 'available': True},
            {'id': 'failed', 'description': 'review', 'available': True, 'failed': True},
            {'id': 'catalog-only', 'description': 'review'},
            {'id': 'gpt', 'provider': 'CODEX', 'description': 'review', 'available': True},
        ]
        self.assertEqual(validate({'task': 'review', 'candidates': rows})[1],
                         [{'id': 'working', 'description': 'review'}])

    def test_invalid_inputs_fail_before_model_loading(self):
        for payload in [None, {}, {'task': 'x', 'candidates': []},
                        {'task': 'x', 'candidates': [{'id': 'x', 'description': ''}]}]:
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                validate(payload)

    def test_duplicates_rejected(self):
        item = {'id': 'same', 'description': 'description', 'available': True}
        with self.assertRaises(ValueError):
            validate({'task': 'x', 'candidates': [item, item]})

    def test_order_disagreement_abstains(self):
        aliases = {'a': 'skill-a', 'b': 'skill-b', 'none': None}
        first = {'choice': 'a', 'probabilities': {'a': .8, 'b': .1, 'none': .1}}
        other = {'choice': 'b', 'probabilities': {'a': .1, 'b': .8, 'none': .1}}
        self.assertEqual(adjudicate(first, other, aliases), (None, 'option_order_disagreement'))

    def test_insufficient_confidence_abstains(self):
        answer = {'choice': 'a', 'probabilities': {'a': .51, 'b': .48, 'none': .01}}
        self.assertEqual(adjudicate(answer, answer, {'a': 'a', 'b': 'b', 'none': None})[0], None)

    def test_valid_consistent_recommendation(self):
        answer = {'choice': 'a', 'probabilities': {'a': .8, 'b': .1, 'none': .1}}
        self.assertEqual(adjudicate(answer, answer, {'a': 'skill-a', 'b': 'b', 'none': None}),
                         ('skill-a', 'advisory_recommendation'))

    def test_none_choice_abstains(self):
        answer = {'choice': 'none', 'probabilities': {'a': .1, 'none': .9}}
        self.assertEqual(adjudicate(answer, answer, {'a': 'skill', 'none': None}),
                         (None, 'no_suitable_candidate'))

    def test_tie_abstains_instead_of_crashing(self):
        answer = {'choice': 'b', 'probabilities': {'a': .5, 'b': .5}}
        self.assertEqual(adjudicate(answer, answer, {'a': 'a', 'b': 'b'}),
                         (None, 'insufficient_evidence'))

    def test_string_flags_rejected(self):
        with self.assertRaises(ValueError):
            validate({'task': 'x', 'candidates': [{'id': 'x', 'description': 'x', 'available': 'true'}]})

    def test_empty_eligibility_has_consistent_schema_and_needs_no_model(self):
        router = LocalRouter.__new__(LocalRouter)
        router.provenance = {}
        result = router.route({'task': 'x', 'candidates': [{'id': 'x', 'description': 'x'}]})
        self.assertIsNone(result['selected'])
        self.assertTrue(result['advisory_only'])
        self.assertEqual(result['evaluated_candidates'], 0)
        self.assertEqual(result['decision_answers'], [])

    def test_cpu_batch_bound(self):
        with self.assertRaises(ValueError):
            validate({'task': 'x', 'candidates': [
                {'id': str(i), 'description': 'x', 'available': True} for i in range(257)]})

    def test_limits_rejected(self):
        for task, description in [('x' * 1501, 'x'), ('x', 'x' * 2001)]:
            with self.subTest(task=task[:4]), self.assertRaises(ValueError):
                validate({'task': task, 'candidates': [{'id': 'x', 'description': description}]})

    def test_invalid_distribution_and_nan_rejected(self):
        for probability in [float('nan'), 2, -.1]:
            answer = {'choice': 'a', 'probabilities': {'a': probability, 'b': .1}}
            with self.assertRaises(ValueError):
                adjudicate(answer, answer, {'a': 'a', 'b': 'b'})


if __name__ == '__main__':
    unittest.main()
