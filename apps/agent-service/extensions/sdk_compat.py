"""Legacy SDK shims without public exports. No plugin may depend on these."""

from agentscope.app._router._schema._background_task import BackgroundTaskInfo, to_info
from agentscope.app._router._workspace import _stdio_rejection_reason
from agentscope.app._service import MCPRenderError, render_mcp
from agentscope.tool._builtin._backend import LocalBackend

__all__ = [
    "BackgroundTaskInfo",
    "to_info",
    "LocalBackend",
    "_stdio_rejection_reason",
    "MCPRenderError",
    "render_mcp",
]
