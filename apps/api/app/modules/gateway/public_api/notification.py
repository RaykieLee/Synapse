"""Server-side, per-workspace credentials for constrained notification rewriting."""

import hmac
from uuid import uuid4

import httpx
from sqlalchemy import text

from app.core.config import settings
from app.modules.gateway.domain.crypto import hash_api_key
from app.modules.gateway.infrastructure.database import gateway_tenant_session
from app.modules.gateway.infrastructure.models import ApiKey
from app.modules.gateway.public_api.chat import openai_gateway_url, scoped_key_headers

GROUP = "notification-rewrite"
RPM = 6


def credential(tenant, workspace):
    material = f"synapse/notification/v1/{tenant}/{workspace}".encode()
    raw = (
        "synapse_" + hmac.digest(settings.SECRET_KEY.encode(), material, "sha256").hex()
    )
    hashed = hash_api_key(raw)
    with gateway_tenant_session(tenant) as db:
        db.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key,0))"),
            {"key": hashed},
        )
        key = (
            db.query(ApiKey).filter_by(tenant_id=tenant, key_hash=hashed).one_or_none()
        )
        if key is None:
            key = ApiKey(
                tenant_id=tenant,
                workspace_id=workspace,
                name="Notification rewrite",
                key_prefix="syn-notify",
                key_hash=hashed,
                allowed_groups=[GROUP],
                rate_limit_rpm=RPM,
                token_quota_monthly=1_000_000,
                enabled=True,
            )
            db.add(key)
            db.commit()
        if (
            key.token_quota_monthly is None
            or not key.enabled
            or key.workspace_id != workspace
            or key.allowed_groups != [GROUP]
            or not 0 < key.rate_limit_rpm <= RPM
        ):
            raise PermissionError("invalid notification grant")
    return raw


async def rewrite(tenant, workspace, messages):
    headers = scoped_key_headers(tenant, workspace, uuid4())
    headers["Authorization"] = "Bearer " + credential(tenant, workspace)
    async with httpx.AsyncClient(timeout=6, trust_env=False) as client:
        response = await client.post(
            openai_gateway_url() + "/chat/completions",
            headers=headers,
            json={
                "messages": messages,
                "model": GROUP,
                "stream": False,
                "max_tokens": 512,
            },
        )
        response.raise_for_status()
        result = response.json()
        content = result["choices"][0]["message"]["content"]
        if not isinstance(content, str):
            raise ValueError("expected text")
        return content
