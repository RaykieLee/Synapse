"""MCP v2 HTTP adapter. Cached discovery never contains auth headers or sessions."""

import json
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from urllib.parse import urlsplit, urlunsplit
from uuid import uuid4

import httpx
from fastapi import HTTPException

from app.modules.agentscope.domain.ssrf_guard import validate_remote_mcp_url

_CACHE = OrderedDict()
MAX_BYTES = 1024 * 1024


def endpoint(url):
    parsed = urlsplit(url)
    path = parsed.path.rstrip("/")
    if not path.endswith("/mcp"):
        path += "/mcp"
    return urlunsplit((parsed.scheme, parsed.netloc, path, "", ""))


@dataclass
class McpService:
    tenant: str
    workspace: str
    user: str
    conversation: str
    resource: str
    revision: int
    url: str
    auth: str = field(repr=False)
    transport: object = field(default=None, repr=False)

    @property
    def key(self):
        return (
            self.tenant,
            self.workspace,
            self.user,
            self.conversation,
            self.resource,
            self.revision,
            self.url,
        )

    async def request(self, method, params=None):
        validate_remote_mcp_url(self.url)
        trace = uuid4().hex
        headers = {
            "Authorization": self.auth,
            "x-tenant-id": self.tenant,
            "x-workspace-id": self.workspace,
            "x-user-id": self.user,
            "x-conversation-id": self.conversation,
            "x-track-id": trace,
            "Accept": "application/json, text/event-stream",
        }
        metadata = method == "model-tools"
        url = endpoint(self.url) + ("/model-tools" if metadata else "")
        payload = (
            None
            if metadata
            else {
                "jsonrpc": "2.0",
                "id": trace,
                "method": method,
                "params": params or {},
            }
        )
        async with httpx.AsyncClient(
            transport=self.transport,
            timeout=20,
            trust_env=False,
            follow_redirects=False,
        ) as client:
            async with client.stream(
                "GET" if metadata else "POST", url, headers=headers, json=payload
            ) as response:
                response.raise_for_status()
                buf = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(buf) + len(chunk) > MAX_BYTES:
                        raise ValueError("MCP response too large")
                    buf.extend(chunk)
                if "text/event-stream" in response.headers.get("content-type", ""):
                    events = [
                        json.loads(line[5:])
                        for line in buf.splitlines()
                        if line.startswith(b"data:")
                        and line[5:].strip().startswith(b"{")
                    ]
                    data = next(
                        (item for item in events if item.get("id") == trace), {}
                    )
                else:
                    data = json.loads(buf)
        if not isinstance(data, dict):
            raise ValueError("invalid MCP response")
        if metadata:
            return data["payload"]
        if (
            data.get("id") != trace
            or "error" in data
            or not isinstance(data.get("result"), dict)
        ):
            raise ValueError("invalid MCP result")
        return data["result"]

    async def discover(self, *, refresh=False):
        cached = _CACHE.get(self.key)
        if not refresh and cached and cached[0] > time.monotonic():
            return cached[1]
        hello = await self.request(
            "initialize",
            {
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": {"name": "synapse", "version": "1"},
            },
        )
        specs = {
            tool["name"]: tool["inputSchema"]
            for tool in (await self.request("tools/list"))["tools"]
        }
        metadata = await self.request("model-tools")
        metadata = {
            **metadata,
            "schemas": specs,
            "server_name": (hello.get("serverInfo") or {}).get("name")
            or metadata.get("mcp_server_name")
            or metadata.get("server_name"),
        }
        _CACHE[self.key] = (time.monotonic() + 120, metadata)
        if len(_CACHE) > 512:
            _CACHE.popitem(last=False)
        return metadata

    async def call(self, name, arguments):
        result = await self.request(
            "tools/call", {"name": name, "arguments": arguments}
        )
        if result.get("isError"):
            raise ValueError("MCP tool failed")
        content = result.get("structuredContent")
        if content is None:
            content = json.loads(result["content"][0]["text"])
        if not isinstance(content, dict):
            raise ValueError("invalid MCP envelope")
        return content

    async def execute(self, plan, grant, signature):
        discovery = await self.discover()
        tools = [
            t["name"]
            for t in discovery["tools"]
            if t.get("level") == "execute"
            and t.get("audience") == "server-only"
            and t["name"] in discovery["schemas"]
        ]
        if len(tools) != 1:
            raise HTTPException(409, "执行契约不明确，请重新预检")
        action = plan.actions_json[0]
        return await self.call(
            tools[0],
            {
                "execution_request_id": grant.execution_request_id,
                "tool": tools[0],
                "plan_ref": {
                    "snapshot_id": plan.snapshot_id,
                    "plan_sha256": plan.plan_sha256,
                },
                "execution_ticket": {
                    "ticket_id": str(grant.id),
                    "signature": signature,
                    "claim_phase": "initial_claim",
                },
                "action_ref": action,
            },
        )
