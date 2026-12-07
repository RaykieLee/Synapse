import re
import uuid
from typing import Any
from urllib.parse import urlsplit

from fastapi import HTTPException
from sqlmodel import Session, select

from app.core.mfa import decrypt_secret, encrypt_secret
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import (
    SocialClient,
    SocialClientCreate,
    SocialClientPublic,
    SocialClientUpdate,
)

SECRET_MASK = "******"


def validate_connection_configuration(values: dict[str, Any]) -> None:
    if values.get("protocol") != "oidc":
        return
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", values.get("code") or ""):
        raise HTTPException(
            status_code=422,
            detail="OIDC code must contain letters, numbers, underscores or hyphens",
        )
    if "openid" not in (values.get("scopes") or "").split():
        raise HTTPException(status_code=422, detail="OIDC scopes must include openid")
    for field in ("issuer", "discovery_url", "redirect_uri", "frontend_login_url"):
        value = values.get(field)
        if not value:
            if field == "issuer":
                raise HTTPException(status_code=422, detail="OIDC issuer is required")
            continue
        parsed = urlsplit(value)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.netloc
            or parsed.username
            or parsed.password
            or parsed.fragment
        ):
            raise HTTPException(status_code=422, detail=f"Invalid OIDC {field}")
    if (
        not values.get("sync_use_login_credentials", True)
        and values.get("sync_enabled")
        and not all((values.get("sync_client_id"), values.get("sync_client_secret")))
    ):
        raise HTTPException(
            status_code=422, detail="Directory credentials are required"
        )


def mask_connection(connection: SocialClient) -> SocialClientPublic:
    result = SocialClientPublic.model_validate(connection)
    if result.client_secret:
        result.client_secret = SECRET_MASK
    if result.sync_client_secret:
        result.sync_client_secret = SECRET_MASK
    return result


def ensure_connection_unique(
    *,
    session: Session,
    tenant_id: uuid.UUID,
    connection: SocialClientCreate | SocialClientUpdate,
    exclude_id: uuid.UUID | None = None,
) -> None:
    protocol = getattr(connection, "protocol", None) or "social"
    social_type = getattr(connection, "social_type", None)
    user_type = getattr(connection, "user_type", None)
    code = getattr(connection, "code", None)

    if protocol.lower() == "oidc":
        if not code or not code.strip():
            raise HTTPException(
                status_code=422, detail="OIDC connection code is required"
            )
        query = select(SocialClient).where(
            SocialClient.protocol == "oidc",
            SocialClient.code == code.strip(),
        )
    else:
        if not social_type or not user_type:
            return
        query = select(SocialClient).where(
            SocialClient.tenant_id == tenant_id,
            SocialClient.protocol != "oidc",
            SocialClient.social_type == social_type,
            SocialClient.user_type == user_type,
        )
    if exclude_id:
        query = query.where(SocialClient.id != exclude_id)
    if session.exec(query).first():
        detail = (
            "OIDC connection code already exists"
            if protocol.lower() == "oidc"
            else "Social client for this platform and user type already exists"
        )
        raise HTTPException(status_code=409, detail=detail)


def prepare_connection_create(
    *, session: Session, tenant_id: uuid.UUID, data: SocialClientCreate
) -> SocialClient:
    ensure_connection_unique(
        session=session,
        tenant_id=tenant_id,
        connection=data,
    )
    values = data.model_dump()
    values.pop("last_sync_at", None)
    values.pop("last_sync_status", None)
    values["protocol"] = (values.get("protocol") or "social").lower()
    validate_connection_configuration(values)
    for field in ("client_secret", "sync_client_secret"):
        if values.get(field):
            values[field] = encrypt_secret(values[field])
    if values["protocol"] == "oidc":
        values["code"] = values["code"].strip()
        values["issuer"] = (values.get("issuer") or "").strip()
        if not values["issuer"]:
            raise HTTPException(status_code=422, detail="OIDC issuer is required")
        if values.get("login_enabled") and not values.get("client_secret"):
            raise HTTPException(
                status_code=422, detail="OIDC client secret is required"
            )
    values["tenant_id"] = tenant_id
    return SocialClient(**values)


def apply_connection_update(
    *,
    session: Session,
    tenant_id: uuid.UUID,
    connection: SocialClient,
    data: SocialClientUpdate,
) -> SocialClient:
    values = data.model_dump(exclude_unset=True)
    values.pop("current_password", None)
    if "protocol" in values and values["protocol"] is not None:
        values["protocol"] = values["protocol"].lower()
    for field in ("client_secret", "sync_client_secret"):
        secret = values.get(field)
        if secret is None or secret == SECRET_MASK or secret == "":
            values.pop(field, None)
        else:
            values[field] = encrypt_secret(secret)

    next_connection = SocialClientUpdate.model_validate(
        {**connection.model_dump(), **values}
    )
    validate_connection_configuration({**connection.model_dump(), **values})
    ensure_connection_unique(
        session=session,
        tenant_id=tenant_id,
        connection=next_connection,
        exclude_id=connection.id,
    )
    if next_connection.protocol != connection.protocol:
        existing_binding = session.exec(
            select(ExternalObjectBinding.id).where(
                ExternalObjectBinding.connection_id == connection.id
            )
        ).first()
        if existing_binding:
            raise HTTPException(
                status_code=409,
                detail="Connection protocol cannot change while directory records exist",
            )
    if (next_connection.protocol or "").lower() == "oidc":
        issuer_changed = next_connection.issuer != connection.issuer
        code_changed = next_connection.code != connection.code
        if (
            issuer_changed
            or code_changed
            or next_connection.protocol != connection.protocol
        ):
            existing_identity = session.exec(
                select(ExternalObjectBinding).where(
                    ExternalObjectBinding.connection_id == connection.id,
                )
            ).first()
            if existing_identity:
                raise HTTPException(
                    status_code=409,
                    detail="OIDC issuer or code cannot change while identities are linked",
                )
        if next_connection.code:
            values["code"] = next_connection.code.strip()
        if next_connection.issuer:
            values["issuer"] = next_connection.issuer.strip()
        if next_connection.login_enabled and not (
            values.get("client_secret") or connection.client_secret
        ):
            raise HTTPException(
                status_code=422, detail="OIDC client secret is required"
            )
    connection.sqlmodel_update(values)
    return connection


def get_connection_secret(connection: SocialClient, field: str) -> str | None:
    value = getattr(connection, field)
    if not value:
        return None
    return decrypt_secret(value)
