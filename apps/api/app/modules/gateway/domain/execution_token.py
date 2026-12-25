"""Short-lived workspace-scoped execution tokens issued by Model Gateway."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
import uuid
from dataclasses import dataclass

EXECUTION_TOKEN_PREFIX = "syn_exec_v1."
DEFAULT_EXECUTION_TOKEN_TTL_SECONDS = 300
MIN_EXECUTION_TOKEN_TTL_SECONDS = 30
MAX_EXECUTION_TOKEN_TTL_SECONDS = 900


class ExecutionTokenError(ValueError):
    """Raised when a short-lived execution token is malformed, expired, or forged."""


@dataclass(frozen=True, slots=True)
class ExecutionTokenClaims:
    jti: str
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    key_id: uuid.UUID
    key_hash: str
    actor_user_id: uuid.UUID
    iat: int
    exp: int


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(f"{segment}{padding}".encode("ascii"))


def _sign_segment(secret: str, encoded_payload: str) -> str:
    if not secret:
        raise ExecutionTokenError("Gateway internal secret is not configured")
    return hmac.new(
        secret.encode("utf-8"),
        f"{EXECUTION_TOKEN_PREFIX}{encoded_payload}".encode(),
        hashlib.sha256,
    ).hexdigest()


def issue_execution_token(
    *,
    secret: str,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    key_id: uuid.UUID,
    key_hash: str,
    actor_user_id: uuid.UUID,
    ttl_seconds: int = DEFAULT_EXECUTION_TOKEN_TTL_SECONDS,
    now: int | None = None,
) -> tuple[str, int]:
    """Mint a signed short-lived execution token returning (token, expires_at)."""
    if (
        ttl_seconds < MIN_EXECUTION_TOKEN_TTL_SECONDS
        or ttl_seconds > MAX_EXECUTION_TOKEN_TTL_SECONDS
    ):
        raise ExecutionTokenError("Execution token TTL out of allowed range")
    issued_at = int(time.time()) if now is None else now
    expires_at = issued_at + ttl_seconds
    payload = {
        "v": 1,
        "jti": uuid.uuid4().hex,
        "t": str(tenant_id),
        "w": str(workspace_id),
        "k": str(key_id),
        "kh": key_hash,
        "u": str(actor_user_id),
        "iat": issued_at,
        "exp": expires_at,
    }
    raw_json = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    encoded = _b64url_encode(raw_json)
    sig = _sign_segment(secret, encoded)
    return f"{EXECUTION_TOKEN_PREFIX}{encoded}.{sig}", expires_at


def verify_execution_token(
    token: str,
    *,
    secret: str,
    now: int | None = None,
) -> ExecutionTokenClaims:
    """Verify HMAC signature, format, and expiry of a short-lived execution token."""
    cleaned = token.strip()
    if not cleaned.startswith(EXECUTION_TOKEN_PREFIX):
        raise ExecutionTokenError("Invalid execution token prefix")
    body = cleaned[len(EXECUTION_TOKEN_PREFIX) :]
    if "." not in body:
        raise ExecutionTokenError("Malformed execution token")
    encoded_payload, supplied_sig = body.rsplit(".", 1)
    if not encoded_payload or not supplied_sig:
        raise ExecutionTokenError("Malformed execution token")

    expected_sig = _sign_segment(secret, encoded_payload)
    if not hmac.compare_digest(
        supplied_sig.lower().encode("ascii"),
        expected_sig.lower().encode("ascii"),
    ):
        raise ExecutionTokenError("Invalid execution token signature")

    try:
        decoded = _b64url_decode(encoded_payload)
        payload = json.loads(decoded)
    except Exception as exc:
        raise ExecutionTokenError("Invalid execution token payload") from exc

    if not isinstance(payload, dict) or payload.get("v") != 1:
        raise ExecutionTokenError("Unsupported execution token version")

    try:
        tenant_id = uuid.UUID(str(payload["t"]))
        workspace_id = uuid.UUID(str(payload["w"]))
        key_id = uuid.UUID(str(payload["k"]))
        actor_user_id = uuid.UUID(str(payload["u"]))
        key_hash = str(payload["kh"])
        jti = str(payload["jti"])
        iat = int(payload["iat"])
        exp = int(payload["exp"])
    except Exception as exc:
        raise ExecutionTokenError("Invalid execution token claims") from exc

    current_ts = int(time.time()) if now is None else now
    if exp < current_ts or iat > current_ts + 30:
        raise ExecutionTokenError("Execution token expired")

    if not key_hash or not jti:
        raise ExecutionTokenError("Incomplete execution token claims")

    return ExecutionTokenClaims(
        jti=jti,
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        key_id=key_id,
        key_hash=key_hash,
        actor_user_id=actor_user_id,
        iat=iat,
        exp=exp,
    )
