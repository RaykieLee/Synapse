"""Typed FastAPI routes for Synapse AgentScope v2 (/api/v1/ai/*)."""

from app.modules.agentscope.routes.agents import router as agents_router
from app.modules.agentscope.routes.background_tasks import (
    router as background_tasks_router,
)
from app.modules.agentscope.routes.channels import router as channels_router
from app.modules.agentscope.routes.credentials import (
    credentials_router,
    models_router,
)
from app.modules.agentscope.routes.knowledge import router as knowledge_router
from app.modules.agentscope.routes.resources import router as resources_router
from app.modules.agentscope.routes.schedules import router as schedules_router
from app.modules.agentscope.routes.sessions import router as sessions_router
from app.modules.agentscope.routes.sops import router as sops_router
from app.modules.agentscope.routes.tool_policies import router as tool_policies_router

__all__ = [
    "agents_router",
    "background_tasks_router",
    "channels_router",
    "credentials_router",
    "knowledge_router",
    "models_router",
    "resources_router",
    "schedules_router",
    "sessions_router",
    "sops_router",
    "tool_policies_router",
]
