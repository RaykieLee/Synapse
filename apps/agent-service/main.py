"""Independent native AgentScope 2 application; no Synapse runtime imports."""
import inspect
import os

from agentscope.app import create_app
from agentscope.app.message_bus import RedisMessageBus
from agentscope.app.storage import AsyncSQLAlchemyStorage
from agentscope.app.workspace_manager import (
    IsolationPolicy,
    K8sWorkspaceManager,
    LocalWorkspaceManager,
)
from config import AgentServiceConfig
from extensions import (
    SynapseKnowledgeSearchTool,
    SynapseToolGuardMiddleware,
    SynapseWorkspaceReadOnlyPolicy,
)
from fastapi import Request
from fastapi.responses import JSONResponse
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
        return K8sWorkspaceManager(
            namespace=os.getenv("AGENTSCOPE_WORKSPACE_NAMESPACE", "agentscope-workspaces"),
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
        return LocalWorkspaceManager(
            basedir="/data/workspaces", isolation=IsolationPolicy.PER_SESSION,
        )
    raise RuntimeError("Use Kubernetes sandbox or explicitly opt in to trusted local development")


def build_app():
    cfg = AgentServiceConfig.from_env()
    app_kwargs: dict[str, object] = {
        "storage": storage(),
        "message_bus": RedisMessageBus(
            host=cfg.redis_host,
            port=cfg.redis_port,
            db=cfg.redis_db,
            password=cfg.redis_password,
        ),
        "workspace_manager": workspace_manager(),
        "resource_access_policy": SynapseWorkspaceReadOnlyPolicy(),
        "enable_scheduler": cfg.enable_scheduler,
        "enable_index_worker": cfg.enable_index_worker,
        "enable_channel_worker": cfg.enable_channel_worker,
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

    async def extra_agent_middlewares(
        user_id: str,
        agent_id: str,
        session_id: str,
    ) -> list[SynapseToolGuardMiddleware]:
        _ = (user_id, agent_id, session_id)
        return [
            SynapseToolGuardMiddleware(
                allowed_stdio_commands=cfg.allowed_stdio_commands,
                disable_local_dangerous_tools=cfg.disable_local_dangerous_tools,
            )
        ]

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
    app = create_app(**app_kwargs)

    @app.get("/livez", include_in_schema=False)
    async def livez():
        return {"status": "ok"}

    @app.middleware("http")
    async def internal_identity(request: Request, call_next):
        if request.method == "GET" and request.url.path == "/livez":
            return await call_next(request)
        body_bytes = await request.body() if request.method in {"POST", "PATCH", "PUT"} else b""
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
            req_id = request.headers.get("x-synapse-request-id") or request.headers.get("x-request-id")
            if req_id:
                headers["X-Request-ID"] = req_id
            return JSONResponse(
                {"detail": exc.detail},
                status_code=exc.status_code,
                headers=headers,
            )

        ctx_token = SYNAPSE_CONTEXT.set(ctx)
        try:
            response = await call_next(request)
        finally:
            SYNAPSE_CONTEXT.reset(ctx_token)
        response.headers.setdefault("X-Request-ID", ctx.request_id)
        return response

    return app


def create():
    return build_app()
