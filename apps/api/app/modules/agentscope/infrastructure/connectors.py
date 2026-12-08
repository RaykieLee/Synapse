import asyncio
import json
import re
from functools import lru_cache
from http.client import HTTPException, HTTPSConnection
from typing import Literal
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

from pydantic import BaseModel, Field, HttpUrl, SecretStr, TypeAdapter

from app.core.config import settings

ChannelPlatform = Literal["feishu", "dingtalk", "discord"]


class ConnectorUnavailable(Exception):
    pass


class McpServer(BaseModel):
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,24}$")
    title: str = Field(min_length=1, max_length=80)
    tenant_id: UUID
    workspace_id: UUID
    url: HttpUrl
    bearer_token: SecretStr | None = None
    tools: list[str] = Field(min_length=1, max_length=20)


@lru_cache(maxsize=1)
def _catalog(config: str) -> tuple[McpServer, ...]:
    return tuple(TypeAdapter(list[McpServer]).validate_json(config))


def servers_for_workspace(tenant_id: UUID, workspace_id: UUID) -> dict[str, McpServer]:
    return {
        server.id: server
        for server in _catalog(settings.AGENTSCOPE_MCP_CATALOG.get_secret_value())
        if (server.tenant_id, server.workspace_id) == (tenant_id, workspace_id)
    }


def mcp_client(server: McpServer):
    from agentscope.mcp import HttpMCPConfig, MCPClient

    headers = (
        {"Authorization": f"Bearer {server.bearer_token.get_secret_value()}"}
        if server.bearer_token
        else None
    )
    return MCPClient(
        name=server.id,
        is_stateful=False,
        mcp_config=HttpMCPConfig(url=str(server.url), headers=headers),
        enable_tools=server.tools,
        trust_annotations=False,
        execution_timeout=15,
    )


async def inspect_mcp(server: McpServer) -> list[str]:
    try:
        async with asyncio.timeout(12):
            return [tool.name for tool in await mcp_client(server).list_tools()]
    except Exception:
        raise ConnectorUnavailable from None


def validate_channel_endpoint(platform: ChannelPlatform, endpoint: str) -> bool:
    if not endpoint.isascii() or not endpoint.isprintable() or " " in endpoint:
        return False
    try:
        url = urlsplit(endpoint)
    except ValueError:
        return False
    if url.scheme != "https" or url.fragment:
        return False
    if platform == "feishu":
        return (
            url.netloc == "open.feishu.cn"
            and not url.query
            and bool(re.fullmatch(r"/open-apis/bot/v2/hook/[a-zA-Z0-9-]+", url.path))
        )
    if platform == "discord":
        return (
            url.netloc == "discord.com"
            and not url.query
            and bool(re.fullmatch(r"/api/webhooks/[0-9]+/[a-zA-Z0-9_-]+", url.path))
        )
    params = parse_qs(url.query)
    return (
        url.netloc == "oapi.dingtalk.com"
        and url.path == "/robot/send"
        and set(params) == {"access_token"}
        and len(params["access_token"]) == 1
        and bool(re.fullmatch(r"[a-zA-Z0-9_-]+", params["access_token"][0]))
    )


def _deliver(platform: ChannelPlatform, endpoint: str, message: str) -> None:
    if not validate_channel_endpoint(platform, endpoint):
        raise ConnectorUnavailable
    if platform == "feishu":
        payload = {"msg_type": "text", "content": {"text": message}}
    elif platform == "dingtalk":
        payload = {"msgtype": "text", "text": {"content": message}}
    else:
        payload = {"content": message, "allowed_mentions": {"parse": []}}
    url = urlsplit(endpoint)
    path = f"{url.path}?{url.query}" if url.query else url.path
    connection = HTTPSConnection(url.netloc, timeout=8)
    try:
        connection.request(
            "POST",
            path,
            body=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
        )
        response = connection.getresponse()
        if not 200 <= response.status < 300:
            raise ConnectorUnavailable
        if platform != "discord":
            result = json.loads(response.read(16_384))
            code = result.get("code", result.get("StatusCode", result.get("errcode")))
            if code != 0:
                raise ConnectorUnavailable
    except (HTTPException, OSError, ValueError, AttributeError):
        raise ConnectorUnavailable from None
    finally:
        connection.close()


async def send_channel_message(
    platform: ChannelPlatform, endpoint: str, message: str
) -> None:
    await asyncio.to_thread(_deliver, platform, endpoint, message)
