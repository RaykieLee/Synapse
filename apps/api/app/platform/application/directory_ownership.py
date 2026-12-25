import uuid
from collections.abc import Mapping
from typing import Any

from sqlmodel import Session, select

from app.platform.core.external_identity_contracts import ExternalIdentityError
from app.platform.core.external_identity_models import (
    ExternalObjectBinding,
    ExternalPostMembership,
)

MANAGED_FIELDS = {
    "user": {"email", "full_name", "mobile", "department_id"},
    "department": {"name", "code", "parent_id", "sort"},
    "post": {"name", "code", "sort"},
}


def managed_bindings(
    session: Session,
    tenant_id: uuid.UUID,
    object_type: str,
    internal_id: uuid.UUID,
) -> list[ExternalObjectBinding]:
    return list(
        session.exec(
            select(ExternalObjectBinding).where(
                ExternalObjectBinding.tenant_id == tenant_id,
                ExternalObjectBinding.object_type == object_type,
                ExternalObjectBinding.internal_id == internal_id,
                ExternalObjectBinding.source_managed.is_(True),
            ),
        ).all(),
    )


def ensure_directory_fields_writable(
    session: Session,
    tenant_id: uuid.UUID,
    object_type: str,
    internal_id: uuid.UUID,
    updates: Mapping[str, Any],
    current: Mapping[str, Any],
) -> None:
    changed = {
        field
        for field in MANAGED_FIELDS.get(object_type, set())
        if field in updates and updates[field] != current.get(field)
    }
    if changed and managed_bindings(session, tenant_id, object_type, internal_id):
        raise ExternalIdentityError(
            "DIRECTORY_FIELD_MANAGED",
            "These fields are managed by the external directory: "
            + ", ".join(sorted(changed)),
            status_code=409,
        )


def ensure_directory_object_not_managed(
    session: Session,
    tenant_id: uuid.UUID,
    object_type: str,
    internal_id: uuid.UUID,
) -> None:
    if managed_bindings(session, tenant_id, object_type, internal_id):
        raise ExternalIdentityError(
            "DIRECTORY_OBJECT_MANAGED",
            "Manage this record through its external directory connection.",
            status_code=409,
        )


def record_directory_local_state(
    session: Session,
    tenant_id: uuid.UUID,
    object_type: str,
    internal_id: uuid.UUID,
    updates: Mapping[str, Any],
) -> None:
    if "is_active" not in updates:
        return
    for binding in managed_bindings(session, tenant_id, object_type, internal_id):
        binding.metadata_json = {
            **binding.metadata_json,
            "local_disabled": updates["is_active"] is False,
        }
        session.add(binding)


def ensure_external_posts_retained(
    session: Session,
    tenant_id: uuid.UUID,
    user_id: uuid.UUID,
    post_ids: set[uuid.UUID],
) -> None:
    managed_post_ids = set(
        session.exec(
            select(ExternalPostMembership.post_id).where(
                ExternalPostMembership.tenant_id == tenant_id,
                ExternalPostMembership.user_id == user_id,
            ),
        ).all(),
    )
    if managed_post_ids - post_ids:
        raise ExternalIdentityError(
            "DIRECTORY_FIELD_MANAGED",
            "External directory post assignments must be managed through their connection.",
            status_code=409,
        )
