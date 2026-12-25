"""Permissioned Knowledge Base retrieval tool for AgentScope runtime."""

from __future__ import annotations

import inspect
import json
import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, ClassVar

import httpx
from security.signature import get_current_synapse_context

from extensions.tool_guard import PermissionBehavior, PermissionDecision

try:  # pragma: no cover - verified when agentscope is installed
    from agentscope.tool import FunctionTool, ToolBase, ToolChunk

    HAS_AGENTSCOPE_TOOL = True
except ImportError:  # pragma: no cover - offline contract testing fallback
    HAS_AGENTSCOPE_TOOL = False

    @dataclass(frozen=True, slots=True)
    class TextBlock:  # type: ignore[no-redef]
        text: str
        type: str = "text"

    @dataclass
    class ToolChunk:  # type: ignore[no-redef]
        content: list[Any]
        is_last: bool = True
        state: str = "running"
        metadata: dict[str, Any] = field(default_factory=dict)

    class ToolBase:  # type: ignore[no-redef]
        """Minimal offline compatible base class matching AgentScope ToolBase."""

        name: str = ""
        description: str = ""
        input_schema: ClassVar[dict[str, Any]] = {}
        is_concurrency_safe: bool = True
        is_read_only: bool = False
        is_external_tool: bool = False
        is_state_injected: bool = False

        async def call(self, **kwargs: Any) -> ToolChunk:
            _ = kwargs
            raise NotImplementedError

        async def __call__(self, **kwargs: Any) -> ToolChunk:
            return await self.call(**kwargs)

        async def check_permissions(
            self,
            tool_input: dict[str, Any],
            context: Any,
        ) -> PermissionDecision:
            _ = (tool_input, context)
            return PermissionDecision(
                behavior=PermissionBehavior.ASK,
                message="Custom function tools must be explicitly allowed by the user.",
            )

    class FunctionTool(ToolBase):  # type: ignore[no-redef]
        """Minimal offline compatible FunctionTool adapter."""

        def __init__(
            self,
            func: Callable[..., Any],
            *,
            name: str | None = None,
            description: str | None = None,
            input_schema: dict[str, Any] | None = None,
            is_concurrency_safe: bool = True,
            is_read_only: bool = False,
            is_state_injected: bool = False,
            **kwargs: Any,
        ) -> None:
            _ = kwargs
            self._func = func
            self.name = name or getattr(func, "__name__", "tool")
            self.description = description or ""
            self.input_schema = input_schema or {"type": "object", "properties": {}}
            self.is_concurrency_safe = is_concurrency_safe
            self.is_read_only = is_read_only
            self.is_state_injected = is_state_injected
            self.is_external_tool = False

        async def call(self, **kwargs: Any) -> ToolChunk:
            result = self._func(**kwargs)
            if inspect.isawaitable(result):
                result = await result
            return self._convert_func_result_to_chunk(result)

        @staticmethod
        def _convert_func_result_to_chunk(result: Any) -> ToolChunk:
            if isinstance(result, ToolChunk):
                return result
            text = (
                result
                if isinstance(result, str)
                else json.dumps(result, ensure_ascii=False)
            )
            return ToolChunk(content=[TextBlock(text=text)])


logger = logging.getLogger(__name__)

_DESCRIPTION = (
    "Search authorized workspace and personal knowledge base documents in Synapse."
)
_INPUT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "query": {
            "type": "string",
            "description": "Natural-language search query.",
        },
        "knowledge_base_id": {
            "type": "string",
            "description": "Optional knowledge base UUID to restrict the search.",
        },
        "top_k": {
            "type": "integer",
            "minimum": 1,
            "maximum": 20,
            "default": 5,
            "description": "Maximum number of matching chunks to return.",
        },
    },
    "required": ["query"],
    "additionalProperties": False,
}


class SynapseKnowledgeSearchTool(FunctionTool):
    """Queries Synapse knowledge search with verified tenant/workspace/actor identity."""

    def __init__(
        self,
        *,
        synapse_api_url: str = "",
        internal_token: str = "",
        transport: httpx.AsyncBaseTransport | None = None,
        http_client_factory: Callable[..., httpx.AsyncClient] | None = None,
    ) -> None:
        self._base_url = synapse_api_url.strip().rstrip("/")
        self._internal_token = internal_token
        self._transport = transport
        self._http_client_factory = http_client_factory
        super().__init__(
            func=self._search_from_tool_call,
            name="synapse_knowledge_search",
            description=_DESCRIPTION,
            input_schema=_INPUT_SCHEMA,
            is_concurrency_safe=True,
            is_read_only=True,
        )

    async def _search_from_tool_call(
        self,
        query: str,
        knowledge_base_id: str | None = None,
        top_k: int = 5,
    ) -> dict[str, Any]:
        return await self.search(
            query,
            knowledge_base_id=knowledge_base_id,
            top_k=top_k,
        )

    async def search(
        self,
        query: str,
        *,
        knowledge_base_id: str | None = None,
        top_k: int = 5,
    ) -> dict[str, Any]:
        ctx = get_current_synapse_context()
        if ctx is None:
            logger.warning("agentscope.knowledge_tool.denied reason=missing_context")
            return {
                "error": "PERMISSION_DENIED",
                "message": "Missing verified Synapse execution context",
                "hits": [],
            }
        cleaned = query.strip()
        if not cleaned:
            return {"hits": [], "total": 0}
        if not self._base_url:
            return {
                "error": "KNOWLEDGE_API_NOT_CONFIGURED",
                "message": "Synapse internal API URL is not configured",
                "hits": [],
            }

        headers = {
            "X-Synapse-Tenant-ID": ctx.tenant_id,
            "X-Workspace-ID": ctx.workspace_id,
            "X-Synapse-Workspace-ID": ctx.workspace_id,
            "X-Synapse-Actor-ID": ctx.actor_user_id,
            "X-Request-ID": ctx.request_id,
        }
        if self._internal_token:
            headers["Authorization"] = f"Bearer {self._internal_token}"

        payload: dict[str, Any] = {
            "query": cleaned,
            "top_k": max(1, min(top_k, 20)),
        }
        if knowledge_base_id:
            payload["knowledge_base_id"] = knowledge_base_id

        url = f"{self._base_url}/api/v1/ai/knowledge/search"
        client_kwargs: dict[str, Any] = {"timeout": 15.0}
        if self._transport is not None:
            client_kwargs["transport"] = self._transport

        async with (
            self._http_client_factory(**client_kwargs)
            if self._http_client_factory is not None
            else httpx.AsyncClient(**client_kwargs)
        ) as client:
            resp = await client.post(url, json=payload, headers=headers)
            resp.raise_for_status()
            data = resp.json()
            return data if isinstance(data, dict) else {"hits": [], "raw": data}
