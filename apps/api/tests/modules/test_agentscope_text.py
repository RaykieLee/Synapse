from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest

from app.modules.agentscope.routes import llm_text
from app.modules.agentscope.routes.dependencies import get_gateway_model_client
from tests.modules.test_agentscope_decisions import setup_workspace


@pytest.mark.parametrize("stream", [False, True])
def test_text(client, monkeypatch, stream):
    ws, _, h, aid, _ = setup_workspace(client)
    gateway = AsyncMock()
    gateway.list_route_groups.return_value = [
        SimpleNamespace(slug="default", member_count=1)
    ]
    gateway.issue_workspace_route_execution_token.return_value = SimpleNamespace(
        execution_token="fixture"
    )
    monkeypatch.setitem(
        client.app.dependency_overrides, get_gateway_model_client, lambda: gateway
    )

    def remote(request):
        assert request.headers["x-synapse-key-workspace"] == str(ws.workspace_id)
        assert request.headers["authorization"] == "Bearer fixture"
        if stream:
            return httpx.Response(
                200,
                headers={"content-type": "text/event-stream"},
                content=b'data: {"choices":[{"delta":{"content":"partial"}}]}\n\ndata: {"is_last":true,"choices":[{"delta":{"content":"answer"}}],"usage":{"total_tokens":10}}\n\n',
            )
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": "answer"}}],
                "usage": {"total_tokens": 10},
            },
        )

    monkeypatch.setattr(
        llm_text,
        "transport",
        lambda: httpx.AsyncClient(transport=httpx.MockTransport(remote)),
    )
    path = "/api/v1/ai/llm/text"
    body = {"instruction": "summarize", "input": "source", "agent_id": str(aid)}
    for change in [
        {"max_source_chars": 1},
        {"model_group": "blocked"},
        {"input": "x" * 32001},
    ]:
        assert client.post(path, headers=h, json={**body, **change}).status_code == 422
    assert not gateway.issue_workspace_route_execution_token.called
    r = client.post(path, headers=h, json=body)
    assert r.status_code == 200, r.text
    assert r.json()["text"] == "answer" and r.json()["usage"]["total_tokens"] == 10
    assert (
        gateway.issue_workspace_route_execution_token.await_args.kwargs["actor_user_id"]
        == ws.user_id
    )
