"""Offline contract tests for AgentScope session query parameters and HMAC signing."""

from __future__ import annotations

import asyncio
import json
import uuid
from types import SimpleNamespace
from typing import Any

import httpx

import app.modules.agentscope.infrastructure.runtime.http_client as http_client_module
from app.modules.agentscope.application.runtime_port import (
    RuntimeRequestContext,
    RuntimeSessionPayload,
)
from app.modules.agentscope.infrastructure.runtime.http_client import (
    HttpAgentScopeRuntimeClient,
)
from app.modules.agentscope.infrastructure.runtime.signature import (
    body_sha256_hex,
    canonical_query_string,
    canonical_request_string,
    compute_signature,
)


def _runtime_ctx() -> RuntimeRequestContext:
    return RuntimeRequestContext(
        tenant_id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        actor_user_id=uuid.uuid4(),
        runtime_owner_id="a" * 64,
        workspace_owner_id="b" * 64,
        request_id="req-agentscope-contract",
        tool_policy_json='{"v":1,"rules":{}}',
    )


def _expected_signature(request: httpx.Request, secret: str, *, query: str) -> str:
    headers_lower = {key.lower(): value for key, value in request.headers.items()}
    canonical = canonical_request_string(
        method=request.method,
        path=request.url.path,
        query=query,
        body_sha256=body_sha256_hex(request.content),
        headers=headers_lower,
    )
    return compute_signature(secret, canonical)


def test_http_runtime_sessions_pass_agent_id_query_and_sign_it(monkeypatch) -> None:
    async def _run() -> None:
        secret = "s" * 40
        monkeypatch.setenv("AGENTSCOPE_SERVICE_URL", "http://agentscope.test")
        monkeypatch.setenv("AGENTSCOPE_INTERNAL_TOKEN", secret)

        seen: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            query = canonical_query_string(
                list(request.url.params.multi_items())
            )
            expected = _expected_signature(request, secret, query=query)
            assert request.headers["x-synapse-signature"] == expected
            if query:
                unsigned_query = _expected_signature(request, secret, query="")
                assert request.headers["x-synapse-signature"] != unsigned_query

            if request.method == "PATCH":
                return httpx.Response(
                    200,
                    json={"id": "sess-1", "status": "idle"},
                )
            if request.method == "DELETE":
                return httpx.Response(204)
            if request.url.path.endswith("/messages"):
                return httpx.Response(
                    200,
                    json={
                        "messages": [
                            {
                                "id": "m-1",
                                "role": "assistant",
                                "content": [{"type": "text", "text": "hello"}],
                            }
                        ],
                        "event_cursor": "cursor-1",
                        "is_running": False,
                        "has_more": False,
                    },
                )
            if request.url.path.endswith("/status"):
                return httpx.Response(
                    200,
                    json={"session_id": "sess-1", "status": "idle"},
                )
            if request.url.path.endswith("/interrupt"):
                return httpx.Response(202, json={"session_id": "sess-1"})
            if request.url.path.endswith("/stream"):
                return httpx.Response(
                    200,
                    headers={
                        "content-type": "text/event-stream",
                        "x-request-id": "req-agentscope-contract",
                    },
                    content=b'data: {"type":"REPLY_END"}\n\n',
                )
            return httpx.Response(200, json={})

        transport = httpx.MockTransport(handler)
        original_client = httpx.AsyncClient

        class _RecordingAsyncClient(original_client):
            def __init__(self, *args: Any, **kwargs: Any) -> None:
                kwargs["transport"] = transport
                super().__init__(*args, **kwargs)

        monkeypatch.setattr(
            http_client_module,
            "httpx",
            SimpleNamespace(
                AsyncClient=_RecordingAsyncClient,
                Timeout=httpx.Timeout,
                HTTPError=httpx.HTTPError,
            ),
        )

        client = HttpAgentScopeRuntimeClient()
        ctx = _runtime_ctx()

        update_result = await client.update_session(
            ctx,
            "sess-1",
            RuntimeSessionPayload(
                runtime_agent_id="agent-1",
                name="Renamed",
                runtime_credential_id="cred-1",
                model="gpt-4o-mini",
            ),
            runtime_agent_id="agent-1",
        )
        assert update_result.runtime_session_id == "sess-1"
        update_request = seen[-1]
        assert update_request.method == "PATCH"
        assert update_request.url.path == "/sessions/sess-1"
        assert update_request.url.params.multi_items() == [
            ("agent_id", "agent-1")
        ]
        update_body = json.loads(update_request.content)
        assert "agent_id" not in update_body
        assert update_body["name"] == "Renamed"
        assert update_body["chat_model_config"]["credential_id"] == "cred-1"

        messages = await client.list_session_messages(
            ctx,
            "sess-1",
            runtime_agent_id="agent-1",
        )
        assert [message.id for message in messages] == ["m-1"]
        assert seen[-1].url.path == "/sessions/sess-1/messages"
        assert seen[-1].url.params.multi_items() == [("agent_id", "agent-1")]

        status = await client.get_session_status(
            ctx,
            "sess-1",
            runtime_agent_id="agent-1",
        )
        assert status == "idle"
        assert seen[-1].url.path == "/sessions/sess-1/status"
        assert seen[-1].url.params.multi_items() == [("agent_id", "agent-1")]

        assert await client.interrupt_session(
            ctx,
            "sess-1",
            runtime_agent_id="agent-1",
        )
        assert seen[-1].method == "POST"
        assert seen[-1].url.path == "/sessions/sess-1/interrupt"
        assert seen[-1].url.params.multi_items() == [("agent_id", "agent-1")]

        await client.delete_session(
            ctx,
            "sess-1",
            runtime_agent_id="agent-1",
        )
        assert seen[-1].method == "DELETE"
        assert seen[-1].url.params.multi_items() == [("agent_id", "agent-1")]

        stream_handle = await client.open_session_stream(
            ctx,
            "sess-1",
            runtime_agent_id="agent-1",
            last_event_id="evt-9",
        )
        stream_bytes = b"".join([chunk async for chunk in stream_handle.chunks])
        assert b"REPLY_END" in stream_bytes
        stream_request = seen[-1]
        assert stream_request.method == "GET"
        assert stream_request.url.path == "/sessions/sess-1/stream"
        assert dict(stream_request.url.params.multi_items()) == {
            "agent_id": "agent-1",
            "after": "evt-9",
        }
        assert stream_request.headers.get("accept") == "text/event-stream"
        assert "last-event-id" not in stream_request.headers

    asyncio.run(_run())
