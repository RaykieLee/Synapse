"""Configuration loader for the independent AgentScope data-plane service."""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class AgentServiceConfig:
    """Validated runtime settings for AgentScope 2.0.13 data plane."""

    internal_token: str
    signature_max_skew_seconds: int
    redis_host: str
    redis_port: int
    redis_db: int
    redis_password: str | None
    allowed_stdio_commands: tuple[str, ...] = ()
    workspace_backend: str = "k8s"
    disable_local_dangerous_tools: bool = False
    synapse_internal_api_url: str = ""
    enable_scheduler: bool = False
    enable_index_worker: bool = False
    enable_channel_worker: bool = False
    qdrant_url: str = ""
    qdrant_api_key: str | None = None
    mcp_hub_url: str = "https://api.mcp.github.com"
    skill_hub_url: str = "https://clawhub.ai"
    mcp_hub_token: str | None = None
    skill_hub_token: str | None = None
    workspace_text_bytes: int = 256 * 1024
    workspace_download_bytes: int = 16 * 1024 * 1024
    enable_teams: bool = True
    enable_tracing: bool = True
    enable_reply_budget: bool = True
    reme_root: str = ""
    gateway_url: str = ""

    @classmethod
    def from_env(cls) -> AgentServiceConfig:
        token = os.environ["AGENTSCOPE_INTERNAL_TOKEN"]
        if len(token) < 32:
            raise RuntimeError(
                "AGENTSCOPE_INTERNAL_TOKEN must have at least 32 characters"
            )
        raw_skew = int(os.getenv("AGENTSCOPE_SIGNATURE_SKEW_SECONDS", "60"))
        if raw_skew < 5:
            raise RuntimeError("AGENTSCOPE_SIGNATURE_SKEW_SECONDS must be >= 5")
        raw_stdio = os.getenv("AGENTSCOPE_ALLOWED_STDIO_COMMANDS", "")
        allowed_stdio = tuple(
            part.strip() for part in raw_stdio.split(",") if part.strip()
        )
        ws_backend = (
            os.getenv("AGENTSCOPE_WORKSPACE_BACKEND", "k8s").strip().lower() or "k8s"
        )
        raw_disable_local = (
            os.getenv("AGENTSCOPE_DISABLE_LOCAL_DANGEROUS_TOOLS", "").strip().lower()
        )
        disable_local_dangerous = raw_disable_local == "true" or (
            ws_backend != "k8s" and raw_disable_local != "false"
        )
        text_limit = int(os.getenv("AGENTSCOPE_WORKSPACE_TEXT_BYTES", str(256 * 1024)))
        download_limit = int(
            os.getenv("AGENTSCOPE_WORKSPACE_DOWNLOAD_BYTES", str(16 * 1024 * 1024))
        )
        if (
            not 0 < text_limit <= 1024 * 1024
            or not text_limit <= download_limit <= 32 * 1024 * 1024
        ):
            raise RuntimeError("Invalid AgentScope workspace file limits")
        return cls(
            internal_token=token,
            signature_max_skew_seconds=raw_skew,
            redis_host=os.getenv("AGENTSCOPE_REDIS_HOST", "agent-redis"),
            redis_port=int(os.getenv("AGENTSCOPE_REDIS_PORT", "6379")),
            redis_db=int(os.getenv("AGENTSCOPE_REDIS_DB", "0")),
            redis_password=os.getenv("AGENTSCOPE_REDIS_PASSWORD") or None,
            allowed_stdio_commands=allowed_stdio,
            workspace_backend=ws_backend,
            disable_local_dangerous_tools=disable_local_dangerous,
            synapse_internal_api_url=os.getenv("AGENTSCOPE_SYNAPSE_API_URL", "")
            .strip()
            .rstrip("/"),
            # Business schedules and channel workers stay disabled here.
            enable_scheduler=False,
            enable_index_worker=bool(os.getenv("QDRANT_URL", "").strip()),
            enable_channel_worker=False,
            qdrant_url=os.getenv("QDRANT_URL", "").strip(),
            qdrant_api_key=os.getenv("QDRANT_API_KEY") or None,
            mcp_hub_url=os.getenv(
                "AGENTSCOPE_MCP_HUB_URL", "https://api.mcp.github.com"
            ),
            skill_hub_url=os.getenv("AGENTSCOPE_SKILL_HUB_URL", "https://clawhub.ai"),
            mcp_hub_token=os.getenv("AGENTSCOPE_MCP_HUB_TOKEN") or None,
            skill_hub_token=os.getenv("AGENTSCOPE_SKILL_HUB_TOKEN") or None,
            workspace_text_bytes=text_limit,
            workspace_download_bytes=download_limit,
            enable_teams=os.getenv("AGENTSCOPE_ENABLE_TEAMS", "true") == "true",
            enable_tracing=os.getenv("AGENTSCOPE_ENABLE_TRACING", "true") == "true",
            enable_reply_budget=os.getenv("AGENTSCOPE_ENABLE_REPLY_BUDGET", "true")
            == "true",
            reme_root=os.getenv("AGENTSCOPE_REME_ROOT", "").strip(),
            gateway_url=os.getenv("AGENTSCOPE_MODEL_BASE_URL", "").strip().rstrip("/"),
        )
