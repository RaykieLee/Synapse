from app.modules.agentscope.application.revocation_handler import (
    register_agentscope_event_handlers,
)
from app.modules.agentscope.application.schedule_service import (
    run_due_schedule_handler,
)
from app.modules.agentscope.proxy import router as native_proxy_router
from app.modules.agentscope.routes import (
    agents_router,
    credentials_router,
    knowledge_router,
    models_router,
    resources_router,
    schedules_router,
    sessions_router,
    tool_policies_router,
)
from app.modules.contracts import (
    EventContract,
    LifecycleHooks,
    MigrationSpec,
    ModuleDefinition,
    ScheduleHandler,
)

# Retain the historical schema and Alembic revisions for rollback/export.
# Typed M1/M2 endpoints (/ai/agents, /ai/credentials, /ai/models, /ai/sessions,
# /ai/resources, /ai/tool-policies, /ai/tool-audits, /ai/schedules) co-exist
# with the bounded native bridge (/ai/native/*).
definition = ModuleDefinition(
    code="agentscope",
    version="2.0.0",
    dependencies=("platform", "gateway"),
    routers=(
        agents_router,
        credentials_router,
        models_router,
        sessions_router,
        resources_router,
        tool_policies_router,
        schedules_router,
        knowledge_router,
        native_proxy_router,
    ),
    api_prefix="/api/v1/ai",
    permission_prefix="agent",
    migration=MigrationSpec(
        namespace="agentscope",
        schema="agentscope",
        owned_tables=(
            "workflow",
            "conversation",
            "credential",
            "resource",
            "schedule",
            "schedule_dispatch",
            "run",
            "run_event",
            "run_dispatch",
            "runtime_resource",
            "runtime_credential",
            "runtime_schedule",
            "runtime_schedule_dispatch",
            "runtime_tool_policy",
            "runtime_tool_audit",
            "runtime_knowledge_base",
            "runtime_knowledge_document",
        ),
    ),
    menus=("agent:read", "agent:configure", "agent:execute"),
    schedules=("agentscope.runtime-schedules",),
    event_subscribers=(
        EventContract("platform.workspace.archived", 1, True),
        EventContract("platform.workspace_member.revoked", 1, True),
    ),
    schedule_handlers=(
        ScheduleHandler(
            code="agentscope.runtime-schedules",
            interval_seconds=30,
            handler=run_due_schedule_handler,
        ),
    ),
    lifecycle=LifecycleHooks(
        register_event_handlers=register_agentscope_event_handlers,
    ),
)
