"""HMAC-SHA256 request signing shared between apps/api and apps/agent-service."""

from __future__ import annotations

import hashlib
import hmac
import time
from collections.abc import Mapping, Sequence
from urllib.parse import parse_qsl, urlencode

CONTEXT_HEADER_NAMES: tuple[str, ...] = (
    "x-user-id",
    "x-synapse-tenant-id",
    "x-synapse-workspace-id",
    "x-synapse-workspace-owner-id",
    "x-synapse-actor-id",
    "x-synapse-request-id",
    "x-synapse-timestamp",
    "x-synapse-tool-policy",
    "x-synapse-bot-id",
    "x-synapse-bot-memory",
)


def canonical_query_string(
    query: Sequence[tuple[str, str]] | Mapping[str, str] | str | None,
) -> str:
    """Return deterministic percent-encoded sorted query string without leading '?'."""
    if not query:
        return ""
    if isinstance(query, str):
        pairs = parse_qsl(query.lstrip("?"), keep_blank_values=True)
    elif isinstance(query, Mapping):
        pairs = list(query.items())
    else:
        pairs = list(query)
    if not pairs:
        return ""
    sorted_pairs = sorted((str(key), str(value)) for key, value in pairs)
    return urlencode(sorted_pairs)


def body_sha256_hex(body_bytes: bytes | None) -> str:
    """Compute lowercase SHA-256 hex digest of exact request body bytes."""
    return hashlib.sha256(body_bytes or b"").hexdigest()


def canonical_request_string(
    method: str,
    path: str,
    query: str,
    body_sha256: str,
    headers: Mapping[str, str],
) -> str:
    """Build newline-delimited canonical request string covered by HMAC signature."""
    normalized_path = path if path.startswith("/") else f"/{path}"
    headers_lower = {key.lower(): value.strip() for key, value in headers.items()}
    lines = [
        method.upper(),
        normalized_path,
        query,
        body_sha256.lower(),
        *[f"{name}:{headers_lower.get(name, '')}" for name in CONTEXT_HEADER_NAMES],
    ]
    return "\n".join(lines)


def compute_signature(secret: str, canonical: str) -> str:
    """Compute hex HMAC-SHA256 signature for canonical request string."""
    return hmac.new(
        secret.encode("utf-8"),
        canonical.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def build_signed_headers(
    *,
    secret: str,
    method: str,
    path: str,
    query: Sequence[tuple[str, str]] | Mapping[str, str] | str | None = None,
    body_bytes: bytes = b"",
    runtime_owner_id: str,
    workspace_owner_id: str,
    tenant_id: str,
    workspace_id: str,
    actor_user_id: str,
    request_id: str,
    timestamp: int | None = None,
    tool_policy_json: str = "",
    bot_id: str = "",
    bot_memory_enabled: bool = True,
    extra_headers: Mapping[str, str] | None = None,
) -> dict[str, str]:
    """Assemble bearer auth, context identity headers, and HMAC signature."""
    ts = str(int(time.time()) if timestamp is None else timestamp)
    canonical_query = canonical_query_string(query)
    digest = body_sha256_hex(body_bytes)
    bot_memory = (
        ""
        if not bot_id
        else ("enabled" if bot_memory_enabled else "disabled")
    )
    signed_context = {
        "x-user-id": runtime_owner_id,
        "x-synapse-tenant-id": tenant_id,
        "x-synapse-workspace-id": workspace_id,
        "x-synapse-workspace-owner-id": workspace_owner_id,
        "x-synapse-actor-id": actor_user_id,
        "x-synapse-request-id": request_id,
        "x-synapse-timestamp": ts,
        "x-synapse-tool-policy": tool_policy_json,
        "x-synapse-bot-id": bot_id,
        "x-synapse-bot-memory": bot_memory,
    }
    canonical = canonical_request_string(
        method=method,
        path=path,
        query=canonical_query,
        body_sha256=digest,
        headers=signed_context,
    )
    signature = compute_signature(secret, canonical)
    headers: dict[str, str] = {
        "Authorization": f"Bearer {secret}",
        "X-User-ID": runtime_owner_id,
        "X-Synapse-Tenant-ID": tenant_id,
        "X-Tenant-ID": tenant_id,
        "X-Synapse-Workspace-ID": workspace_id,
        "X-Synapse-Workspace-Owner-ID": workspace_owner_id,
        "X-Synapse-Actor-ID": actor_user_id,
        "X-Synapse-Request-ID": request_id,
        "X-Synapse-Timestamp": ts,
        "X-Synapse-Tool-Policy": tool_policy_json,
        "X-Synapse-Bot-Id": bot_id,
        "X-Synapse-Bot-Memory": bot_memory,
        "X-Synapse-Signature": signature,
        "X-Request-ID": request_id,
    }
    if extra_headers:
        for key, value in extra_headers.items():
            headers[key] = value
    return headers
