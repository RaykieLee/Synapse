from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.modules.agentscope.proxy import normalize_payload, required_permission, scoped_identity


def test_scope_includes_all_three_dimensions():
    ctx = SimpleNamespace(tenant_id=uuid4(), workspace_id=uuid4(), user_id=uuid4())
    first = scoped_identity(ctx)
    assert len(first) == 64
    assert first == scoped_identity(ctx)
    for key in ("tenant_id", "workspace_id", "user_id"):
        assert scoped_identity(SimpleNamespace(**{**vars(ctx), key: uuid4()})) != first


@pytest.mark.parametrize("path", ["workspace/", "agent/../health", "//agent/", "agent/%2e%2e", "schedule/", "docs", "openapi.json"])
def test_default_deny(path):
    with pytest.raises(HTTPException) as exc:
        required_permission(path, "GET")
    assert exc.value.status_code == 404


def test_permissions():
    assert required_permission("agent/", "POST") == "configure"
    assert required_permission("chat/", "POST") == "execute"
    assert required_permission("sessions/s1/stream", "GET") == "read"


def test_explicit_workspace_forbidden():
    with pytest.raises(HTTPException):
        normalize_payload("sessions/", {"agent_id": "a", "workspace_id": "foreign"})


def test_credentials_are_gateway_only(monkeypatch):
    monkeypatch.setenv("AGENTSCOPE_MODEL_BASE_URL", "http://model-gateway:8000/v1")
    data = normalize_payload("credential/", {"data": {"type": "openai_credential", "api_key": "test"}})
    assert data["data"]["base_url"] == "http://model-gateway:8000/v1"
    with pytest.raises(HTTPException):
        normalize_payload("credential/", {"data": {"type": "openai_credential", "api_key": "test", "base_url": "http://foreign"}})


def test_arbitrary_model_options_rejected():
    with pytest.raises(HTTPException):
        normalize_payload("sessions/", {"chat_model_config": {
            "type": "openai_credential", "credential_id": "c", "model": "m",
            "parameters": {"client_kwargs": {"base_url": "http://foreign"}},
        }})


def test_rejects_forged_messages():
    for message in ({"role": "system", "content": []}, {"role": "user", "content": [{"type": "tool_result"}]}, None):
        with pytest.raises(HTTPException):
            normalize_payload("chat/", {"agent_id": "a", "session_id": "s", "input": message})
