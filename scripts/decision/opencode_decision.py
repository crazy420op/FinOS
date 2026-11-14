"""OpenCode Decision API Adapter.

Native decision-model access (d3, d3-flash, Clef) through OpenCode's
``/api/experimental/generate/decisions`` endpoint using only the Python
standard library.

Transport policy
----------------
* The request JSON is sent as an HTTP request body to an already-running local
  OpenCode service. It is never placed in a child process argument list,
  environment variable, log line, or temporary file.
* The service origin must be loopback: a literal ``127.0.0.1`` / ``::1``
  address, or ``localhost`` that resolves only to loopback. An explicit port
  is required.
* HTTP redirects are never followed. Proxy environment variables and platform
  proxy settings are not consulted (``http.client`` connects directly).
* The existing local service credential is read from OpenCode's local service
  state. ``OPENCODE_PASSWORD`` / ``OPENCODE_SERVER_PASSWORD`` remain supported
  only as fallbacks when no service state credential is present, so a stale
  inherited value cannot override the running service. The adapter never
  creates, prints, logs, or persists a credential.
* There is no CLI fallback. Missing credentials, a non-loopback origin,
  transport errors, non-200 responses, oversized bodies, and invalid typed
  answers all fail closed.

Data-minimization limit
-----------------------
Removing evidence from child process arguments does **not** make evidence safe
to send to an external decision provider. The local OpenCode service forwards
the request input to its configured AI provider. Use synthetic or redacted
evidence only; never include credentials, customer PII, bank account data,
tokens, or production records. Minimising what enters the payload is still
required after this transport change.

Request/response validation
---------------------------
Responses must contain exactly one answer per requested question, in request
order, with no extra, duplicate, reordered, or mistyped answers. Choice
probabilities, confidence values, and predicate probabilities must be
finite numbers in ``[0.0, 1.0]``. Error messages are sanitised and never include
the evidence, request body, response body, credential, or server trace.
"""
from __future__ import annotations

import argparse
import base64
import http.client
import ipaddress
import json
import math
import os
import socket
import ssl
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union
from urllib.parse import urlsplit

ALLOWED_MODELS = ("d3", "d3-flash", "Clef")
DEFAULT_MODEL = "d3"
DEFAULT_PROVIDER = "tokenlab"

DECISION_PATH = "/api/experimental/generate/decisions"
DEFAULT_ORIGIN = "http://127.0.0.1:49374"
BASIC_USERNAME = "opencode"

MAX_STATE_BYTES = 1024 * 1024
MAX_REQUEST_BYTES = 8 * 1024 * 1024
MAX_RESPONSE_BYTES = 4 * 1024 * 1024
READ_CHUNK_BYTES = 64 * 1024
MAX_PASSWORD_CHARS = 4096

_STATE_ENV = "XDG_STATE_HOME"
_PASSWORD_ENVS = ("OPENCODE_PASSWORD", "OPENCODE_SERVER_PASSWORD")


class OpenCodeDecisionError(RuntimeError):
    """Raised when an OpenCode decision request fails."""


@dataclass(frozen=True)
class ServiceEndpoint:
    """Validated loopback endpoint and its existing local credential."""

    scheme: str
    host: str
    port: int
    password: str = field(repr=False)
    path: str = DECISION_PATH

    @property
    def host_header(self) -> str:
        if ":" in self.host:
            return f"[{self.host}]:{self.port}"
        return f"{self.host}:{self.port}"


def _state_paths() -> List[Path]:
    """Return candidate local service-state files in discovery order."""
    paths: List[Path] = []
    state_home = os.environ.get(_STATE_ENV)
    if state_home and os.path.isabs(state_home):
        paths.append(Path(state_home) / "opencode" / "service.json")
    try:
        paths.append(Path.home() / ".local" / "state" / "opencode" / "service.json")
    except (RuntimeError, OSError):
        pass

    deduped: List[Path] = []
    seen = set()
    for path in paths:
        key = os.path.normcase(str(path))
        if key not in seen:
            seen.add(key)
            deduped.append(path)
    return deduped


def _read_json_object(path: Path) -> Optional[Dict[str, Any]]:
    """Read a small JSON object without exposing its contents in errors."""
    try:
        if not path.is_file():
            return None
        if path.stat().st_size > MAX_STATE_BYTES:
            return None
        with path.open("r", encoding="utf-8") as handle:
            raw = handle.read(MAX_STATE_BYTES + 1)
        if len(raw) > MAX_STATE_BYTES:
            return None
        data = json.loads(raw)
    except (OSError, ValueError, RecursionError):
        return None
    return data if isinstance(data, dict) else None


def _load_local_settings() -> Tuple[Optional[str], Optional[str]]:
    """Return ``(url, password)`` from local service state, if present.

    The file may contain unrelated keys; only these two are retained. The
    contents are never logged or included in an exception.
    """
    url: Optional[str] = None
    password: Optional[str] = None
    for path in _state_paths():
        data = _read_json_object(path)
        if data is None:
            continue
        candidate_url = data.get("url")
        candidate_password = data.get("password")
        if url is None and isinstance(candidate_url, str) and candidate_url.strip():
            url = candidate_url.strip()
        if password is None and isinstance(candidate_password, str) and candidate_password:
            password = candidate_password
        if url is not None and password is not None:
            break
    return url, password


def _env_password() -> Optional[str]:
    for name in _PASSWORD_ENVS:
        value = os.environ.get(name)
        if isinstance(value, str) and value:
            return value
    return None


def _validate_password(password: str) -> None:
    if not password or len(password) > MAX_PASSWORD_CHARS:
        raise OpenCodeDecisionError(
            "No safe local OpenCode decision transport is available "
            "(invalid local service credential)"
        )
    if any(ord(char) < 32 or ord(char) == 127 for char in password):
        raise OpenCodeDecisionError(
            "No safe local OpenCode decision transport is available "
            "(invalid local service credential)"
        )
    try:
        password.encode("ascii")
    except UnicodeEncodeError:
        raise OpenCodeDecisionError(
            "No safe local OpenCode decision transport is available "
            "(invalid local service credential)"
        ) from None


def _loopback_host(hostname: str, port: int) -> str:
    """Normalise a host to a numeric loopback address, or fail closed."""
    if hostname.lower() == "localhost":
        try:
            addresses = socket.getaddrinfo(
                "localhost", port, type=socket.SOCK_STREAM
            )
        except OSError:
            raise OpenCodeDecisionError(
                "No safe local OpenCode decision transport is available "
                "(localhost did not resolve)"
            ) from None

        resolved: List[str] = []
        for info in addresses:
            address = info[4][0]
            try:
                ip = ipaddress.ip_address(address)
            except ValueError:
                raise OpenCodeDecisionError(
                    "Refusing a non-loopback OpenCode decision service origin"
                ) from None
            if not ip.is_loopback or getattr(ip, "scope_id", None):
                raise OpenCodeDecisionError(
                    "Refusing a non-loopback OpenCode decision service origin"
                )
            resolved.append(str(ip))
        if not resolved:
            raise OpenCodeDecisionError(
                "No safe local OpenCode decision transport is available "
                "(localhost did not resolve)"
            )
        if "127.0.0.1" in resolved:
            return "127.0.0.1"
        return resolved[0]

    try:
        ip = ipaddress.ip_address(hostname)
    except ValueError:
        raise OpenCodeDecisionError(
            "Refusing a non-loopback OpenCode decision service origin"
        ) from None
    if not ip.is_loopback or getattr(ip, "scope_id", None):
        raise OpenCodeDecisionError(
            "Refusing a non-loopback OpenCode decision service origin"
        )
    return str(ip)


def build_loopback_endpoint(raw_url: str, password: str) -> ServiceEndpoint:
    """Validate an OpenCode origin and build a loopback-only endpoint."""
    _validate_password(password)
    if not isinstance(raw_url, str) or not raw_url.strip():
        raise OpenCodeDecisionError(
            "No safe local OpenCode decision transport is available "
            "(missing service origin)"
        )

    try:
        parts = urlsplit(raw_url.strip())
        port = parts.port
    except ValueError:
        raise OpenCodeDecisionError(
            "No safe local OpenCode decision transport is available "
            "(invalid service origin)"
        ) from None

    if parts.scheme.lower() not in ("http", "https"):
        raise OpenCodeDecisionError(
            "No safe local OpenCode decision transport is available "
            "(service origin must use http or https)"
        )
    if parts.username is not None or parts.password is not None:
        raise OpenCodeDecisionError(
            "Refusing an OpenCode decision service origin that embeds credentials"
        )
    if not parts.hostname:
        raise OpenCodeDecisionError(
            "No safe local OpenCode decision transport is available "
            "(service origin has no host)"
        )
    if parts.query or parts.fragment:
        raise OpenCodeDecisionError(
            "No safe local OpenCode decision transport is available "
            "(service origin must not contain a query or fragment)"
        )
    if parts.path not in ("", "/"):
        raise OpenCodeDecisionError(
            "No safe local OpenCode decision transport is available "
            "(service origin must not contain a path prefix)"
        )
    if port is None or not 1 <= port <= 65535:
        raise OpenCodeDecisionError(
            "No safe local OpenCode decision transport is available "
            "(service origin must include an explicit port)"
        )

    host = _loopback_host(parts.hostname, port)
    return ServiceEndpoint(scheme=parts.scheme.lower(), host=host, port=port, password=password)


def _resolve_service_endpoint() -> ServiceEndpoint:
    """Resolve the existing local service origin and credential safely."""
    state_url, state_password = _load_local_settings()
    # The running service's state file is the credential authority. An
    # inherited OPENCODE_* value may belong to a different (or stale) server;
    # honor it only when no local service state supplies a credential.
    password = state_password or _env_password()
    if password is None:
        raise OpenCodeDecisionError(
            "No safe local OpenCode decision transport is available "
            "(missing local service credential)"
        )
    return build_loopback_endpoint(state_url or DEFAULT_ORIGIN, password)


def _is_finite_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def _is_probability(value: Any) -> bool:
    return _is_finite_number(value) and 0.0 <= float(value) <= 1.0


def _validate_choice_question(question: Dict[str, Any]) -> None:
    name = question.get("name")
    choices = question.get("choices")
    if not isinstance(choices, list) or not choices:
        raise OpenCodeDecisionError(f"Question '{name}' has no choices")
    seen = set()
    for choice in choices:
        if not isinstance(choice, dict):
            raise OpenCodeDecisionError(f"Question '{name}' has an invalid choice entry")
        value = choice.get("value")
        if not isinstance(value, str) or not value:
            raise OpenCodeDecisionError(f"Question '{name}' has an invalid choice value")
        if value in seen:
            raise OpenCodeDecisionError(f"Question '{name}' has duplicate choice values")
        seen.add(value)
        description = choice.get("description")
        if description is not None and not isinstance(description, str):
            raise OpenCodeDecisionError(f"Question '{name}' has an invalid choice description")


def _validate_question(question: Any) -> None:
    if not isinstance(question, dict):
        raise OpenCodeDecisionError("Decision request questions must be objects")
    name = question.get("name")
    if not isinstance(name, str) or not name:
        raise OpenCodeDecisionError("Decision request question name must be a non-empty string")
    question_type = question.get("type")
    if question_type not in ("choice", "predicate"):
        raise OpenCodeDecisionError(f"Unsupported decision question type for '{name}'")
    instructions = question.get("instructions")
    if not isinstance(instructions, str) or not instructions:
        raise OpenCodeDecisionError(f"Question '{name}' has no instructions")
    if question_type == "choice":
        _validate_choice_question(question)
    else:
        criteria = question.get("criteria")
        if criteria is not None:
            if not isinstance(criteria, dict):
                raise OpenCodeDecisionError(f"Question '{name}' has invalid criteria")
            for key, value in criteria.items():
                if key not in ("true", "false") or not isinstance(value, str):
                    raise OpenCodeDecisionError(f"Question '{name}' has invalid criteria")


def _validate_request(payload: Any) -> None:
    if not isinstance(payload, dict):
        raise OpenCodeDecisionError("Decision request must be a JSON object")

    model = payload.get("model")
    if not isinstance(model, dict):
        raise OpenCodeDecisionError("Decision request has no model object")
    provider_id = model.get("providerID")
    model_id = model.get("id")
    if not isinstance(provider_id, str) or not provider_id:
        raise OpenCodeDecisionError("Decision request model has no providerID")
    if model_id not in ALLOWED_MODELS:
        raise OpenCodeDecisionError(f"Model '{model_id}' not in allowed models: {ALLOWED_MODELS}")

    input_parts = payload.get("input")
    if not isinstance(input_parts, list) or not input_parts:
        raise OpenCodeDecisionError("Decision request input must be a non-empty array")
    for part in input_parts:
        if not isinstance(part, dict):
            raise OpenCodeDecisionError("Decision request input entries must be objects")
        part_type = part.get("type")
        if not isinstance(part_type, str) or not part_type:
            raise OpenCodeDecisionError("Decision request input entry has no type")
        if part_type == "text" and not isinstance(part.get("text"), str):
            raise OpenCodeDecisionError("Decision request text input has no text")

    questions = payload.get("questions")
    if not isinstance(questions, list) or not questions:
        raise OpenCodeDecisionError("Decision request questions must be a non-empty array")
    names = set()
    for question in questions:
        _validate_question(question)
        name = question["name"]
        if name in names:
            raise OpenCodeDecisionError(f"Decision request has duplicate question name '{name}'")
        names.add(name)


def _encode_request(payload: Dict[str, Any]) -> bytes:
    _validate_request(payload)
    try:
        body = json.dumps(
            payload,
            ensure_ascii=False,
            allow_nan=False,
            separators=(",", ":"),
        ).encode("utf-8")
    except (TypeError, ValueError):
        raise OpenCodeDecisionError("Decision request is not valid JSON") from None
    if len(body) > MAX_REQUEST_BYTES:
        raise OpenCodeDecisionError("Decision request exceeds the local transport size limit")
    return body


def _authorization_header(password: str) -> str:
    token = base64.b64encode(
        f"{BASIC_USERNAME}:{password}".encode("ascii")
    ).decode("ascii")
    return f"Basic {token}"


def _read_bounded(
    response: http.client.HTTPResponse,
    connection: http.client.HTTPConnection,
    deadline: float,
    timeout: float,
    limit: int,
) -> bytes:
    content_length = response.getheader("Content-Length")
    if content_length is not None:
        try:
            declared = int(content_length)
        except ValueError:
            declared = None
        if declared is not None and declared < 0:
            raise OpenCodeDecisionError(
                "OpenCode decision service response has an invalid size"
            )
        if declared is not None and declared > limit:
            raise OpenCodeDecisionError(
                "OpenCode decision service response exceeds the local transport size limit"
            )

    chunks: List[bytes] = []
    total = 0
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0.0:
            raise OpenCodeDecisionError(
                f"OpenCode decision request timed out after {timeout}s"
            )
        if connection.sock is not None:
            connection.sock.settimeout(remaining)
        amount = min(READ_CHUNK_BYTES, limit + 1 - total)
        chunk = response.read(amount)
        if not chunk:
            break
        chunks.append(chunk)
        total += len(chunk)
        if total > limit:
            raise OpenCodeDecisionError(
                "OpenCode decision service response exceeds the local transport size limit"
            )
    return b"".join(chunks)


def _post_decision_json(
    payload: Dict[str, Any],
    endpoint: ServiceEndpoint,
    timeout: float,
) -> Dict[str, Any]:
    """POST the request body to the validated loopback service."""
    body = _encode_request(payload)
    authorization = _authorization_header(endpoint.password)
    deadline = time.monotonic() + timeout

    connection: Optional[http.client.HTTPConnection] = None
    response: Optional[http.client.HTTPResponse] = None
    try:
        if endpoint.scheme == "https":
            connection = http.client.HTTPSConnection(
                endpoint.host,
                endpoint.port,
                timeout=timeout,
                context=ssl.create_default_context(),
            )
        else:
            connection = http.client.HTTPConnection(
                endpoint.host,
                endpoint.port,
                timeout=timeout,
            )

        # Never let a process-wide http.client debug setting print request
        # headers, which include the local service credential.
        connection.debuglevel = 0
        connection.putrequest(
            "POST",
            endpoint.path,
            skip_host=True,
            skip_accept_encoding=True,
        )
        connection.putheader("Host", endpoint.host_header)
        connection.putheader("Authorization", authorization)
        connection.putheader("Content-Type", "application/json")
        connection.putheader("Accept", "application/json")
        connection.putheader("User-Agent", "finos-opencode-decision-adapter/1")
        connection.putheader("Connection", "close")
        connection.putheader("Content-Length", str(len(body)))
        connection.endheaders(body)

        response = connection.getresponse()
        status = response.status

        if 300 <= status < 400:
            raise OpenCodeDecisionError(
                "OpenCode decision service attempted an HTTP redirect; refusing to follow"
            )
        if status in (401, 403):
            raise OpenCodeDecisionError(
                "OpenCode decision service rejected the local credential"
            )
        if status == 404:
            raise OpenCodeDecisionError(
                "OpenCode decision endpoint is not available on the local service"
            )
        if status != 200:
            raise OpenCodeDecisionError(
                f"OpenCode decision service returned HTTP {status}"
            )

        raw = _read_bounded(response, connection, deadline, timeout, MAX_RESPONSE_BYTES)
    except OpenCodeDecisionError:
        raise
    except (socket.timeout, TimeoutError):
        raise OpenCodeDecisionError(
            f"OpenCode decision request timed out after {timeout}s"
        ) from None
    except (OSError, http.client.HTTPException, ValueError):
        raise OpenCodeDecisionError(
            "Could not reach the local OpenCode decision service"
        ) from None
    finally:
        if response is not None:
            try:
                response.close()
            except Exception:
                pass
        if connection is not None:
            try:
                connection.close()
            except Exception:
                pass

    if not raw.strip():
        raise OpenCodeDecisionError("OpenCode decision service returned empty output")
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError):
        raise OpenCodeDecisionError("OpenCode decision service returned invalid JSON") from None
    if not isinstance(data, dict):
        raise OpenCodeDecisionError("OpenCode decision response is not a valid object")
    return data


def _validate_response(data: Dict[str, Any], questions: List[Dict[str, Any]]) -> None:
    if data.get("_tag") or "error" in data:
        raise OpenCodeDecisionError("OpenCode decision request rejected by server error")

    data_envelope = data.get("data")
    if not isinstance(data_envelope, dict):
        raise OpenCodeDecisionError("OpenCode decision response missing 'data' envelope")

    answers = data_envelope.get("answers")
    if not isinstance(answers, list) or not answers:
        raise OpenCodeDecisionError("OpenCode decision response contains no answers")

    requested_names: List[str] = []
    for question in questions:
        name = question.get("name")
        if not isinstance(name, str) or not name:
            raise OpenCodeDecisionError("Decision request question name must be a non-empty string")
        requested_names.append(name)

    if len(set(requested_names)) != len(requested_names):
        raise OpenCodeDecisionError("Decision request has duplicate question names")

    answer_names: List[str] = []
    for answer in answers:
        if not isinstance(answer, dict):
            raise OpenCodeDecisionError("Decision answer entry is not an object")
        name = answer.get("name")
        if not isinstance(name, str) or not name:
            raise OpenCodeDecisionError("Decision answer entry missing valid name")
        answer_names.append(name)

    if len(answer_names) != len(set(answer_names)):
        raise OpenCodeDecisionError("Decision answers contain duplicate question names")

    requested_set = set(requested_names)
    missing = [name for name in requested_names if name not in set(answer_names)]
    if missing:
        raise OpenCodeDecisionError(
            f"Missing decision answer for requested question '{missing[0]}'"
        )
    if set(answer_names) != requested_set:
        raise OpenCodeDecisionError("Decision answers contain an unrequested question")
    if answer_names != requested_names:
        raise OpenCodeDecisionError(
            "Decision answers must match requested questions exactly in order"
        )
    if len(answers) != len(questions):
        raise OpenCodeDecisionError(
            "Decision answers must match requested questions exactly in order"
        )

    for question, answer in zip(questions, answers):
        name = question["name"]
        question_type = question["type"]
        answer_type = answer.get("type")
        if answer_type == "error":
            raise OpenCodeDecisionError(
                f"OpenCode decision service returned no answer for question '{name}'"
            )
        if answer_type != question_type:
            raise OpenCodeDecisionError(
                f"Type mismatch for question '{name}': expected '{question_type}'"
            )

        if question_type == "choice":
            allowed_values = {
                choice["value"]
                for choice in question.get("choices", [])
                if isinstance(choice, dict) and isinstance(choice.get("value"), str)
            }
            choice_value = answer.get("choice")
            if not isinstance(choice_value, str) or choice_value not in allowed_values:
                raise OpenCodeDecisionError(f"Invalid or missing choice in answer for '{name}'")

            probabilities = answer.get("probabilities")
            if not isinstance(probabilities, list) or not probabilities:
                raise OpenCodeDecisionError(f"Invalid probabilities list for '{name}'")
            seen_values = set()
            for item in probabilities:
                if not isinstance(item, dict):
                    raise OpenCodeDecisionError(f"Invalid probability item for '{name}'")
                item_value = item.get("value")
                if not isinstance(item_value, str) or item_value not in allowed_values:
                    raise OpenCodeDecisionError(f"Invalid probability value for '{name}'")
                if item_value in seen_values:
                    raise OpenCodeDecisionError(f"Duplicate probability value for '{name}'")
                seen_values.add(item_value)

                probability = item.get("probability")
                if not _is_probability(probability):
                    raise OpenCodeDecisionError(
                        f"Probability out of bounds [0, 1] for '{name}'"
                    )

            confidence = answer.get("confidence")
            if not _is_probability(confidence):
                raise OpenCodeDecisionError(
                    f"Confidence out of bounds [0, 1] for '{name}'"
                )

        elif question_type == "predicate":
            probability = answer.get("probability")
            if not _is_probability(probability):
                raise OpenCodeDecisionError(
                    f"Probability out of bounds [0, 1] for '{name}'"
                )
            confidence = answer.get("confidence")
            if confidence is not None and not _is_probability(confidence):
                raise OpenCodeDecisionError(
                    f"Confidence out of bounds [0, 1] for '{name}'"
                )


def run_opencode_decision(payload: Dict[str, Any], timeout: float = 60) -> Dict[str, Any]:
    """Execute a typed decision request against the local OpenCode service.

    The request body is transported in an HTTP POST body over a validated
    loopback connection. Nothing is passed to a child process. The response is
    validated for exact question order, no extra/duplicate answers, allowed
    choice values, and finite probabilities/confidences in ``[0.0, 1.0]``.

    Args:
        payload: Full Generate.DecisionRequest dictionary.
        timeout: Connection and request timeout in seconds.

    Returns:
        The validated JSON response object from OpenCode.

    Raises:
        OpenCodeDecisionError: For missing transport, network, HTTP status,
            malformed JSON, or typed-response validation failures. Messages are
            sanitised and never contain the request/response body or credential.
    """
    if not isinstance(timeout, (int, float)) or isinstance(timeout, bool):
        raise ValueError("timeout must be a positive number of seconds")
    timeout = float(timeout)
    if not math.isfinite(timeout) or timeout <= 0.0:
        raise ValueError("timeout must be a positive number of seconds")

    if not isinstance(payload, dict):
        raise OpenCodeDecisionError("Decision request must be a JSON object")
    questions = payload.get("questions")
    if not isinstance(questions, list):
        raise OpenCodeDecisionError("Decision request questions must be an array")

    endpoint = _resolve_service_endpoint()
    data = _post_decision_json(payload, endpoint, timeout)
    _validate_response(data, questions)
    return data


def _build_input_parts(evidence: Union[str, List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    if isinstance(evidence, str):
        return [{"type": "text", "text": evidence}]
    if isinstance(evidence, list):
        return evidence
    raise ValueError("Evidence must be a string or list of input part dicts")


def ask_choice(
    name: str,
    instructions: str,
    choices: List[Dict[str, Union[str, bool]]],
    evidence: Union[str, List[Dict[str, Any]]],
    model: str = DEFAULT_MODEL,
    provider_id: str = DEFAULT_PROVIDER,
    timeout: float = 60,
) -> Dict[str, Any]:
    """Ask a typed choice question over evidence.

    Args:
        name: Unique question identifier.
        instructions: Instructions/question prompt for the decision model.
        choices: List of choice dicts, e.g. ``[{"value": "approve", "description": "..."}]``.
        evidence: Text string or list of input parts (text, json, file).
        model: Model name (``d3``, ``d3-flash``, ``Clef``).
        provider_id: Provider ID (``tokenlab``).
        timeout: Local HTTP timeout in seconds.

    Returns:
        The decision response containing answers, tokens, and metadata.
    """
    if model not in ALLOWED_MODELS:
        raise ValueError(f"Model '{model}' not in allowed models: {ALLOWED_MODELS}")

    payload = {
        "model": {
            "providerID": provider_id,
            "id": model,
        },
        "input": _build_input_parts(evidence),
        "questions": [
            {
                "type": "choice",
                "name": name,
                "instructions": instructions,
                "choices": choices,
            }
        ],
    }

    return run_opencode_decision(payload, timeout=timeout)


def ask_predicate(
    name: str,
    instructions: str,
    evidence: Union[str, List[Dict[str, Any]]],
    criteria: Optional[Dict[str, str]] = None,
    model: str = DEFAULT_MODEL,
    provider_id: str = DEFAULT_PROVIDER,
    timeout: float = 60,
) -> Dict[str, Any]:
    """Ask a typed boolean/predicate question over evidence.

    Args:
        name: Unique question identifier.
        instructions: Instructions/question prompt.
        evidence: Text string or list of input parts.
        criteria: Optional dict with ``true`` and ``false`` descriptions.
        model: Model name (``d3``, ``d3-flash``, ``Clef``).
        provider_id: Provider ID (``tokenlab``).
        timeout: Local HTTP timeout in seconds.

    Returns:
        The decision response containing probability and confidence.
    """
    if model not in ALLOWED_MODELS:
        raise ValueError(f"Model '{model}' not in allowed models: {ALLOWED_MODELS}")

    question: Dict[str, Any] = {
        "type": "predicate",
        "name": name,
        "instructions": instructions,
    }
    if criteria:
        question["criteria"] = criteria

    payload = {
        "model": {
            "providerID": provider_id,
            "id": model,
        },
        "input": _build_input_parts(evidence),
        "questions": [question],
    }

    return run_opencode_decision(payload, timeout=timeout)


def main(argv: Optional[List[str]] = None) -> int:
    """CLI: read a full request object from a file or stdin, print the response."""
    parser = argparse.ArgumentParser(
        description=(
            "OpenCode Decision Model Runner (d3/d3-flash/Clef). "
            "The request JSON is read from a file or stdin, never from arguments."
        )
    )
    parser.add_argument(
        "--input",
        "-i",
        required=True,
        help="Path to a Generate.DecisionRequest JSON file, or '-' for stdin",
    )
    parser.add_argument(
        "--output",
        "-o",
        help="Path to write the validated JSON response (default: stdout)",
    )
    args = parser.parse_args(argv)

    try:
        if args.input == "-":
            raw = sys.stdin.read()
        else:
            raw = Path(args.input).read_text(encoding="utf-8")
        payload = json.loads(raw)
    except (OSError, ValueError):
        print("Decision request failed: could not read a JSON request object", file=sys.stderr)
        return 1

    try:
        result = run_opencode_decision(payload)
    except OpenCodeDecisionError as exc:
        print(f"Decision request failed: {exc}", file=sys.stderr)
        return 1

    out_json = json.dumps(result, indent=2)
    if args.output:
        try:
            Path(args.output).write_text(out_json, encoding="utf-8")
        except OSError:
            print("Decision request failed: could not write the output file", file=sys.stderr)
            return 1
        print(f"Decision saved to {args.output}")
    else:
        print(out_json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
