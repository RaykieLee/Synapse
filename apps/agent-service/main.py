"""Independent native AgentScope 2 application; no Synapse runtime imports."""
import hmac
import os
import re

from agentscope.app import create_app
from agentscope.app.message_bus import RedisMessageBus
from agentscope.app.storage import AsyncSQLAlchemyStorage
from agentscope.app.workspace_manager import (
    IsolationPolicy,
    K8sWorkspaceManager,
    LocalWorkspaceManager,
)
from fastapi import Request
from fastapi.responses import JSONResponse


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
    token = os.environ["AGENTSCOPE_INTERNAL_TOKEN"]
    if len(token) < 32:
        raise RuntimeError("AGENTSCOPE_INTERNAL_TOKEN must have at least 32 characters")
    app = create_app(
        storage=storage(),
        message_bus=RedisMessageBus(
            host=os.getenv("AGENTSCOPE_REDIS_HOST", "agent-redis"),
            port=int(os.getenv("AGENTSCOPE_REDIS_PORT", "6379")),
            db=int(os.getenv("AGENTSCOPE_REDIS_DB", "0")),
            password=os.getenv("AGENTSCOPE_REDIS_PASSWORD") or None,
        ),
        workspace_manager=workspace_manager(),
        enable_scheduler=os.getenv("AGENTSCOPE_ENABLE_SCHEDULER") == "true",
        enable_index_worker=False,
        enable_channel_worker=False,
    )

    @app.get("/livez", include_in_schema=False)
    async def livez():
        return {"status": "ok"}

    @app.middleware("http")
    async def internal_identity(request: Request, call_next):
        if request.method == "GET" and request.url.path == "/livez":
            return await call_next(request)
        supplied = request.headers.get("authorization", "")
        identity = request.headers.get("x-user-id", "")
        if not hmac.compare_digest(supplied.encode(), f"Bearer {token}".encode()):
            return JSONResponse({"detail": "Unauthorized"}, status_code=401)
        if not re.fullmatch(r"[0-9a-f]{64}", identity):
            return JSONResponse({"detail": "Invalid scoped identity"}, status_code=403)
        return await call_next(request)

    return app


def create():
    return build_app()
