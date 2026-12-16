"""Public contract for Gateway short-lived execution tokens."""

from __future__ import annotations

from dataclasses import dataclass

from app.core.config import settings

EXECUTION_TOKEN_PREFIX = "syn_exec_v1."
INTERNAL_EXECUTION_TOKEN_PATH = "/internal/admin/execution-tokens"


@dataclass(frozen=True, slots=True)
class GatewayExecutionToken:
    """Short-lived execution credential issued for one workspace turn or run."""

    execution_token: str
    key_id: str
    expires_at: int
    ttl_seconds: int


def gateway_base_url() -> str:
    """Return base internal URL of the Synapse Model Gateway."""
    return settings.GATEWAY_BASE_URL.rstrip("/")


def gateway_internal_secret() -> str:
    """Return shared internal secret used forGateway execution-token minting."""
    return settings.GATEWAY_INTERNAL_SECRET
