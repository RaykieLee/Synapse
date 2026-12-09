from app.modules.agentscope.proxy import router
from app.modules.contracts import MigrationSpec, ModuleDefinition

# Retain the historical schema and Alembic revisions for rollback/export.
# No old execution route, worker or scheduler is registered.
definition = ModuleDefinition(
    code="agentscope",
    version="2.0.0",
    dependencies=("platform", "gateway"),
    routers=(router,),
    api_prefix="/api/v1/ai",
    permission_prefix="agent",
    migration=MigrationSpec(
        namespace="agentscope",
        schema="agentscope",
        owned_tables=(
            "workflow", "conversation", "credential", "resource", "schedule",
            "schedule_dispatch", "run", "run_event", "run_dispatch",
        ),
    ),
    menus=("agent:read", "agent:configure", "agent:execute"),
)
