from app.modules.agentscope.infrastructure.schedules import dispatch_due_schedules
from app.modules.agentscope.routes.credentials import router as credentials_router
from app.modules.agentscope.routes.resources import router as resources_router
from app.modules.agentscope.routes.schedules import router as schedules_router
from app.modules.agentscope.routes.sessions import router as sessions_router
from app.modules.agentscope.routes.workflows import router
from app.modules.contracts import MigrationSpec, ModuleDefinition, ScheduleHandler

definition = ModuleDefinition(
    code="agentscope",
    version="1.0.0",
    dependencies=("platform", "gateway"),
    routers=(
        router,
        sessions_router,
        credentials_router,
        resources_router,
        schedules_router,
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
        ),
    ),
    workers=("agent-worker",),
    schedules=("agentscope.dispatch",),
    schedule_handlers=(
        ScheduleHandler("agentscope.dispatch", 15.0, dispatch_due_schedules),
    ),
    menus=("agent:read", "agent:configure", "agent:execute"),
)
