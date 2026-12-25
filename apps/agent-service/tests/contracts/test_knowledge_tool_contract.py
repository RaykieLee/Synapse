"""Contract tests for SynapseKnowledgeSearchTool fail-closed context propagation."""

from __future__ import annotations

import asyncio
import hashlib
import json
import sys
from pathlib import Path

import httpx

AGENT_SERVICE_DIR = Path(__file__).resolve().parents[2]
if str(AGENT_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(AGENT_SERVICE_DIR))

from extensions.knowledge_tool import (
    SynapseKnowledgeSearchTool,
    ToolBase,
)
from security.signature import SYNAPSE_CONTEXT, SynapseRequestContext

OWNER_HEX = hashlib.sha256(b"actor-kb").hexdigest()
WS_HEX = hashlib.sha256(b"ws-kb").hexdigest()


def test_knowledge_tool_fail_closed_without_context() -> None:
    tool = SynapseKnowledgeSearchTool(
        synapse_api_url="http://api:8000", internal_token="s" * 36
    )
    result = asyncio.run(tool.search("postgres rls policy"))
    assert result["error"] == "PERMISSION_DENIED"
    assert result["hits"] == []


def test_knowledge_tool_forwards_scoped_headers_and_returns_hits() -> None:
    captured: list[tuple[str, dict[str, str], dict[str, object]]] = []

    def _handler(request: httpx.Request) -> httpx.Response:
        captured.append(
            (
                str(request.url),
                {k.lower(): v for k, v in request.headers.items()},
                json.loads(request.content.decode("utf-8")),
            )
        )
        return httpx.Response(
            200,
            json={
                "query": "rls",
                "total": 1,
                "hits": [
                    {"document_id": "doc-1", "title": "RLS Guide", "snippet": "..."}
                ],
            },
        )

    tool = SynapseKnowledgeSearchTool(
        synapse_api_url="http://api:8000",
        internal_token="t" * 36,
        transport=httpx.MockTransport(_handler),
    )
    ctx = SynapseRequestContext(
        runtime_owner_id=OWNER_HEX,
        tenant_id="11111111-1111-1111-1111-111111111111",
        workspace_id="22222222-2222-2222-2222-222222222222",
        workspace_owner_id=WS_HEX,
        actor_user_id="33333333-3333-3333-3333-333333333333",
        request_id="req-kb-tool-1",
        timestamp=1_700_000_000,
    )
    token = SYNAPSE_CONTEXT.set(ctx)
    try:
        res = asyncio.run(tool.search("rls", knowledge_base_id="kb-1", top_k=3))
    finally:
        SYNAPSE_CONTEXT.reset(token)

    assert res["total"] == 1
    assert len(captured) == 1
    url, headers, body = captured[0]
    assert url == "http://api:8000/api/v1/ai/knowledge/search"
    assert headers["x-workspace-id"] == "22222222-2222-2222-2222-222222222222"
    assert headers["x-synapse-actor-id"] == "33333333-3333-3333-3333-333333333333"
    assert headers["x-request-id"] == "req-kb-tool-1"
    assert body == {"query": "rls", "knowledge_base_id": "kb-1", "top_k": 3}


def test_knowledge_tool_is_agentscope_toolbase_compatible() -> None:
    def _handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"query": "rls", "total": 1, "hits": [{"document_id": "d1"}]},
        )

    tool = SynapseKnowledgeSearchTool(
        synapse_api_url="http://api:8000",
        internal_token="t" * 36,
        transport=httpx.MockTransport(_handler),
    )
    assert isinstance(tool, ToolBase)
    assert tool.name == "synapse_knowledge_search"
    assert tool.is_read_only is True
    assert tool.input_schema["required"] == ["query"]

    ctx = SynapseRequestContext(
        runtime_owner_id=OWNER_HEX,
        tenant_id="11111111-1111-1111-1111-111111111111",
        workspace_id="22222222-2222-2222-2222-222222222222",
        workspace_owner_id=WS_HEX,
        actor_user_id="33333333-3333-3333-3333-333333333333",
        request_id="req-kb-tool-2",
        timestamp=1_700_000_000,
    )
    token = SYNAPSE_CONTEXT.set(ctx)
    try:
        chunk = asyncio.run(tool(query="rls", top_k=2))
    finally:
        SYNAPSE_CONTEXT.reset(token)

    assert chunk.is_last is True
    payload = json.loads(chunk.content[0].text)
    assert payload["total"] == 1
    assert payload["hits"][0]["document_id"] == "d1"
