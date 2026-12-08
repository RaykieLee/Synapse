from app.modules.agentscope.routes.workflows import router
from app.modules.contracts import MigrationSpec, ModuleDefinition

definition = ModuleDefinition(
    code="agentscope",
    version="1.0.0",
    dependencies=("platform", "gateway"),
    routers=(router,),
    api_prefix="/api/v1/ai",
    permission_prefix="agent",
    migration=MigrationSpec(
        namespace="agentscope",
        schema="agentscope",
        owned_tables=("workflow", "run", "run_event", "run_dispatch"),
    ),
    workers=("agent-worker",),
    menus=("agent:read", "agent:configure", "agent:execute"),
)
