"""A2A Agent Card resolution and Goal Pipeline execution endpoints."""

from __future__ import annotations

import ipaddress
import socket
import uuid
from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, Depends

from app.modules.agentscope.application.agent_service import AgentService
from app.modules.agentscope.application.session_service import SessionService
from app.modules.agentscope.application.sop_service import (
    parse_verdict_text,
    run_agent_turn,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    AgentScopeValidationError,
)
from app.modules.agentscope.domain.sop_contracts import (
    A2AResolveRequest,
    A2AResolveResponse,
    GoalRoundRecord,
    GoalRunRequest,
    GoalRunResponse,
)
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    RuntimePortDep,
    check_workspace_configure,
    enforce_write_permission,
    raise_domain_http_error,
    resolve_actor_display_name,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    UserDirectoryDep,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/agents",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


def _is_safe_card_url(raw_url: str) -> tuple[bool, str | None]:
    parsed = urlparse(raw_url.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return False, "Agent Card URL 必须为合法的 http/https 地址"
    host = parsed.hostname.lower()
    if host in {"169.254.169.254", "metadata.google.internal"}:
        return False, "不允许访问云元数据地址"
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_link_local or ip.is_multicast:
            return False, "不允许访问链路本地或组播地址"
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, parsed.port or 80, proto=socket.IPPROTO_TCP)
            for info in infos:
                ip = ipaddress.ip_address(info[4][0])
                if ip.is_link_local or ip.is_multicast:
                    return False, "不允许访问链路本地或组播地址"
        except OSError:
            pass
    return True, None


@router.post("/a2a/resolve", response_model=A2AResolveResponse)
async def resolve_a2a_card(
    body: A2AResolveRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> A2AResolveResponse:
    _ = workspace, session, request_id
    base = body.agent_card_url.strip().rstrip("/")
    ok, err = _is_safe_card_url(base)
    if not ok:
        return A2AResolveResponse(reachable=False, error=err)

    candidates = [base]
    if not base.endswith(".json"):
        candidates.append(f"{base}/.well-known/agent-card.json")
        candidates.append(f"{base}/.well-known/agent.json")

    headers = {"Accept": "application/json"}
    if body.auth_header_name and body.auth_header_value:
        headers[body.auth_header_name.strip()] = body.auth_header_value

    last_error = "无法解析 Agent Card"
    async with httpx.AsyncClient(
        timeout=body.timeout_seconds, follow_redirects=False
    ) as client:
        for url in candidates:
            try:
                resp = await client.get(url, headers=headers)
                if resp.status_code != 200:
                    last_error = f"HTTP {resp.status_code}: {url}"
                    continue
                data = resp.json()
                if not isinstance(data, dict) or not data.get("name"):
                    last_error = "返回的 JSON 缺少必需的 name 字段"
                    continue
                return A2AResolveResponse(
                    reachable=True,
                    name=str(data.get("name") or "")[:160],
                    description=str(data.get("description") or "")[:1000],
                    protocol_version=str(
                        data.get("protocolVersion")
                        or data.get("protocol_version")
                        or "1.0"
                    )[:32],
                    url=str(data.get("url") or url)[:512],
                    capabilities=data.get("capabilities")
                    if isinstance(data.get("capabilities"), dict)
                    else {},
                    skills=data.get("skills")
                    if isinstance(data.get("skills"), list)
                    else [],
                )
            except (httpx.HTTPError, ValueError) as exc:
                last_error = str(exc)[:300]

    return A2AResolveResponse(reachable=False, error=last_error)


@router.post("/{agent_id}/goal-run", response_model=GoalRunResponse)
async def execute_goal_pipeline(
    agent_id: uuid.UUID,
    body: GoalRunRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> GoalRunResponse:
    """Execute AgentScope 2.0.13 GoalPipeline (Executor -> Verifier loop) using live agents."""
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    has_configure, is_writable = check_workspace_configure(session, workspace)
    agent_service = AgentService(runtime=runtime, gateway=gateway)
    try:
        executor = agent_service.get_agent(
            session,
            workspace=workspace,
            agent_id=agent_id,
            has_configure=has_configure,
            is_workspace_writable=is_writable,
        )
        cfg = executor.behavior.goal_pipeline
        if not cfg.enabled or cfg.verifier_agent_id is None:
            raise AgentScopeValidationError(
                "请先在智能体配置中启用验收闭环（Goal Pipeline）并选择验收智能体",
                code="GOAL_PIPELINE_DISABLED",
            )
        verifier = agent_service.get_agent(
            session,
            workspace=workspace,
            agent_id=cfg.verifier_agent_id,
            has_configure=has_configure,
            is_workspace_writable=is_writable,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)

    owner_name = resolve_actor_display_name(user_directory, workspace)
    sessions = SessionService(runtime=runtime, gateway=gateway)
    cred_id = body.credential_id or executor.default_credential_id
    model_name = body.model or executor.default_model
    rounds: list[GoalRoundRecord] = []
    final_output = ""
    feedback = ""
    try:
        exec_session = await sessions.create_session(
            session,
            workspace=workspace,
            name=f"Goal · {executor.name[:40]}",
            agent_id=executor.id,
            credential_id=cred_id,
            model=model_name,
            owner_display_name=owner_name,
            request_id=f"{request_id}-goal-exec-init",
        )
        shared_ver_session = None
        if not cfg.verifier_reset_context:
            shared_ver_session = await sessions.create_session(
                session,
                workspace=workspace,
                name=f"Goal 验收 · {verifier.name[:36]}",
                agent_id=verifier.id,
                credential_id=body.credential_id or verifier.default_credential_id or cred_id,
                model=body.model or verifier.default_model or model_name,
                owner_display_name=owner_name,
                request_id=f"{request_id}-goal-ver-init",
            )

        for r in range(1, cfg.max_iters + 1):
            exec_prompt = (
                body.prompt
                if r == 1
                else f"原任务：{body.prompt}\n\n上一轮验收未通过，请根据反馈改进并重新完整输出：\n{feedback}"
            )
            exec_output = await run_agent_turn(
                session,
                workspace=workspace,
                sessions=sessions,
                runtime=runtime,
                session_id=exec_session.id,
                content=exec_prompt,
                request_id=f"{request_id}-goal-exec-{r}",
            )
            final_output = exec_output

            ver_session = shared_ver_session
            if ver_session is None:
                ver_session = await sessions.create_session(
                    session,
                    workspace=workspace,
                    name=f"Goal 验收 R{r} · {verifier.name[:32]}",
                    agent_id=verifier.id,
                    credential_id=body.credential_id
                    or verifier.default_credential_id
                    or cred_id,
                    model=body.model or verifier.default_model or model_name,
                    owner_display_name=owner_name,
                    request_id=f"{request_id}-goal-ver-{r}",
                )
            ver_prompt = (
                f"你是 Goal Pipeline 验收官，请严格评审执行者第 {r} 轮产出。\n"
                f"任务目标：{body.prompt}\n"
                f"验收标准：{cfg.acceptance_criteria or '准确完整解决任务目标，逻辑严谨无明显遗漏。'}\n\n"
                f"【执行者产出】\n{exec_output}\n\n"
                "请在第一行输出 `PASS` 或 `REJECT`，并在第二行起给出具体评审意见。"
            )
            ver_output = await run_agent_turn(
                session,
                workspace=workspace,
                sessions=sessions,
                runtime=runtime,
                session_id=ver_session.id,
                content=ver_prompt,
                request_id=f"{request_id}-goal-vercall-{r}",
            )
            approved, comment = parse_verdict_text(ver_output)
            rounds.append(
                GoalRoundRecord(
                    round=r,
                    executor_output=exec_output,
                    verifier_output=comment,
                    approved=approved,
                )
            )
            if approved:
                return GoalRunResponse(
                    status="completed",
                    agent_id=executor.id,
                    verifier_agent_id=verifier.id,
                    rounds=rounds,
                    final_output=exec_output,
                )
            feedback = comment

        return GoalRunResponse(
            status="max_iters_reached",
            agent_id=executor.id,
            verifier_agent_id=verifier.id,
            rounds=rounds,
            final_output=final_output,
        )
    except Exception as exc:
        return GoalRunResponse(
            status="failed",
            agent_id=executor.id,
            verifier_agent_id=verifier.id,
            rounds=rounds,
            final_output=final_output,
            error=str(exc)[:500],
        )
