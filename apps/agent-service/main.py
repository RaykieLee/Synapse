"""Independent native AgentScope 2 application; no Synapse runtime imports."""

import inspect
import json
import os
from dataclasses import replace
from pathlib import Path

from agentscope.app import create_app
from agentscope.app.hub import ClawSkillHub, GitHubMCPHub
from agentscope.app.message_bus import RedisMessageBus
from agentscope.app.storage import AsyncSQLAlchemyStorage
from agentscope.app.workspace_manager import IsolationPolicy
from agentscope.credential import OpenAICredential
from agentscope.middleware import AgenticMemoryMiddleware, TracingMiddleware
from agentscope.model import OpenAIChatModel
from fastapi import Request
from fastapi.responses import JSONResponse

from config import AgentServiceConfig
from extensions import (
    SynapseKnowledgeSearchTool,
    SynapseToolGuardMiddleware,
    SynapseWorkspaceReadOnlyPolicy,
)
from extensions.agent_features import (
    GatewayModelOnly,
    Observations,
    ObservedBudget,
    ScopedReMe,
    TeamPolicy,
    TurnObservability,
    enable_trace_summaries,
    memory_vault,
    require_gateway_credential,
    sanitize_session_id,
)
from extensions.background_tasks import router as background_task_router
from extensions.chat_media import MAX_CHAT_BODY, validate_chat_media
from extensions.feature_routes import router as feature_router
from extensions.hub_packages import router as hub_package_router
from extensions.managed_workspace import (
    SynapseK8sWorkspaceManager,
    SynapseLocalWorkspaceManager,
)
from extensions.native_rag import call_synapse, rag_middlewares, rag_options
from extensions.run_scope import RunScope, SynapseRunScopeMiddleware
from extensions.synapse_agent import TURN_BEHAVIOR
from extensions.workspace_files import router as workspace_file_router
from extensions.workspace_resources import DesiredMounts, WorkspaceAssembly
from extensions.workspace_resources import router as workspace_resource_router
from plugins.harness.engine import ENGINE_ID, DispatchMiddleware, SynapseDispatchAgent
from plugins.preflight import router as plugin_preflight_router
from plugins.runtime import router as plugin_runtime_router
from plugins.silent import SilentContextMiddleware
from security import SYNAPSE_CONTEXT, SignatureVerificationError, verify_signed_request


def storage(*, migrate: bool = False) -> AsyncSQLAlchemyStorage:
    return AsyncSQLAlchemyStorage(
        url=os.environ["AGENTSCOPE_DATABASE_URL"],
        create_tables=False,
        auto_migrate=migrate,
        engine_kwargs={"pool_pre_ping": True, "pool_size": 10, "max_overflow": 10},
    )


def workspace_manager():
    backend = os.getenv("AGENTSCOPE_WORKSPACE_BACKEND", "k8s")
    if backend == "k8s":
        return SynapseK8sWorkspaceManager(
            namespace=os.getenv(
                "AGENTSCOPE_WORKSPACE_NAMESPACE", "agentscope-workspaces"
            ),
            isolation=IsolationPolicy.PER_SESSION,
            storage_size=os.getenv("AGENTSCOPE_WORKSPACE_SIZE", "1Gi"),
            service_account=os.getenv("AGENTSCOPE_SANDBOX_SERVICE_ACCOUNT", "default"),
            resources={
                "requests": {"cpu": "100m", "memory": "128Mi"},
                "limits": {"cpu": "1", "memory": "1Gi"},
            },
        )
    if backend == "local" and os.getenv("AGENTSCOPE_TRUSTED_LOCAL") == "true":
        # Local is NOT a tenant security boundary. Explicit development opt-in.
        return SynapseLocalWorkspaceManager(
            os.getenv("AGENTSCOPE_LOCAL_WORKSPACE_ROOT", "/data/workspaces")
        )
    raise RuntimeError(
        "Use Kubernetes sandbox or explicitly opt in to trusted local development"
    )


def build_app():
    cfg = AgentServiceConfig.from_env()
    if (
        os.getenv("AGENTSCOPE_ROLE", "chat") != "chat"
        or os.getenv("AGENTSCOPE_ENABLE_CHANNELS", "false") != "false"
    ):
        raise RuntimeError(
            "Chat pods cannot run channel workers. Use the dedicated entrypoint"
        )
    reme_root = Path(cfg.reme_root).resolve() if cfg.reme_root else None
    if reme_root is not None:
        reme_root.mkdir(parents=True, mode=0o700, exist_ok=True)
    if cfg.enable_tracing:
        enable_trace_summaries()
    bus = RedisMessageBus(
        host=cfg.redis_host,
        port=cfg.redis_port,
        db=cfg.redis_db,
        password=cfg.redis_password,
    )
    run_scope = RunScope(bus)
    runtime_storage = storage()
    assembly = WorkspaceAssembly(
        cfg.allowed_stdio_commands, trusted_local=cfg.workspace_backend == "local"
    )
    rag = (
        rag_options(runtime_storage, cfg.qdrant_url, cfg.qdrant_api_key)
        if cfg.qdrant_url
        else {}
    )

    async def visible_knowledge(context):
        result = await call_synapse(context, "visible", {})
        return result.json()["native_ids"] if result.is_success else []

    app_kwargs: dict[str, object] = {
        "storage": runtime_storage,
        "message_bus": bus,
        "workspace_manager": workspace_manager(),
        "resource_access_policy": SynapseWorkspaceReadOnlyPolicy(
            run_scope.get,
            visible_knowledge=visible_knowledge if rag else None,
        ),
        "enable_scheduler": cfg.enable_scheduler,
        "enable_index_worker": cfg.enable_index_worker,
        "enable_channel_worker": cfg.enable_channel_worker,
        "mcp_hubs": [
            GitHubMCPHub(base_url=cfg.mcp_hub_url, api_token=cfg.mcp_hub_token)
        ],
        "skill_hubs": [
            ClawSkillHub(base_url=cfg.skill_hub_url, api_token=cfg.skill_hub_token)
        ],
        **rag,
    }
    create_sig = inspect.signature(create_app)
    if "extra_agent_middlewares" not in create_sig.parameters:
        raise RuntimeError(
            "AgentScope create_app lacks extra_agent_middlewares; refusing to start without tool guard"
        )
    if "extra_agent_tools" not in create_sig.parameters:
        raise RuntimeError(
            "AgentScope create_app lacks extra_agent_tools; refusal to start without knowledge search"
        )
    if "allowed_stdio_commands" not in create_sig.parameters:
        raise RuntimeError("AgentScope create_app lacks native allowed_stdio_commands")

    async def extra_agent_middlewares(
        user_id: str,
        agent_id: str,
        session_id: str,
        workspace=None,
    ) -> list:
        context = await run_scope.get(user_id, session_id)
        root_session = session_id
        behavior = {}
        external_channel = False
        record = None
        if workspace is not None and cfg.synapse_internal_api_url:
            record = await runtime_storage.get_session(user_id, agent_id, session_id)
            if record and record.team_id:
                team = await runtime_storage.get_team(user_id, record.team_id)
                if (
                    team
                    and team.session_id != session_id
                    and any(
                        member.session_id == session_id and member.agent_id == agent_id
                        for member in team.data.members
                    )
                ):
                    root_session = team.session_id
                    context = await run_scope.get(user_id, root_session)
            if context is None:
                raise RuntimeError(
                    "AgentScope execution requires verified workspace scope"
                )
            result = await call_synapse(
                context, "desired", {"session_id": root_session}, submodule="mounts"
            )
            if not result.is_success:
                raise RuntimeError(
                    "Synapse could not verify session resource permissions"
                )
            authority = result.json()
            behavior = authority["behavior"]
            TURN_BEHAVIOR.set(behavior)
            external_channel = authority.get("external_channel", False)
            context = replace(
                context,
                tool_policy=json.loads(authority["tool_policy_json"]).get("rules", {}),
            )
            if root_session == session_id:
                await assembly.reconcile(
                    workspace,
                    app.state.workspace_service,
                    agent_id,
                    session_id,
                    DesiredMounts.model_validate(authority),
                )
            elif not (cfg.enable_teams and behavior["team"]["enabled"]):
                raise RuntimeError("Agent team execution is disabled")
        observations = Observations(bus, user_id, root_session, session_id)
        tracing = cfg.enable_tracing and behavior.get("tracing_enabled", False)
        budget_options = dict(behavior.get("reply_budget", {}))
        budget = (
            ObservedBudget(observations, **budget_options)
            if (budget_options.pop("enabled", False) and cfg.enable_reply_budget)
            else None
        )
        middlewares = [
            SynapseRunScopeMiddleware(context, external_channel=external_channel),
            TurnObservability(
                observations,
                tracing=tracing,
                budget=budget,
                gateway_url=cfg.gateway_url,
            ),
            TeamPolicy(
                runtime_storage,
                user_id,
                root_session,
                worker=root_session != session_id,
                enabled=cfg.enable_teams
                and behavior.get("team", {}).get("enabled", False),
                max_members=behavior.get("team", {}).get("max_members", 3),
                mode=behavior.get("permission_mode", "default"),
                sandboxed=cfg.workspace_backend == "k8s",
                observations=observations,
            ),
            SynapseToolGuardMiddleware(
                allowed_stdio_commands=cfg.allowed_stdio_commands,
                disable_local_dangerous_tools=cfg.disable_local_dangerous_tools,
                external_channel=external_channel,
            ),
        ]
        if tracing:
            middlewares.append(TracingMiddleware())
        if cfg.gateway_url:
            middlewares.append(
                GatewayModelOnly(cfg.gateway_url, session_id=session_id)
            )
        if budget:
            middlewares.append(budget)
        if context and root_session == session_id and not external_channel:
            middlewares.append(SilentContextMiddleware(context, session_id))
        if behavior.get("engine")==ENGINE_ID:
            if not context or not cfg.gateway_url:
                raise RuntimeError("structured decisions require a signed Gateway scope")
            middlewares.append(DispatchMiddleware(context,root_session,cfg.gateway_url,app.state.plugins,authority.get("pack_binding_id")))
        reme = behavior.get("reme", {})
        if reme.get("enabled") and root_session == session_id:
            if context and context.bot_id and not context.bot_memory_enabled:
                await observations.publish("memory", {"status": "disabled"})
                reme = {}
        if reme.get("enabled") and root_session == session_id:
            engine = reme.get("engine", "reme")
            if engine == "agentic":
                if not (reme_root and context):
                    await observations.publish("memory", {"status": "unavailable"})
                else:
                    vault = memory_vault(reme_root, context)
                    vault.mkdir(parents=True, mode=0o700, exist_ok=True)
                    memory_dir = str(reme.get("memory_dir") or "Memory").strip() or "Memory"
                    if "/" in memory_dir or ".." in memory_dir:
                        memory_dir = "Memory"
                    middlewares.append(
                        AgenticMemoryMiddleware(
                            workdir=str(vault),
                            memory_dir=memory_dir,
                        )
                    )
            elif engine == "mem0":
                try:
                    import mem0  # noqa: F401
                except ImportError:
                    await observations.publish(
                        "memory",
                        {"status": "unavailable", "reason": "mem0_not_installed"},
                    )
                else:
                    await observations.publish(
                        "memory",
                        {"status": "unavailable", "reason": "mem0_config_required"},
                    )
            else:
                model_config = record.config.chat_model_config if record else None
                if not (reme_root and model_config and context):
                    await observations.publish("memory", {"status": "unavailable"})
                else:
                    credential = await runtime_storage.get_credential(
                        user_id, model_config.credential_id
                    )
                    if credential is None:
                        credential = await runtime_storage.get_credential(
                            context.workspace_owner_id, model_config.credential_id
                        )
                    if credential is None:
                        raise RuntimeError("ReMe could not resolve the session credential")
                    gateway_credential = require_gateway_credential(
                        OpenAICredential.model_validate(credential.data), cfg.gateway_url
                    )
                    middlewares.append(
                        ScopedReMe(
                            memory_vault(reme_root, context),
                            OpenAIChatModel(
                                credential=gateway_credential,
                                model=model_config.model,
                                client_kwargs={
                                    "default_headers": {
                                        "X-Session-Id": sanitize_session_id(session_id),
                                        "X-Agent-Name": "reme",
                                    }
                                },
                            ),
                            reme,
                            observations,
                        )
                    )

        if rag and context and not external_channel:
            middlewares.extend(
                await rag_middlewares(
                    rag["knowledge_base_manager"], context, session_id
                )
            )
        return middlewares

    async def extra_agent_tools(
        user_id: str,
        agent_id: str,
        session_id: str,
    ) -> list[SynapseKnowledgeSearchTool]:
        _ = (user_id, agent_id, session_id)
        return [
            SynapseKnowledgeSearchTool(
                synapse_api_url=cfg.synapse_internal_api_url,
                internal_token=cfg.internal_token,
            )
        ]

    app_kwargs["extra_agent_middlewares"] = extra_agent_middlewares
    app_kwargs["extra_agent_tools"] = extra_agent_tools
    app_kwargs["custom_agent_cls"] = SynapseDispatchAgent
    # Native AgentScope stdio allowlist (2.0.13). SynapseToolGuardMiddleware
    # remains wired as defense-in-depth and fails closed when the native
    # allowlist is bypassed or misconfigured.
    app_kwargs["allowed_stdio_commands"] = list(cfg.allowed_stdio_commands)
    app = create_app(**app_kwargs)
    if hasattr(app, "state"):
        app.state.synapse_workspace_assembly = assembly
        app.state.synapse_file_limits = (
            cfg.workspace_text_bytes,
            cfg.workspace_download_bytes,
        )
        app.state.synapse_reme_root = reme_root
    app.include_router(background_task_router)
    app.include_router(workspace_resource_router)
    app.include_router(hub_package_router)
    app.include_router(plugin_preflight_router)
    app.include_router(plugin_runtime_router)
    app.include_router(workspace_file_router)
    app.include_router(feature_router)

    @app.get("/livez", include_in_schema=False)
    async def livez():
        return {"status": "ok"}

    @app.middleware("http")
    async def internal_identity(request: Request, call_next):
        if request.method == "GET" and request.url.path == "/livez":
            return await call_next(request)
        if request.url.path.split("/", 2)[1] in {
            "asr",
            "asr-model",
            "tts-model",
            "voice-profile",
            "realtime",
            "sop",
            "schedule",
            "channels",
        }:
            return JSONResponse(
                {"detail": "This AgentScope operation is not enabled"}, status_code=404
            )
        chat_submission = request.method == "POST" and request.url.path == "/chat/"
        if chat_submission:
            pieces = bytearray()
            async for chunk in request.stream():
                if len(pieces) + len(chunk) > MAX_CHAT_BODY:
                    return JSONResponse(
                        {"detail": "Chat payload too large"}, status_code=413
                    )
                pieces.extend(chunk)
            body_bytes = bytes(pieces)
            request._body = (
                body_bytes  # Starlette replays the validated body to the native router.
            )
        else:
            body_bytes = (
                await request.body()
                if request.method in {"POST", "PATCH", "PUT"}
                else b""
            )
        try:
            ctx = verify_signed_request(
                secret=cfg.internal_token,
                method=request.method,
                path=request.url.path,
                query=list(request.query_params.multi_items()),
                body_bytes=body_bytes,
                headers=request.headers,
                max_skew_seconds=cfg.signature_max_skew_seconds,
            )
        except SignatureVerificationError as exc:
            headers = {}
            req_id = request.headers.get("x-synapse-request-id") or request.headers.get(
                "x-request-id"
            )
            if req_id:
                headers["X-Request-ID"] = req_id
            return JSONResponse(
                {"detail": exc.detail},
                status_code=exc.status_code,
                headers=headers,
            )

        ctx_token = SYNAPSE_CONTEXT.set(ctx)
        try:
            # The native dispatcher consumes chat turns outside this HTTP task.
            if chat_submission:
                try:
                    payload = json.loads(body_bytes)
                except (ValueError, UnicodeError):
                    payload = (
                        None  # Native FastAPI validation handles malformed bodies.
                    )
                if isinstance(payload, dict):
                    try:
                        if payload.get("mode", "chat") != "chat":
                            raise ValueError("Only standard chat mode is enabled")
                        validate_chat_media(payload)
                    except ValueError as exc:
                        return JSONResponse({"detail": str(exc)}, status_code=422)
                    sid = payload.get("session_id")
                    if isinstance(sid, str) and 0 < len(sid) <= 128:
                        await run_scope.remember(ctx, sid)
            response = await call_next(request)
        finally:
            SYNAPSE_CONTEXT.reset(ctx_token)
        response.headers.setdefault("X-Request-ID", ctx.request_id)
        return response

    return app


def create():
    return build_app()
