"""Official AgentScope 2.0.12 extension hooks without touching upstream storage."""

from extensions.access_policy import SynapseWorkspaceReadOnlyPolicy
from extensions.knowledge_tool import SynapseKnowledgeSearchTool
from extensions.tool_guard import (
    SynapseToolGuardMiddleware,
    evaluate_runtime_tool_decision,
    is_stdio_command_allowed,
)

__all__ = [
    "SynapseKnowledgeSearchTool",
    "SynapseToolGuardMiddleware",
    "SynapseWorkspaceReadOnlyPolicy",
    "evaluate_runtime_tool_decision",
    "is_stdio_command_allowed",
]
