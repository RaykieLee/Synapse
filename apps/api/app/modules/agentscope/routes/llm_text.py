"""Workspace-authorized, bounded text generation over the Gateway."""

import asyncio
import json
from typing import Literal
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlmodel import select

from app.core.bounded_request import BoundedRequestRoute
from app.modules.agentscope.application.workspace_assembly import scoped
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    enforce_write_permission,
    raise_domain_http_error,
)
from app.modules.gateway.public_api.chat import openai_gateway_url, scoped_key_headers
from app.platform.web_api import CurrentWorkspace, SessionDep


class TextLimit(BoundedRequestRoute):
    max_body_bytes = 256 * 1024


router = APIRouter(prefix="/ai/llm", tags=["agentscope"], route_class=TextLimit)


class TextInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    instruction: str = Field(min_length=1, max_length=4096)
    input: str = Field(min_length=1, max_length=32000)
    max_source_chars: int = Field(default=32000, ge=1, le=32000)
    timeout_seconds: int = Field(default=30, ge=1, le=90)
    model_group: str | None = Field(default=None, min_length=1, max_length=120)
    purpose: Literal["digest", "rewrite", "extract", "custom"] = "custom"
    agent_id: UUID | None = None
    trace_id: str | None = Field(default=None, pattern="^[a-zA-Z0-9._-]{1,64}$")


class GeneratedText(BaseModel):
    text: str
    model: str
    gateway_request_id: str
    trace_id: str
    usage: dict[str, int]


def aggregate(raw, sse, model, request_id, trace):
    chunks = []
    final = None
    usage = {}
    complete = not sse
    for line in raw.splitlines() if sse else [raw]:
        if sse:
            if not line.startswith(b"data:"):
                continue
            line = line[5:].strip()
            if line == b"[DONE]":
                complete = True
                break
        value = json.loads(line)
        if "error" in value:
            raise ValueError
        model = value.get("model") or model
        usage = value.get("usage") or usage
        if not value.get("choices"):
            continue
        choice = value["choices"][0]
        msg = choice.get("message") or choice.get("delta") or {}
        content = msg.get("content") or ""
        if not isinstance(content, str):
            raise ValueError
        last = choice.get("is_last") or value.get("is_last")
        if content and (last or "message" in choice):
            final = content
        elif content:
            chunks.append(content)
        complete = complete or last or bool(choice.get("finish_reason"))
    output = final or "".join(chunks)
    if not complete or not output.strip():
        raise ValueError
    return GeneratedText(
        text=output,
        model=model,
        gateway_request_id=request_id,
        trace_id=trace,
        usage={
            k: int(usage.get(k, 0))
            for k in ("prompt_tokens", "completion_tokens", "total_tokens")
        },
    )


def transport():
    return httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=None)


@router.post("/text")
async def generate(
    body: TextInput,
    workspace: CurrentWorkspace,
    session: SessionDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
    x_workspace_id: UUID = Header(),
) -> GeneratedText:
    if workspace.workspace_id != x_workspace_id:
        raise HTTPException(403, "空间不匹配")
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    if len(body.input) > body.max_source_chars:
        raise HTTPException(422, "输入超过字符上限")
    if body.agent_id:
        with scoped(session, workspace):
            agent = session.exec(
                select(RuntimeResource.id).where(
                    RuntimeResource.resource_type == "agent",
                    RuntimeResource.id == body.agent_id,
                    RuntimeResource.status == "active",
                    (RuntimeResource.resource_scope == "workspace")
                    | (RuntimeResource.owner_user_id == workspace.user_id),
                )
            ).first()
            if not agent:
                raise HTTPException(404, "智能体不可用")
    session.close()
    context = {
        "tenant_id": workspace.tenant_id,
        "workspace_id": workspace.workspace_id,
        "request_id": request_id,
    }
    trace = body.trace_id or uuid4().hex
    try:
        async with asyncio.timeout(body.timeout_seconds):
            groups = {
                g.slug
                for g in await gateway.list_route_groups(**context)
                if g.member_count > 0
            }
            model = body.model_group or (
                "default"
                if "default" in groups
                else next(iter(groups))
                if len(groups) == 1
                else None
            )
            if model not in groups:
                raise HTTPException(422, "请选择当前空间可用的文本模型组")
            issued = await gateway.issue_workspace_route_execution_token(
                **context, actor_user_id=workspace.user_id, ttl_seconds=120
            )
            headers = scoped_key_headers(
                workspace.tenant_id, workspace.workspace_id, uuid4()
            )
            headers.update(
                {
                    "Authorization": "Bearer " + issued.execution_token,
                    "X-Request-ID": request_id,
                    "X-Trace-Id": trace,
                    "X-Span-Id": uuid4().hex[:16],
                    "X-Agent-Name": str(body.agent_id or body.purpose),
                }
            )
            payload = {
                "model": model,
                "stream": False,
                "max_tokens": 2048,
                "messages": [
                    {"role": "system", "content": body.instruction},
                    {"role": "user", "content": body.input},
                ],
            }
            async with (
                transport() as client,
                client.stream(
                    "POST",
                    openai_gateway_url() + "/chat/completions",
                    headers=headers,
                    json=payload,
                ) as r,
            ):
                if r.status_code == 429:
                    raise HTTPException(429, "模型配额或速率受限")
                r.raise_for_status()
                raw = bytearray()
                async for part in r.aiter_bytes():
                    raw.extend(part)
                    if len(raw) > 2 * 1024 * 1024:
                        raise ValueError
                return aggregate(
                    bytes(raw),
                    "text/event-stream" in r.headers.get("content-type", ""),
                    model,
                    r.headers.get("x-gateway-request-id")
                    or r.headers.get("x-request-id")
                    or request_id,
                    trace,
                )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    except TimeoutError, httpx.TimeoutException:
        raise HTTPException(504, "模型网关超时") from None
    except httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError, IndexError:
        raise HTTPException(502, "模型网关未返回完整文本") from None
