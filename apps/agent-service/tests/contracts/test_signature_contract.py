"""Contract tests for HMAC request signing parity and replay protection."""

from __future__ import annotations

import hashlib
import importlib.util
import sys
from pathlib import Path

import pytest

AGENT_SERVICE_DIR = Path(__file__).resolve().parents[2]
API_DIR = AGENT_SERVICE_DIR.parent / "api"

if str(AGENT_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(AGENT_SERVICE_DIR))

from security.signature import (
    CONTEXT_HEADER_NAMES as VERIFIER_HEADERS,
)
from security.signature import (
    SignatureVerificationError,
    verify_signed_request,
)
from security.signature import (
    canonical_request_string as verifier_canonical,
)

_API_SIG_PATH = (
    API_DIR
    / "app"
    / "modules"
    / "agentscope"
    / "infrastructure"
    / "runtime"
    / "signature.py"
)
_SPEC = importlib.util.spec_from_file_location("synapse_api_signature", _API_SIG_PATH)
assert _SPEC is not None and _SPEC.loader is not None
_API_SIG = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_API_SIG)

SECRET = "s" * 40
OWNER_HEX = hashlib.sha256(b"actor-1").hexdigest()
WS_OWNER_HEX = hashlib.sha256(b"workspace-1").hexdigest()


def _sample_headers(
    *,
    method: str = "POST",
    path: str = "/sessions/",
    query: list[tuple[str, str]] | None = None,
    body_bytes: bytes = b'{"name":"demo"}',
    timestamp: int = 1_700_000_000,
    tool_policy_json: str = "",
    bot_id: str = "",
    bot_memory_enabled: bool = True,
) -> dict[str, str]:
    return _API_SIG.build_signed_headers(
        secret=SECRET,
        method=method,
        path=path,
        query=query,
        body_bytes=body_bytes,
        runtime_owner_id=OWNER_HEX,
        workspace_owner_id=WS_OWNER_HEX,
        tenant_id="11111111-1111-1111-1111-111111111111",
        workspace_id="22222222-2222-2222-2222-222222222222",
        actor_user_id="33333333-3333-3333-3333-333333333333",
        request_id="req-contract-1",
        timestamp=timestamp,
        tool_policy_json=tool_policy_json,
        bot_id=bot_id,
        bot_memory_enabled=bot_memory_enabled,
    )


def test_signature_parity_accepts_valid_request() -> None:
    body = b'{"agent_id":"a1","name":"demo"}'
    query = [("b", "2"), ("a", "1")]
    headers = _sample_headers(
        method="POST",
        path="/sessions/",
        query=query,
        body_bytes=body,
        timestamp=1_700_000_010,
    )
    ctx = verify_signed_request(
        secret=SECRET,
        method="POST",
        path="/sessions/",
        query=[("a", "1"), ("b", "2")],
        body_bytes=body,
        headers=headers,
        now=1_700_000_020,
    )
    assert ctx.runtime_owner_id == OWNER_HEX
    assert ctx.workspace_owner_id == WS_OWNER_HEX
    assert ctx.request_id == "req-contract-1"
    assert ctx.bot_id == ""
    assert ctx.bot_memory_enabled is True
    assert verifier_canonical("POST", "/sessions/", "a=1&b=2", "abcd", headers) == (
        _API_SIG.canonical_request_string(
            "POST", "/sessions/", "a=1&b=2", "abcd", headers
        )
    )


def test_signature_binds_bot_memory_scope() -> None:
    bot_id = "44444444-4444-4444-4444-444444444444"
    headers = _sample_headers(
        bot_id=bot_id,
        bot_memory_enabled=False,
    )
    ctx = verify_signed_request(
        secret=SECRET,
        method="POST",
        path="/sessions/",
        query=None,
        body_bytes=b'{"name":"demo"}',
        headers=headers,
        now=1_700_000_000,
    )
    assert ctx.bot_id == bot_id
    assert ctx.bot_memory_enabled is False
    tampered = {**headers, "X-Synapse-Bot-Id": "55555555-5555-5555-5555-555555555555"}
    with pytest.raises(SignatureVerificationError):
        verify_signed_request(
            secret=SECRET,
            method="POST",
            path="/sessions/",
            query=None,
            body_bytes=b'{"name":"demo"}',
            headers=tampered,
            now=1_700_000_000,
        )


def test_signature_rejects_tampered_fields() -> None:
    body = b'{"name":"demo"}'
    headers = _sample_headers(method="POST", path="/agent/", body_bytes=body)

    with pytest.raises(SignatureVerificationError) as exc_method:
        verify_signed_request(
            secret=SECRET,
            method="DELETE",
            path="/agent/",
            query=None,
            body_bytes=body,
            headers=headers,
            now=1_700_000_000,
        )
    assert exc_method.value.status_code == 401

    with pytest.raises(SignatureVerificationError):
        verify_signed_request(
            secret=SECRET,
            method="POST",
            path="/credential/",
            query=None,
            body_bytes=body,
            headers=headers,
            now=1_700_000_000,
        )

    with pytest.raises(SignatureVerificationError):
        verify_signed_request(
            secret=SECRET,
            method="POST",
            path="/agent/",
            query=[("inject", "1")],
            body_bytes=body,
            headers=headers,
            now=1_700_000_000,
        )

    with pytest.raises(SignatureVerificationError):
        verify_signed_request(
            secret=SECRET,
            method="POST",
            path="/agent/",
            query=None,
            body_bytes=b'{"name":"tampered"}',
            headers=headers,
            now=1_700_000_000,
        )

    tampered_headers = {**headers, "X-User-ID": WS_OWNER_HEX}
    with pytest.raises(SignatureVerificationError):
        verify_signed_request(
            secret=SECRET,
            method="POST",
            path="/agent/",
            query=None,
            body_bytes=body,
            headers=tampered_headers,
            now=1_700_000_000,
        )


@pytest.mark.parametrize("now_offset", [-61, 61])
def test_signature_rejects_replay_outside_skew_window(now_offset: int) -> None:
    headers = _sample_headers(timestamp=1_700_000_000)
    with pytest.raises(SignatureVerificationError) as exc:
        verify_signed_request(
            secret=SECRET,
            method="POST",
            path="/sessions/",
            query=None,
            body_bytes=b'{"name":"demo"}',
            headers=headers,
            now=1_700_000_000 + now_offset,
            max_skew_seconds=60,
        )
    assert exc.value.status_code == 401


def test_signature_rejects_non_hex_identities() -> None:
    headers = _sample_headers()
    headers["X-User-ID"] = "not-a-hex-id"
    with pytest.raises(SignatureVerificationError) as exc:
        verify_signed_request(
            secret=SECRET,
            method="POST",
            path="/sessions/",
            query=None,
            body_bytes=b'{"name":"demo"}',
            headers=headers,
            now=1_700_000_000,
        )
    assert exc.value.status_code == 403


def test_context_header_tuple_parity_and_tool_policy_signing() -> None:
    assert VERIFIER_HEADERS == _API_SIG.CONTEXT_HEADER_NAMES
    assert len(VERIFIER_HEADERS) == 10
    assert "x-synapse-tool-policy" in VERIFIER_HEADERS

    policy_json = '{"v":1,"rules":{"bash":"deny","mcp:docs":"allow"}}'
    headers = _sample_headers(tool_policy_json=policy_json)
    ctx = verify_signed_request(
        secret=SECRET,
        method="POST",
        path="/sessions/",
        query=None,
        body_bytes=b'{"name":"demo"}',
        headers=headers,
        now=1_700_000_000,
    )
    assert ctx.tool_policy == {"bash": "deny", "mcp:docs": "allow"}

    # Tampering signed X-Synapse-Tool-Policy must fail with 401
    tampered = {**headers, "X-Synapse-Tool-Policy": '{"v":1,"rules":{"bash":"allow"}}'}
    with pytest.raises(SignatureVerificationError) as exc_tamper:
        verify_signed_request(
            secret=SECRET,
            method="POST",
            path="/sessions/",
            query=None,
            body_bytes=b'{"name":"demo"}',
            headers=tampered,
            now=1_700_000_000,
        )
    assert exc_tamper.value.status_code == 401

    # Malformed signed policy header must fail closed with 403
    bad_headers = _sample_headers(tool_policy_json='{"v":999}')
    with pytest.raises(SignatureVerificationError) as exc_bad:
        verify_signed_request(
            secret=SECRET,
            method="POST",
            path="/sessions/",
            query=None,
            body_bytes=b'{"name":"demo"}',
            headers=bad_headers,
            now=1_700_000_000,
        )
    assert exc_bad.value.status_code == 403
