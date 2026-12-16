"""Configuration loader for the independent AgentScope data-plane service."""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class AgentServiceConfig:
    """Validated runtime settings for AgentScope 2.0.12 data plane."""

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
        ws_backend = os.getenv("AGENTSCOPE_WORKSPACE_BACKEND", "k8s").strip().lower() or "k8s"
        raw_disable_local = os.getenv("AGENTSCOPE_DISABLE_LOCAL_DANGEROUS_TOOLS", "").strip().lower()
        disable_local_dangerous = (
            raw_disable_local == "true"
            or (ws_backend != "k8s" and raw_disable_local != "false")
        )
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
            synapse_internal_api_url=os.getenv("AGENTSCOPE_SYNAPSE_API_URL", "").strip().rstrip("/"),
            # Strictly keep scheduler and async workers disabled inside agent-service.
            enable_scheduler=False,
            enable_index_worker=False,
            enable_channel_worker=False,
        )
