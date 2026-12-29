"""HMAC-SHA256 verification and request-scoped Synapse identity context."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import time
import uuid
from collections.abc import Mapping, Sequence
from contextvars import ContextVar
from dataclasses import dataclass, field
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
_HEX64_PATTERN = re.compile(r"^[0-9a-f]{64}$")
_VALID_POLICY_ACTIONS = frozenset({"allow", "ask", "deny"})


@dataclass(frozen=True, slots=True)
class SynapseRequestContext:
    """Verified Synapse identity envelope propagated only during the active request."""

    runtime_owner_id: str
    tenant_id: str
    workspace_id: str
    workspace_owner_id: str
    actor_user_id: str
    request_id: str
    timestamp: int
    tool_policy: dict[str, str] = field(default_factory=dict)
    bot_id: str = ""
    bot_memory_enabled: bool = True


SYNAPSE_CONTEXT: ContextVar[SynapseRequestContext | None] = ContextVar(
    "synapse_request_context", default=None
)


def get_current_synapse_context() -> SynapseRequestContext | None:
    """Return active verified request context, or None outside a signed request."""
    return SYNAPSE_CONTEXT.get()


class SignatureVerificationError(Exception):
    """Raised when an internal request fails authentication or HMAC verification."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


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


def verify_signed_request(
    *,
    secret: str,
    method: str,
    path: str,
    query: Sequence[tuple[str, str]] | Mapping[str, str] | str | None,
    body_bytes: bytes,
    headers: Mapping[str, str],
    now: int | None = None,
    max_skew_seconds: int = 60,
) -> SynapseRequestContext:
    """Verify bearer token, scoped IDs, timestamp skew, and HMAC-SHA256 signature."""
    headers_lower = {key.lower(): value.strip() for key, value in headers.items()}

    supplied_auth = headers_lower.get("authorization", "")
    expected_auth = f"Bearer {secret}"
    if not hmac.compare_digest(
        supplied_auth.encode("utf-8"), expected_auth.encode("utf-8")
    ):
        raise SignatureVerificationError(401, "Unauthorized")

    runtime_owner_id = headers_lower.get("x-user-id", "")
    workspace_owner_id = headers_lower.get("x-synapse-workspace-owner-id", "")
    if not _HEX64_PATTERN.fullmatch(runtime_owner_id):
        raise SignatureVerificationError(403, "Invalid scoped identity")
    if not _HEX64_PATTERN.fullmatch(workspace_owner_id):
        raise SignatureVerificationError(403, "Invalid workspace owner identity")

    tenant_id = headers_lower.get("x-synapse-tenant-id", "")
    workspace_id = headers_lower.get("x-synapse-workspace-id", "")
    actor_user_id = headers_lower.get("x-synapse-actor-id", "")
    request_id = headers_lower.get("x-synapse-request-id", "")
    if not all((tenant_id, workspace_id, actor_user_id, request_id)):
        raise SignatureVerificationError(403, "Missing Synapse identity context")
    if headers_lower.get("x-tenant-id", tenant_id) != tenant_id:
        raise SignatureVerificationError(
            403, "Tenant header does not match signed scope"
        )

    raw_ts = headers_lower.get("x-synapse-timestamp", "")
    try:
        timestamp = int(raw_ts)
    except ValueError as exc:
        raise SignatureVerificationError(401, "Invalid request timestamp") from exc

    current_ts = int(time.time()) if now is None else now
    if abs(current_ts - timestamp) > max_skew_seconds:
        raise SignatureVerificationError(401, "Expired request timestamp")

    supplied_sig = headers_lower.get("x-synapse-signature", "")
    if not supplied_sig:
        raise SignatureVerificationError(401, "Missing request signature")

    canonical = canonical_request_string(
        method=method,
        path=path,
        query=canonical_query_string(query),
        body_sha256=body_sha256_hex(body_bytes),
        headers=headers_lower,
    )
    expected_sig = compute_signature(secret, canonical)
    if not hmac.compare_digest(
        supplied_sig.lower().encode("utf-8"),
        expected_sig.lower().encode("utf-8"),
    ):
        raise SignatureVerificationError(401, "Invalid request signature")

    tool_policy: dict[str, str] = {}
    raw_policy = headers_lower.get("x-synapse-tool-policy", "")
    if raw_policy:
        try:
            parsed_policy = json.loads(raw_policy)
        except ValueError as exc:
            raise SignatureVerificationError(
                403, "Invalid Synapse tool policy header"
            ) from exc
        if (
            not isinstance(parsed_policy, dict)
            or parsed_policy.get("v") != 1
            or not isinstance(parsed_policy.get("rules"), dict)
        ):
            raise SignatureVerificationError(403, "Invalid Synapse tool policy header")
        normalized_rules: dict[str, str] = {}
        for key, value in parsed_policy["rules"].items():
            if (
                not isinstance(key, str)
                or not isinstance(value, str)
                or not key.strip()
                or value.strip().lower() not in _VALID_POLICY_ACTIONS
            ):
                raise SignatureVerificationError(
                    403, "Invalid Synapse tool policy rule"
                )
            normalized_rules[key.strip().lower()] = value.strip().lower()
        tool_policy = normalized_rules

    raw_bot_id = headers_lower.get("x-synapse-bot-id", "")
    bot_id = ""
    if raw_bot_id:
        try:
            bot_id = str(uuid.UUID(raw_bot_id))
        except ValueError as exc:
            raise SignatureVerificationError(403, "Invalid Synapse bot identity") from exc
    raw_bot_memory = headers_lower.get("x-synapse-bot-memory", "")
    if raw_bot_memory not in {"", "enabled", "disabled"}:
        raise SignatureVerificationError(403, "Invalid Synapse bot memory scope")
    if not raw_bot_id and raw_bot_memory:
        raise SignatureVerificationError(403, "Unexpected Synapse bot memory scope")
    bot_memory_enabled = raw_bot_memory != "disabled"

    return SynapseRequestContext(
        runtime_owner_id=runtime_owner_id,
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        workspace_owner_id=workspace_owner_id,
        actor_user_id=actor_user_id,
        request_id=request_id,
        timestamp=timestamp,
        tool_policy=tool_policy,
        bot_id=bot_id,
        bot_memory_enabled=bot_memory_enabled,
    )
