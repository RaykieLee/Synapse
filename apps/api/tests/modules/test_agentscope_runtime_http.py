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
    RuntimeConfirmResult,
    RuntimeRequestContext,
    RuntimeSessionPayload,
    RuntimeToolCallPayload,
    RuntimeToolExecutionResult,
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


def test_2_0_13_signed_native_chat_queue_and_background_contract(monkeypatch) -> None:
    secret = "s" * 40
    monkeypatch.setenv("AGENTSCOPE_SERVICE_URL", "http://agentscope.test")
    monkeypatch.setenv("AGENTSCOPE_INTERNAL_TOKEN", secret)
    ctx = _runtime_ctx()
    requests = []

    def handle(request: httpx.Request) -> httpx.Response:
        query = canonical_query_string(list(request.url.params.multi_items()))
        assert request.headers["x-synapse-signature"] == _expected_signature(request, secret, query=query)
        assert request.headers["x-tenant-id"] == str(ctx.tenant_id)
        assert request.headers["x-user-id"] == ctx.runtime_owner_id
        requests.append(request)
        return httpx.Response(200, json={"items": [], "tasks": [], "task_id": "task-1"})

    class RecordingClient(httpx.AsyncClient):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, transport=httpx.MockTransport(handle), **kwargs)

    monkeypatch.setattr(http_client_module.httpx, "AsyncClient", RecordingClient)

    async def run() -> None:
        client = HttpAgentScopeRuntimeClient()
        binding = {"runtime_session_id": "sess-1", "runtime_agent_id": "agent-1"}
        await client.send_message(ctx, **binding, content="hello")
        rule = {"tool_name": "Echo", "rule_content": "hello", "behavior": "allow", "source": "userSettings"}
        call = RuntimeToolCallPayload("call-1", "Echo", '{"text":"hello"}', "asking", [rule])
        for approved, rules in [(True, None), (False, None), (True, [rule])]:
            await client.submit_user_confirm_result(ctx, **binding, reply_id="reply-1", confirm_results=[RuntimeConfirmResult(approved, call, rules)])
        await client.submit_external_execution_result(
            ctx, **binding, reply_id="reply-2", execution_results=[RuntimeToolExecutionResult(
                id="call-2", name="AskUser", output="Which color? -> blue", state="success",
                metadata={"answers": [{"question": "Which color?", "selected": ["blue"], "other": None}]},
            )],
        )
        await client.get_chat_queue(ctx, **binding)
        await client.reorder_chat_queue(ctx, **binding, item_ids=["q1", "q2"])
        await client.update_chat_queue_item(ctx, **binding, item_id="q1", input_payload={"role": "user", "content": []})
        await client.steer_chat_queue_item(ctx, **binding, item_id="q1", reply_id="reply-1")
        await client.delete_chat_queue_item(ctx, **binding, item_id="q2")
        await client.list_background_tasks(ctx, session_id="sess-1")
        await client.get_background_task(ctx, task_id="task-1")
        await client.get_background_task(ctx, task_id="task-1", cancel=True)

    asyncio.run(run())
    assert [(r.method, r.url.path) for r in requests] == [
        ("POST", "/chat/"), ("POST", "/chat/"), ("POST", "/chat/"), ("POST", "/chat/"), ("POST", "/chat/"),
        ("GET", "/chat/queue"), ("PATCH", "/chat/queue/order"), ("PATCH", "/chat/queue/q1"),
        ("POST", "/chat/queue/q1/steer"), ("DELETE", "/chat/queue/q2"),
        ("GET", "/background-tasks"), ("GET", "/background-tasks/task-1/detail"), ("POST", "/background-tasks/task-1/cancel"),
    ]
    assert json.loads(requests[0].content)["client_builtin_tools"] == ["AskUser"]
    for request in requests[1:4]:
        body = json.loads(request.content)
        assert body["input"]["type"] == "USER_CONFIRM_RESULT"
        assert body["input"]["reply_id"] == "reply-1"
        tool_call = body["input"]["confirm_results"][0]["tool_call"]
        assert tool_call["input"] == '{"text":"hello"}' and tool_call["suggested_rules"][0]["behavior"] == "allow"
    assert json.loads(requests[2].content)["input"]["confirm_results"][0]["confirmed"] is False
    assert json.loads(requests[3].content)["input"]["confirm_results"][0]["rules"][0]["rule_content"] == "hello"
    external = json.loads(requests[4].content)["input"]
    assert external["type"] == "EXTERNAL_EXECUTION_RESULT"
    assert external["execution_results"][0]["metadata"]["answers"][0]["selected"] == ["blue"]
    assert dict(requests[5].url.params) == {"agent_id": "agent-1", "session_id": "sess-1"}
    assert json.loads(requests[8].content)["reply_id"] == "reply-1"
    assert dict(requests[10].url.params) == {"session_id": "sess-1"}
