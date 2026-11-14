import base64
import contextlib
import hmac
import inspect
import io
import json
import logging
import os
from pathlib import Path
import socket
import sys
import tempfile
import unittest
from unittest.mock import patch
import uuid

# Allow `python -m unittest scripts.decision.test_opencode_decision`.
_decision_dir = str(Path(__file__).resolve().parent)
if _decision_dir not in sys.path:
    sys.path.insert(0, _decision_dir)

import opencode_decision as od
from opencode_decision import (
    ALLOWED_MODELS,
    DECISION_PATH,
    DEFAULT_ORIGIN,
    DEFAULT_PROVIDER,
    OpenCodeDecisionError,
    ServiceEndpoint,
    ask_choice,
    ask_predicate,
    build_loopback_endpoint,
    run_opencode_decision,
)

TEST_PASSWORD = "unit-test-local-password-not-real"
TEST_ENDPOINT = ServiceEndpoint("http", "127.0.0.1", 47831, TEST_PASSWORD)


def choice_question(name="q1", values=("yes", "no")):
    return {
        "type": "choice",
        "name": name,
        "instructions": "Pick one.",
        "choices": [{"value": value} for value in values],
    }


def predicate_question(name="q1"):
    return {
        "type": "predicate",
        "name": name,
        "instructions": "Is the statement true?",
    }


def request_payload(question=None, evidence="synthetic evidence"):
    return {
        "model": {"providerID": DEFAULT_PROVIDER, "id": "d3"},
        "input": [{"type": "text", "text": evidence}],
        "questions": [question or choice_question()],
    }


def choice_answer(name="q1", choice="yes"):
    return {
        "type": "choice",
        "name": name,
        "choice": choice,
        "probabilities": [
            {"value": "yes", "probability": 0.9},
            {"value": "no", "probability": 0.1},
        ],
        "confidence": 0.9,
    }


def response_body(answer=None):
    return {"data": {"answers": [answer or choice_answer()]}}


class FakeResponse:
    def __init__(self, status=200, body=b"", headers=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.status = status
        self.body = body
        self.headers = {
            str(key).lower(): str(value) for key, value in (headers or {}).items()
        }
        self.position = 0
        self.closed = False

    def getheader(self, name, default=None):
        return self.headers.get(str(name).lower(), default)

    def read(self, amount=None):
        if self.position >= len(self.body):
            return b""
        if amount is None or amount < 0:
            amount = len(self.body) - self.position
        chunk = self.body[self.position:self.position + amount]
        self.position += len(chunk)
        return chunk

    def close(self):
        self.closed = True


class FakeHTTPConnection:
    """Record exactly how http.client is asked to send a request."""

    instances = []
    response = None
    error = None
    debuglevel = 0

    @classmethod
    def reset(cls):
        cls.instances = []
        cls.response = None
        cls.error = None

    def __init__(self, host, port, timeout=None, context=None):
        self.host = host
        self.port = port
        self.timeout = timeout
        self.context = context
        self.method = None
        self.path = None
        self.putrequest_kwargs = {}
        self.headers = []
        self.body = None
        self.sock = None
        self.closed = False
        FakeHTTPConnection.instances.append(self)

    def putrequest(self, method, path, **kwargs):
        self.method = method
        self.path = path
        self.putrequest_kwargs = kwargs

    def putheader(self, name, value):
        self.headers.append((str(name), str(value)))

    def endheaders(self, body=None):
        self.body = body

    def getresponse(self):
        if FakeHTTPConnection.error is not None:
            raise FakeHTTPConnection.error
        if FakeHTTPConnection.response is None:
            raise AssertionError("fake response was not configured")
        return FakeHTTPConnection.response

    def close(self):
        self.closed = True

    def header(self, name):
        for key, value in self.headers:
            if key.lower() == name.lower():
                return value
        return None


class PayloadValidationTests(unittest.TestCase):
    def setUp(self):
        FakeHTTPConnection.reset()
        self.endpoint_patch = patch.object(
            od, "_resolve_service_endpoint", return_value=TEST_ENDPOINT
        )
        self.endpoint_patch.start()
        self.addCleanup(self.endpoint_patch.stop)
        self.http_patch = patch.object(
            od.http.client, "HTTPConnection", FakeHTTPConnection
        )
        self.http_patch.start()
        self.addCleanup(self.http_patch.stop)

    def assert_invalid(self, payload):
        with self.assertRaises(OpenCodeDecisionError):
            run_opencode_decision(payload)
        self.assertEqual([], FakeHTTPConnection.instances, "request sent before validation")

    def test_invalid_model_names_are_rejected(self):
        for model in (None, "", "gpt-4o", "D3"):
            with self.subTest(model=model):
                payload = request_payload()
                payload["model"]["id"] = model
                self.assert_invalid(payload)

    def test_model_object_and_provider_are_required(self):
        for payload in (
            {"input": [{"type": "text", "text": "x"}], "questions": [choice_question()]},
            {"model": "d3", "input": [{"type": "text", "text": "x"}], "questions": [choice_question()]},
            {"model": {"id": "d3"}, "input": [{"type": "text", "text": "x"}], "questions": [choice_question()]},
        ):
            with self.subTest(payload=payload):
                self.assert_invalid(payload)

    def test_input_and_questions_are_nonempty(self):
        for payload in (
            {"model": {"providerID": DEFAULT_PROVIDER, "id": "d3"}, "input": [], "questions": [choice_question()]},
            {"model": {"providerID": DEFAULT_PROVIDER, "id": "d3"}, "input": [{"type": "text", "text": "x"}], "questions": []},
            {"model": {"providerID": DEFAULT_PROVIDER, "id": "d3"}, "questions": [choice_question()]},
            {"model": {"providerID": DEFAULT_PROVIDER, "id": "d3"}, "input": [{"type": "text", "text": "x"}]},
        ):
            with self.subTest(payload=payload):
                self.assert_invalid(payload)

    def test_text_part_requires_text(self):
        payload = request_payload()
        payload["input"] = [{"type": "text"}]
        self.assert_invalid(payload)

    def test_questions_are_typed_and_uniquely_named(self):
        payload = request_payload()
        payload["questions"] = [{"type": "unknown", "name": "q1", "instructions": "x"}]
        self.assert_invalid(payload)

        payload = request_payload(choice_question())
        payload["questions"].append(choice_question())
        self.assert_invalid(payload)

        payload = request_payload()
        payload["questions"][0]["choices"] = []
        self.assert_invalid(payload)

        payload = request_payload()
        payload["questions"][0]["choices"] = [{"value": "yes"}, {"value": "yes"}]
        self.assert_invalid(payload)

    def test_predicate_criteria_are_typed(self):
        payload = request_payload(predicate_question())
        payload["questions"][0]["criteria"] = {"true": "yes", "other": "no"}
        self.assert_invalid(payload)

        payload = request_payload(predicate_question())
        payload["questions"][0]["criteria"] = "not an object"
        self.assert_invalid(payload)

    def test_helpers_reject_unknown_models_without_network(self):
        with self.assertRaises(ValueError):
            ask_choice("q", "i", [{"value": "a"}], "e", model="unknown-only")
        with self.assertRaises(ValueError):
            ask_predicate("q", "i", "e", model="unknown-only")
        self.assertEqual([], FakeHTTPConnection.instances)
        self.assertEqual(["d3", "d3-flash", "Clef"], list(ALLOWED_MODELS))

class ResponseValidationTests(unittest.TestCase):
    def setUp(self):
        FakeHTTPConnection.reset()
        self.endpoint_patch = patch.object(
            od, "_resolve_service_endpoint", return_value=TEST_ENDPOINT
        )
        self.endpoint_patch.start()
        self.addCleanup(self.endpoint_patch.stop)
        self.http_patch = patch.object(
            od.http.client, "HTTPConnection", FakeHTTPConnection
        )
        self.http_patch.start()
        self.addCleanup(self.http_patch.stop)

    def call(self, body, status=200, headers=None):
        FakeHTTPConnection.response = FakeResponse(status, body, headers)
        return run_opencode_decision(request_payload(), timeout=5)

    def failure(self, body, status=200, headers=None):
        with self.assertRaises(OpenCodeDecisionError) as context:
            self.call(body, status=status, headers=headers)
        return str(context.exception)

    def test_choice_response_is_returned(self):
        result = self.call(json.dumps(response_body()))
        self.assertEqual("yes", result["data"]["answers"][0]["choice"])

    def test_extra_reordered_duplicate_and_missing_answers_fail(self):
        payload = request_payload(choice_question("first"))
        payload["questions"] = [choice_question("first"), choice_question("second")]
        valid = [choice_answer("first"), choice_answer("second")]
        bodies = (
            [{"name": "extra", "type": "choice", "choice": "yes"}] + valid,
            [valid[0], valid[0], valid[1]],
            [valid[1], valid[0]],
            [valid[0]],
            [valid[0], valid[0]],
        )
        for answers in bodies:
            with self.subTest(answers=answers):
                FakeHTTPConnection.response = FakeResponse(
                    200, json.dumps({"data": {"answers": answers}})
                )
                with self.assertRaises(OpenCodeDecisionError):
                    run_opencode_decision(payload, timeout=5)

    def test_type_mismatch_does_not_echo_response_type(self):
        sentinel = "response-sentinel-" + uuid.uuid4().hex
        answer = choice_answer()
        answer["type"] = sentinel
        message = self.failure(json.dumps(response_body(answer)))
        self.assertIn("Type mismatch", message)
        self.assertTrue(sentinel not in message)

    def test_invalid_choice_value_fails(self):
        message = self.failure(json.dumps(response_body(choice_answer(choice="maybe"))))
        self.assertIn("Invalid or missing choice", message)

    def test_choice_probabilities_and_confidence_are_bounded(self):
        for field in ("probability", "confidence"):
            for bad in (-0.01, 1.01, float("nan"), float("inf"), "0.5", True, None):
                with self.subTest(field=field, bad=bad):
                    answer = choice_answer()
                    if field == "probability":
                        answer["probabilities"][0]["probability"] = bad
                    else:
                        answer["confidence"] = bad
                    with self.assertRaises(OpenCodeDecisionError):
                        self.call(json.dumps(response_body(answer)))

    def test_duplicate_probability_value_fails(self):
        answer = choice_answer()
        answer["probabilities"] = [
            {"value": "yes", "probability": 0.6},
            {"value": "yes", "probability": 0.4},
        ]
        message = self.failure(json.dumps(response_body(answer)))
        self.assertIn("Duplicate probability value", message)

    def test_predicate_response_and_bounds(self):
        payload = request_payload(predicate_question())
        answer = {"type": "predicate", "name": "q1", "probability": 0.75}
        FakeHTTPConnection.response = FakeResponse(
            200, json.dumps({"data": {"answers": [answer]}})
        )
        result = run_opencode_decision(payload, timeout=5)
        self.assertEqual(0.75, result["data"]["answers"][0]["probability"])

        for bad in (-0.1, 1.1, float("nan"), True, "0.5", None):
            with self.subTest(bad=bad):
                answer = {"type": "predicate", "name": "q1", "probability": bad}
                FakeHTTPConnection.response = FakeResponse(
                    200, json.dumps({"data": {"answers": [answer]}})
                )
                with self.assertRaises(OpenCodeDecisionError):
                    run_opencode_decision(payload, timeout=5)

    def test_error_answer_does_not_leak_reason_or_message(self):
        sentinel = "server-answer-detail-" + uuid.uuid4().hex
        answer = {
            "type": "error",
            "name": "q1",
            "reason": sentinel,
            "message": sentinel,
        }
        message = self.failure(json.dumps(response_body(answer)))
        self.assertIn("returned no answer", message)
        self.assertTrue(sentinel not in message)

    def test_server_error_body_is_not_echoed(self):
        sentinel = "server-stack-detail-" + uuid.uuid4().hex
        message = self.failure(
            json.dumps({"_tag": "InternalServerError", "message": sentinel})
        )
        self.assertIn("rejected by server error", message)
        self.assertTrue(sentinel not in message)

    def test_malformed_envelopes_fail_closed(self):
        cases = (
            (b"", "empty output"),
            (b"   \n", "empty output"),
            (b"not-json", "invalid JSON"),
            (b"[]", "not a valid object"),
            (json.dumps({"status": "ok"}).encode(), "missing 'data' envelope"),
            (json.dumps({"data": {"answers": []}}).encode(), "contains no answers"),
            (json.dumps({"data": {"answers": [None]}}).encode(), "not an object"),
        )
        for body, expected in cases:
            with self.subTest(body=body):
                message = self.failure(body)
                self.assertIn(expected, message)

    def test_oversized_declared_and_streamed_responses_fail(self):
        message = self.failure(
            json.dumps(response_body()),
            headers={"Content-Length": str(od.MAX_RESPONSE_BYTES + 1)},
        )
        self.assertIn("exceeds the local transport size limit", message)

        huge = b"x" * (od.MAX_RESPONSE_BYTES + 1)
        message = self.failure(huge)
        self.assertIn("exceeds the local transport size limit", message)

    def test_http_errors_are_sanitized_and_redirects_are_not_followed(self):
        sentinel = "server-body-" + uuid.uuid4().hex
        cases = (
            (302, "redirect"),
            (401, "rejected the local credential"),
            (403, "rejected the local credential"),
            (404, "not available"),
            (500, "HTTP 500"),
        )
        for status, expected in cases:
            with self.subTest(status=status):
                FakeHTTPConnection.reset()
                FakeHTTPConnection.response = FakeResponse(status, sentinel)
                message = self.failure(sentinel, status=status)
                self.assertIn(expected, message)
                self.assertTrue(sentinel not in message, "response body leaked")
                self.assertTrue(TEST_PASSWORD not in message, "credential leaked")
                self.assertEqual(1, len(FakeHTTPConnection.instances))

    def test_timeout_and_transport_errors_are_sanitized(self):
        sentinel = "network-detail-" + uuid.uuid4().hex
        cases = (
            (socket.timeout(sentinel), "timed out after 5.0s"),
            (od.http.client.HTTPException(sentinel), "Could not reach"),
            (OSError(sentinel), "Could not reach"),
        )
        for error, expected in cases:
            with self.subTest(kind=expected):
                FakeHTTPConnection.reset()
                FakeHTTPConnection.error = error
                message = self.failure(b"")
                self.assertIn(expected, message)
                self.assertTrue(sentinel not in message)


class TransportSecurityTests(unittest.TestCase):
    def setUp(self):
        FakeHTTPConnection.reset()

    def test_evidence_is_body_only_and_credentials_stay_private(self):
        evidence = "synthetic-evidence-" + uuid.uuid4().hex
        credential = "synthetic-credential-" + uuid.uuid4().hex
        endpoint = ServiceEndpoint("http", "127.0.0.1", 47831, credential)
        response = response_body(choice_answer("transport_smoke"))
        FakeHTTPConnection.response = FakeResponse(200, json.dumps(response))

        argv_before = list(sys.argv)
        env_before = dict(os.environ)
        logs = []
        handler = logging.Handler()
        handler.emit = lambda record: logs.append(record.getMessage())
        root = logging.getLogger()
        root.addHandler(handler)

        stdout = io.StringIO()
        stderr = io.StringIO()
        encoded = base64.b64encode(
            f"opencode:{credential}".encode("ascii")
        ).decode("ascii")
        expected_auth = f"Basic {encoded}"

        try:
            with patch.object(
                od, "_resolve_service_endpoint", return_value=endpoint
            ), patch.object(
                od.http.client, "HTTPConnection", FakeHTTPConnection
            ), patch(
                "subprocess.run", side_effect=AssertionError("no CLI fallback")
            ), patch(
                "subprocess.Popen", side_effect=AssertionError("no CLI fallback")
            ), patch(
                "os.system", side_effect=AssertionError("no shell fallback")
            ), patch(
                "tempfile.NamedTemporaryFile",
                side_effect=AssertionError("no temporary evidence file"),
            ), patch(
                "tempfile.mkstemp",
                side_effect=AssertionError("no temporary evidence file"),
            ), patch(
                "tempfile.TemporaryFile",
                side_effect=AssertionError("no temporary evidence file"),
            ), contextlib.redirect_stdout(
                stdout
            ), contextlib.redirect_stderr(
                stderr
            ):
                result = ask_choice(
                    name="transport_smoke",
                    instructions="Choose one synthetic value.",
                    choices=[
                        {"value": "yes", "description": "Synthetic yes"},
                        {"value": "no", "description": "Synthetic no"},
                    ],
                    evidence=evidence,
                    model="d3",
                )
        finally:
            root.removeHandler(handler)

        self.assertEqual(response, result)
        self.assertEqual(1, len(FakeHTTPConnection.instances))
        connection = FakeHTTPConnection.instances[0]
        self.assertEqual("POST", connection.method)
        self.assertEqual(DECISION_PATH, connection.path)
        self.assertEqual("127.0.0.1", connection.host)
        self.assertEqual(47831, connection.port)
        self.assertTrue(connection.closed)

        body = connection.body
        self.assertIsInstance(body, bytes)
        parsed = json.loads(body.decode("utf-8"))
        self.assertEqual(evidence, parsed["input"][0]["text"])
        self.assertTrue(evidence.encode("utf-8") in body)
        self.assertTrue("d3" == parsed["model"]["id"])

        self.assertTrue(credential not in body.decode("utf-8", "replace"))
        self.assertTrue(credential not in connection.path)
        self.assertTrue(
            not any(
                credential in key or credential in value
                for key, value in connection.headers
            ),
            "credential in a non-auth header",
        )
        self.assertTrue(
            not any(
                evidence in key or evidence in value
                for key, value in connection.headers
            ),
            "evidence in headers",
        )
        auth_values = [
            value
            for key, value in connection.headers
            if key.lower() == "authorization"
        ]
        self.assertTrue(len(auth_values) == 1, "one authorization header")
        self.assertTrue(
            hmac.compare_digest(auth_values[0], expected_auth),
            "authorization header mismatch",
        )
        content_lengths = [
            value
            for key, value in connection.headers
            if key.lower() == "content-length"
        ]
        self.assertEqual([str(len(body))], content_lengths)

        self.assertEqual(argv_before, list(sys.argv))
        self.assertEqual(env_before, dict(os.environ))
        self.assertTrue(not any(evidence in arg for arg in sys.argv))
        self.assertTrue(not any(credential in arg for arg in sys.argv))
        self.assertTrue(not any(evidence in value for value in os.environ.values()))
        self.assertTrue(not any(credential in value for value in os.environ.values()))
        self.assertTrue(not any(evidence in message for message in logs))
        self.assertTrue(not any(credential in message for message in logs))
        for output in (stdout.getvalue(), stderr.getvalue()):
            self.assertTrue(evidence not in output)
            self.assertTrue(credential not in output)
        self.assertTrue(credential not in repr(endpoint))

    def test_missing_credentials_fail_closed_without_http_or_cli(self):
        with patch.object(
            od, "_load_local_settings", return_value=(None, None)
        ), patch.object(od, "_env_password", return_value=None), patch.object(
            od.http.client, "HTTPConnection", FakeHTTPConnection
        ), patch(
            "subprocess.run", side_effect=AssertionError("no CLI fallback")
        ), patch(
            "subprocess.Popen", side_effect=AssertionError("no CLI fallback")
        ), patch(
            "os.system", side_effect=AssertionError("no shell fallback")
        ):
            with self.assertRaises(OpenCodeDecisionError) as context:
                run_opencode_decision(request_payload())
        self.assertIn("missing local service credential", str(context.exception))
        self.assertEqual([], FakeHTTPConnection.instances)
        self.assertFalse(hasattr(od, "subprocess"))

class OriginDiscoveryTests(unittest.TestCase):
    def test_xdg_state_home_is_first_candidate(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.dict(os.environ, {"XDG_STATE_HOME": directory}, clear=False):
                paths = od._state_paths()
        self.assertEqual(
            Path(directory) / "opencode" / "service.json",
            paths[0],
            "documented service state must be discovered first",
        )

    def test_state_file_supplies_origin_and_credential(self):
        with tempfile.TemporaryDirectory() as directory:
            state_dir = Path(directory) / "opencode"
            state_dir.mkdir()
            (state_dir / "service.json").write_text(
                json.dumps(
                    {
                        "id": "test-service",
                        "version": "2.3.0",
                        "url": "http://127.0.0.1:47831",
                        "pid": 1,
                        "password": TEST_PASSWORD,
                    }
                ),
                encoding="utf-8",
            )
            stale = "stale-environment-password-" + uuid.uuid4().hex
            with patch.dict(
                os.environ,
                {"XDG_STATE_HOME": directory, "OPENCODE_PASSWORD": stale},
                clear=False,
            ):
                endpoint = od._resolve_service_endpoint()
        self.assertEqual("127.0.0.1", endpoint.host)
        self.assertEqual(47831, endpoint.port)
        self.assertTrue(hmac.compare_digest(endpoint.password, TEST_PASSWORD))

    def test_default_origin_is_loopback(self):
        self.assertEqual("http://127.0.0.1:49374", DEFAULT_ORIGIN)

    def test_malformed_state_is_ignored(self):
        with tempfile.TemporaryDirectory() as directory:
            state_file = Path(directory) / "service.json"
            state_file.write_text("{not-json", encoding="utf-8")
            with patch.object(od, "_state_paths", return_value=[state_file]):
                url, password = od._load_local_settings()
        self.assertIsNone(url)
        self.assertIsNone(password)

    def test_non_loopback_service_state_is_rejected_before_connect(self):
        with patch.object(
            od,
            "_load_local_settings",
            return_value=("http://example.com:47831", TEST_PASSWORD),
        ), patch.object(od.http.client, "HTTPConnection", FakeHTTPConnection):
            with self.assertRaises(OpenCodeDecisionError) as context:
                run_opencode_decision(request_payload())
        self.assertIn("non-loopback", str(context.exception))
        self.assertEqual([], FakeHTTPConnection.instances)

    def test_origin_validation_rejects_credentials_paths_and_bad_ports(self):
        bad_urls = (
            "http://user:pass@127.0.0.1:47831",
            "http://127.0.0.1:47831/path",
            "http://127.0.0.1:47831?query=1",
            "http://127.0.0.1:47831#fragment",
            "http://127.0.0.1",
            "http://127.0.0.1:0",
            "ftp://127.0.0.1:47831",
        )
        for url in bad_urls:
            with self.subTest(url=url):
                with self.assertRaises(OpenCodeDecisionError):
                    build_loopback_endpoint(url, TEST_PASSWORD)

    def test_localhost_must_resolve_only_to_loopback(self):
        loopback = [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 47831)),
            (socket.AF_INET6, socket.SOCK_STREAM, 6, "", ("::1", 47831, 0, 0)),
        ]
        with patch.object(od.socket, "getaddrinfo", return_value=loopback):
            endpoint = build_loopback_endpoint(
                "http://localhost:47831", TEST_PASSWORD
            )
        self.assertEqual("127.0.0.1", endpoint.host)

        non_loopback = [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.7", 47831))
        ]
        with patch.object(od.socket, "getaddrinfo", return_value=non_loopback):
            with self.assertRaises(OpenCodeDecisionError):
                build_loopback_endpoint("http://localhost:47831", TEST_PASSWORD)

    def test_ipv6_loopback_is_accepted(self):
        endpoint = build_loopback_endpoint("http://[::1]:47831", TEST_PASSWORD)
        self.assertEqual("::1", endpoint.host)
        self.assertEqual("[::1]:47831", endpoint.host_header)

    def test_invalid_passwords_are_rejected(self):
        for password in (
            "",
            "line\nbreak",
            "carriage\rreturn",
            "nul\x00byte",
            "x" * 4097,
            "non-ascii-\u00e9",
        ):
            with self.subTest(length=len(password)):
                with self.assertRaises(OpenCodeDecisionError):
                    build_loopback_endpoint("http://127.0.0.1:47831", password)

    def test_endpoint_repr_hides_password(self):
        endpoint = build_loopback_endpoint(
            "http://127.0.0.1:47831", TEST_PASSWORD
        )
        self.assertTrue(TEST_PASSWORD not in repr(endpoint))

    def test_source_has_no_process_or_temporary_file_transport(self):
        source = inspect.getsource(od)
        self.assertNotIn("subprocess", source)
        self.assertNotIn("--data", source)
        self.assertNotIn("tempfile", source)
        self.assertNotIn("urllib.request", source)


class CliTests(unittest.TestCase):
    def test_stdin_cli_keeps_request_out_of_arguments_and_output(self):
        sentinel = "cli-evidence-" + uuid.uuid4().hex
        payload = request_payload(
            choice_question("cli_question"),
            evidence=sentinel,
        )
        result = response_body(choice_answer("cli_question"))
        stdout = io.StringIO()
        stderr = io.StringIO()
        argv_before = list(sys.argv)
        with patch.object(od, "run_opencode_decision", return_value=result) as runner:
            with patch("sys.stdin", io.StringIO(json.dumps(payload))):
                with contextlib.redirect_stdout(
                    stdout
                ), contextlib.redirect_stderr(stderr):
                    code = od.main(["--input", "-"])
        self.assertEqual(0, code)
        runner.assert_called_once_with(payload)
        self.assertEqual(result, json.loads(stdout.getvalue()))
        self.assertTrue(sentinel not in stdout.getvalue())
        self.assertTrue(sentinel not in stderr.getvalue())
        self.assertTrue(not any(sentinel in arg for arg in sys.argv))
        self.assertEqual(argv_before, list(sys.argv))

    def test_cli_read_error_is_sanitized(self):
        stdout = io.StringIO()
        stderr = io.StringIO()
        missing = Path(tempfile.gettempdir()) / "missing-request-file.json"
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = od.main(["--input", str(missing)])
        self.assertEqual(1, code)
        self.assertIn("could not read a JSON request object", stderr.getvalue())
        self.assertEqual("", stdout.getvalue())


class LiveOpenCodeDecisionTests(unittest.TestCase):
    """Opt-in live checks; normal discovery skips them."""

    @unittest.skipUnless(
        os.environ.get("OPENCODE_DECISION_LIVE") == "1",
        "set OPENCODE_DECISION_LIVE=1 to run the harmless live d3 check",
    )
    def test_live_d3_works_and_keeps_evidence_and_auth_private(self):
        if not any(path.is_file() for path in od._state_paths()):
            self.skipTest("no local OpenCode service state file is available")

        sentinel = "live-evidence-" + uuid.uuid4().hex
        evidence = (
            "Synthetic transport verification only. This is not customer data. "
            f"Marker: {sentinel}. The sky is blue during a clear day."
        )
        argv_before = list(sys.argv)
        env_before = dict(os.environ)
        logs = []

        class ListHandler(logging.Handler):
            def emit(self, record):
                logs.append(record.getMessage())

        handler = ListHandler()
        root = logging.getLogger()
        root.addHandler(handler)
        stdout = io.StringIO()
        stderr = io.StringIO()
        try:
            with patch(
                "subprocess.run",
                side_effect=AssertionError("no child process transport"),
            ), patch(
                "subprocess.Popen",
                side_effect=AssertionError("no child process transport"),
            ), patch(
                "os.system", side_effect=AssertionError("no shell transport")
            ), contextlib.redirect_stdout(
                stdout
            ), contextlib.redirect_stderr(
                stderr
            ):
                result = ask_choice(
                    name="decision_transport_smoke",
                    instructions=(
                        "Synthetic smoke test only. Answer from the supplied "
                        "evidence: which color is the clear sky?"
                    ),
                    choices=[
                        {"value": "blue", "description": "Synthetic blue"},
                        {"value": "green", "description": "Synthetic green"},
                    ],
                    evidence=evidence,
                    model="d3",
                    timeout=90,
                )
        finally:
            root.removeHandler(handler)

        data = result["data"]
        answers = data["answers"]
        self.assertTrue(len(answers) == 1)
        answer = answers[0]
        self.assertEqual("decision_transport_smoke", answer["name"])
        self.assertIn(answer["choice"], ("blue", "green"))
        self.assertGreaterEqual(answer["confidence"], 0.0)
        self.assertLessEqual(answer["confidence"], 1.0)
        self.assertIsInstance(data.get("native"), dict)

        endpoint = od._resolve_service_endpoint()
        credential = endpoint.password
        response_text = json.dumps(result, ensure_ascii=False)
        self.assertTrue(credential not in response_text)
        self.assertTrue(credential not in repr(endpoint))

        self.assertEqual(argv_before, list(sys.argv))
        self.assertTrue(not any(sentinel in arg for arg in sys.argv))
        self.assertTrue(not any(credential in arg for arg in sys.argv))

        if os.name == "nt":
            import ctypes

            kernel32 = ctypes.windll.kernel32
            kernel32.GetCommandLineW.restype = ctypes.c_wchar_p
            command_line = kernel32.GetCommandLineW()
            self.assertTrue(sentinel not in command_line)
            self.assertTrue(credential not in command_line)

        after = dict(os.environ)
        self.assertEqual(env_before, after)
        self.assertTrue(not any(sentinel in value for value in after.values()))
        if not od._env_password():
            self.assertTrue(
                not any(credential in value for value in after.values())
            )

        for message in logs:
            self.assertTrue(sentinel not in message)
            self.assertTrue(credential not in message)
        for output in (stdout.getvalue(), stderr.getvalue()):
            self.assertTrue(sentinel not in output)
            self.assertTrue(credential not in output)

        record = Path(__file__).resolve().parents[2] / "docs" / "review" / (
            "decision-transport-live-2026-11-14.json"
        )
        record.write_text(
            json.dumps(result, indent=2) + "\n", encoding="utf-8"
        )


if __name__ == "__main__":
    unittest.main()
