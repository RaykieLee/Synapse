from __future__ import annotations

import hashlib
import json
import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.core.clock import get_datetime_utc
from app.platform.core.external_identity_contracts import (
    DEPARTMENT_PROFILE_FIELDS,
    PERSON_PROFILE_FIELDS,
    DirectorySnapshot,
    ExternalPerson,
)
from app.platform.core.external_identity_models import (
    DirectorySyncItem,
    DirectorySyncRun,
    ExternalObjectBinding,
)
from app.platform.core.identity_models import EnterpriseOidcIdentity, SocialClient, User
from app.platform.public_api import get_sensitive_value_protector
from app.platform.tenant_uow import PlatformTenantUnitOfWork

PREVIEW_TTL = timedelta(minutes=30)
ACTIVE_RUN_STATUSES = ("pending", "collecting", "applying")


def enqueue_directory_sync(
    session: Session,
    connection: SocialClient,
    *,
    mode: str,
    preview_id: uuid.UUID | None = None,
    idempotency_key: str | None = None,
    initiated_by: uuid.UUID | None = None,
) -> DirectorySyncRun:
    now = get_datetime_utc()
    if mode not in {"preview", "apply"}:
        raise ValueError("Unsupported directory sync mode")
    if not connection.is_active or not connection.sync_enabled:
        raise DirectorySyncRequestError(
            "CONNECTION_DISABLED", "Directory sync is not enabled", 409
        )
    if mode == "preview" and preview_id is not None:
        raise DirectorySyncRequestError(
            "PREVIEW_REFERENCE_INVALID", "Preview mode cannot reference a preview", 422
        )
    if mode == "apply":
        if preview_id is None:
            raise DirectorySyncRequestError(
                "PREVIEW_REQUIRED", "Apply requires a preview", 422
            )
        preview = session.exec(
            select(DirectorySyncRun).where(
                DirectorySyncRun.id == preview_id,
                DirectorySyncRun.tenant_id == connection.tenant_id,
                DirectorySyncRun.connection_id == connection.id,
                DirectorySyncRun.mode == "preview",
                DirectorySyncRun.status == "preview_ready",
            )
        ).first()
        if preview is None:
            raise DirectorySyncRequestError(
                "PREVIEW_NOT_APPLICABLE", "Preview is unavailable", 409
            )
        if not preview.snapshot_json.get("complete"):
            raise DirectorySyncRequestError(
                "PREVIEW_INCOMPLETE", "Preview snapshot is incomplete", 409
            )
        if now - preview.created_at > PREVIEW_TTL:
            raise DirectorySyncRequestError(
                "PREVIEW_EXPIRED", "Preview has expired", 409
            )
        if preview.snapshot_json.get("config_fingerprint") != connection_fingerprint(
            connection
        ):
            raise DirectorySyncRequestError(
                "PREVIEW_STALE", "Connection changed after this preview", 409
            )
    if idempotency_key:
        existing = session.exec(
            select(DirectorySyncRun).where(
                DirectorySyncRun.connection_id == connection.id,
                DirectorySyncRun.tenant_id == connection.tenant_id,
                DirectorySyncRun.idempotency_key == idempotency_key,
            )
        ).first()
        if existing:
            if existing.mode != mode or existing.preview_id != preview_id:
                raise DirectorySyncRequestError(
                    "IDEMPOTENCY_KEY_REUSED",
                    "Idempotency key belongs to a different sync request",
                    409,
                )
            return existing
    active = session.exec(
        select(DirectorySyncRun).where(
            DirectorySyncRun.connection_id == connection.id,
            DirectorySyncRun.tenant_id == connection.tenant_id,
            DirectorySyncRun.status.in_(ACTIVE_RUN_STATUSES),
        )
    ).first()
    if active:
        raise DirectorySyncRequestError(
            "SYNC_ALREADY_RUNNING", "A sync run is already active", 409
        )
    run = DirectorySyncRun(
        tenant_id=connection.tenant_id,
        connection_id=connection.id,
        mode=mode,
        status="pending",
        stage="queued",
        preview_id=preview_id,
        initiated_by=initiated_by,
        idempotency_key=idempotency_key,
    )
    return _insert_run(session, connection, run)


def enqueue_directory_retry(
    session: Session,
    connection: SocialClient,
    source_run: DirectorySyncRun,
    *,
    failed_items: list[DirectorySyncItem],
    idempotency_key: str | None = None,
    initiated_by: uuid.UUID | None = None,
) -> DirectorySyncRun:
    now = get_datetime_utc()
    if not connection.is_active or not connection.sync_enabled:
        raise DirectorySyncRequestError(
            "CONNECTION_DISABLED", "Directory sync is not enabled", 409
        )
    if (
        source_run.tenant_id != connection.tenant_id
        or source_run.connection_id != connection.id
    ):
        raise DirectorySyncRequestError(
            "RETRY_SOURCE_INVALID", "Run is unavailable", 404
        )
    if source_run.status not in {"failed", "partial"}:
        raise DirectorySyncRequestError(
            "RETRY_NOT_APPLICABLE", "Run has no failed objects to retry", 409
        )
    source_snapshot = source_run.snapshot_json
    if not source_snapshot.get("complete"):
        raise DirectorySyncRequestError(
            "RETRY_SNAPSHOT_UNAVAILABLE", "Run has no complete snapshot", 409
        )
    if now - source_run.created_at > PREVIEW_TTL:
        raise DirectorySyncRequestError("PREVIEW_EXPIRED", "Snapshot has expired", 409)
    if source_snapshot.get("config_fingerprint") != connection_fingerprint(connection):
        raise DirectorySyncRequestError(
            "PREVIEW_STALE", "Connection changed after this snapshot", 409
        )
    retry_objects = sorted(
        {
            (item.object_type, item.external_id)
            for item in failed_items
            if item.status == "failed"
            and _snapshot_contains(source_snapshot, item.object_type, item.external_id)
        }
    )
    if not retry_objects:
        raise DirectorySyncRequestError(
            "RETRY_NOT_APPLICABLE", "Run has no failed objects to retry", 409
        )
    if idempotency_key:
        existing = session.exec(
            select(DirectorySyncRun).where(
                DirectorySyncRun.connection_id == connection.id,
                DirectorySyncRun.tenant_id == connection.tenant_id,
                DirectorySyncRun.idempotency_key == idempotency_key,
            )
        ).first()
        if existing:
            if (
                existing.mode != "apply"
                or existing.preview_id != (source_run.preview_id or source_run.id)
                or existing.stats_json.get("retry_objects")
                != [
                    {"object_type": object_type, "external_id": external_id}
                    for object_type, external_id in retry_objects
                ]
            ):
                raise DirectorySyncRequestError(
                    "IDEMPOTENCY_KEY_REUSED",
                    "Idempotency key belongs to a different sync request",
                    409,
                )
            return existing
    active = session.exec(
        select(DirectorySyncRun).where(
            DirectorySyncRun.connection_id == connection.id,
            DirectorySyncRun.tenant_id == connection.tenant_id,
            DirectorySyncRun.status.in_(ACTIVE_RUN_STATUSES),
        )
    ).first()
    if active:
        raise DirectorySyncRequestError(
            "SYNC_ALREADY_RUNNING", "A sync run is already active", 409
        )
    run = DirectorySyncRun(
        tenant_id=connection.tenant_id,
        connection_id=connection.id,
        mode="apply",
        status="pending",
        stage="queued",
        preview_id=source_run.preview_id or source_run.id,
        initiated_by=initiated_by,
        idempotency_key=idempotency_key,
        stats_json={
            "retry_objects": [
                {"object_type": object_type, "external_id": external_id}
                for object_type, external_id in retry_objects
            ]
        },
    )
    return _insert_run(session, connection, run)


def _insert_run(
    session: Session,
    connection: SocialClient,
    run: DirectorySyncRun,
) -> DirectorySyncRun:
    try:
        with session.begin_nested():
            session.add(run)
            session.flush()
    except IntegrityError:
        if run.idempotency_key:
            existing = session.exec(
                select(DirectorySyncRun).where(
                    DirectorySyncRun.connection_id == connection.id,
                    DirectorySyncRun.tenant_id == connection.tenant_id,
                    DirectorySyncRun.idempotency_key == run.idempotency_key,
                )
            ).first()
            if existing:
                if not _same_run_request(existing, run):
                    raise DirectorySyncRequestError(
                        "IDEMPOTENCY_KEY_REUSED",
                        "Idempotency key belongs to a different sync request",
                        409,
                    ) from None
                return existing
        active = session.exec(
            select(DirectorySyncRun).where(
                DirectorySyncRun.connection_id == connection.id,
                DirectorySyncRun.tenant_id == connection.tenant_id,
                DirectorySyncRun.status.in_(ACTIVE_RUN_STATUSES),
            )
        ).first()
        if active:
            raise DirectorySyncRequestError(
                "SYNC_ALREADY_RUNNING", "A sync run is already active", 409
            ) from None
        raise DirectorySyncRequestError(
            "SYNC_CONFLICT", "Directory sync request could not be queued", 409
        ) from None
    return run


def _same_run_request(existing: DirectorySyncRun, candidate: DirectorySyncRun) -> bool:
    return (
        existing.mode == candidate.mode
        and existing.preview_id == candidate.preview_id
        and existing.stats_json.get("retry_objects")
        == candidate.stats_json.get("retry_objects")
    )


def schedule_directory_sync(session: Session, tenant_id: uuid.UUID) -> int:
    with PlatformTenantUnitOfWork(session, tenant_id):
        now = get_datetime_utc()
        scheduled = 0
        connections = session.exec(
            select(SocialClient).where(
                SocialClient.tenant_id == tenant_id,
                SocialClient.is_active,
                SocialClient.sync_enabled,
                SocialClient.sync_schedule_enabled,
                SocialClient.protocol == "oidc",
            )
        ).all()
        for connection in connections:
            interval = max(60, connection.sync_interval_seconds)
            bucket = int(now.timestamp() // interval)
            key = f"schedule:{bucket}"
            existing = session.exec(
                select(DirectorySyncRun.id).where(
                    DirectorySyncRun.tenant_id == tenant_id,
                    DirectorySyncRun.connection_id == connection.id,
                    DirectorySyncRun.idempotency_key == key,
                )
            ).first()
            if existing:
                continue
            active = session.exec(
                select(DirectorySyncRun.id).where(
                    DirectorySyncRun.tenant_id == tenant_id,
                    DirectorySyncRun.connection_id == connection.id,
                    DirectorySyncRun.status.in_(ACTIVE_RUN_STATUSES),
                )
            ).first()
            if active:
                continue
            run = DirectorySyncRun(
                tenant_id=tenant_id,
                connection_id=connection.id,
                mode="scheduled",
                status="pending",
                stage="queued",
                idempotency_key=key,
            )
            try:
                with session.begin_nested():
                    session.add(run)
                    session.flush()
            except IntegrityError:
                continue
            scheduled += 1
        session.commit()
        return scheduled


def persist_preview(
    session: Session,
    run: DirectorySyncRun,
    connection: SocialClient,
    snapshot: DirectorySnapshot,
) -> None:
    if not snapshot.complete:
        run.status = "failed"
        run.stage = "failed"
        run.error_code = "SNAPSHOT_INCOMPLETE"
        run.error_message = "Keycloak snapshot was incomplete"
        run.completed_at = get_datetime_utc()
        run.lease_owner = None
        run.locked_until = None
        return
    run.snapshot_json = serialize_snapshot(snapshot)
    run.snapshot_json["complete"] = True
    run.snapshot_json["config_fingerprint"] = connection_fingerprint(connection)
    items = build_preview_items(session, run, connection, snapshot)
    session.add_all(items)
    counts: dict[str, int] = {}
    for item in items:
        counts[item.status] = counts.get(item.status, 0) + 1
    run.stats_json = {
        "objects": len(items),
        **counts,
        "created": sum(
            item.action == "create" and item.status == "pending" for item in items
        ),
        "updated": sum(
            item.action == "update" and item.status == "pending" for item in items
        ),
        "disabled": sum(item.action == "disable" for item in items),
        "conflicts": sum(
            item.reason_code
            in {"EMAIL_CONFLICT", "IDENTITY_CONFLICT", "POST_NAME_CONFLICT"}
            for item in items
        ),
    }
    run.status = "preview_ready"
    run.stage = "preview_ready"
    run.completed_at = get_datetime_utc()


def serialize_snapshot(snapshot: DirectorySnapshot) -> dict[str, Any]:
    return {
        "departments": [
            {
                "external_id": row.external_id,
                "remote_id": row.remote_id,
                "name": row.name,
                "parent_external_id": row.parent_external_id,
                "sort": row.sort,
                "enabled": row.enabled,
                "source_profile": {
                    key: value
                    for key, value in row.source_profile.items()
                    if key in DEPARTMENT_PROFILE_FIELDS and isinstance(value, str)
                },
            }
            for row in snapshot.departments
        ],
        "people": [serialize_person(row) for row in snapshot.people],
        "issues": [
            {
                "object_type": row.object_type,
                "external_id": row.external_id,
                "code": row.code,
                "message": row.message,
            }
            for row in snapshot.issues
        ],
        "complete": snapshot.complete,
    }


def serialize_person(person: ExternalPerson) -> dict[str, Any]:
    return {
        "external_id": person.external_id,
        "subject": person.subject,
        "email": person.email,
        "display_name": person.display_name,
        "username": person.username,
        "user_no": person.user_no,
        "enabled": person.enabled,
        "source": person.source,
        "primary_department_id": person.primary_department_id,
        "department_ids": list(person.department_ids),
        "posts": [
            {"external_id": post.external_id, "name": post.name}
            for post in person.posts
        ],
        "issue_codes": list(person.issue_codes),
        "mobile": person.mobile,
        "source_profile": {
            key: value
            for key, value in person.source_profile.items()
            if key in PERSON_PROFILE_FIELDS and isinstance(value, str)
        },
    }


def _snapshot_contains(
    snapshot: dict[str, Any], object_type: str, external_id: str
) -> bool:
    if object_type == "department":
        return any(
            row.get("external_id") == external_id
            for row in snapshot.get("departments", [])
        )
    for person in snapshot.get("people", []):
        if object_type == "user" and person.get("external_id") == external_id:
            return True
        if object_type == "post" and any(
            post.get("external_id") == external_id for post in person.get("posts", [])
        ):
            return True
    return False


def deserialize_snapshot(value: dict[str, Any]) -> DirectorySnapshot:
    from app.platform.core.external_identity_contracts import (
        DirectoryIssue,
        ExternalDepartment,
        ExternalPost,
    )

    return DirectorySnapshot(
        departments=tuple(
            ExternalDepartment(**row) for row in value.get("departments", [])
        ),
        people=tuple(
            ExternalPerson(
                **{
                    **row,
                    "department_ids": tuple(row.get("department_ids", ())),
                    "posts": tuple(
                        ExternalPost(**post) for post in row.get("posts", ())
                    ),
                    "issue_codes": tuple(row.get("issue_codes", ())),
                }
            )
            for row in value.get("people", [])
        ),
        issues=tuple(DirectoryIssue(**row) for row in value.get("issues", [])),
        complete=bool(value.get("complete")),
    )


def build_preview_items(
    session: Session,
    run: DirectorySyncRun,
    connection: SocialClient,
    snapshot: DirectorySnapshot,
) -> list[DirectorySyncItem]:
    bindings = session.exec(
        select(ExternalObjectBinding).where(
            ExternalObjectBinding.tenant_id == connection.tenant_id,
            ExternalObjectBinding.connection_id == connection.id,
        )
    ).all()
    binding_map = {(row.object_type, row.external_id): row for row in bindings}
    emails = {person.email for person in snapshot.people if person.email}
    existing_users = (
        {
            user.email: user.id
            for user in session.exec(select(User).where(User.email.in_(emails))).all()
        }
        if emails
        else {}
    )
    verified_identities = {
        identity.subject: identity.user_id
        for identity in session.exec(
            select(EnterpriseOidcIdentity).where(
                EnterpriseOidcIdentity.issuer == connection.issuer
            )
        ).all()
    }
    known_department_ids = {
        department.external_id for department in snapshot.departments
    }
    conflicting_post_ids = {
        issue.external_id
        for issue in snapshot.issues
        if issue.object_type == "post" and issue.code == "KEYCLOAK_POST_NAME_CONFLICT"
    }
    items: list[DirectorySyncItem] = []
    seen_posts: set[str] = set()
    for department in snapshot.departments:
        binding = binding_map.get(("department", department.external_id))
        items.append(
            _preview_item(
                run,
                object_type="department",
                external_id=department.external_id,
                display_name=department.name,
                binding=binding,
                after={
                    "name": department.name,
                    "parent_external_id": department.parent_external_id,
                },
            )
        )
    for person in snapshot.people:
        binding = binding_map.get(("user", person.external_id))
        issues = set(person.issue_codes)
        if not person.email:
            action, status, reason = "skip", "skipped", "EMAIL_REQUIRED"
        elif "KEYCLOAK_SOURCE_MISMATCH" in issues:
            action, status, reason = "skip", "skipped", "SOURCE_NOT_ALLOWED"
        elif "KEYCLOAK_POST_ARRAY_MISMATCH" in issues:
            action, status, reason = "review", "failed", "POST_ARRAY_MISMATCH"
        elif person.email in existing_users and existing_users[person.email] not in {
            binding.internal_id if binding else None,
            verified_identities.get(person.subject),
        }:
            action, status, reason = "review", "failed", "EMAIL_CONFLICT"
        elif binding and binding.reason_code == "MANUALLY_UNBOUND":
            action, status, reason = "review", "failed", "IDENTITY_UNLINKED"
        elif not person.enabled:
            action, status, reason = "disable", "pending", None
        else:
            action, status, reason = _action(binding), "pending", None
        unknown_primary_department = bool(
            person.primary_department_id
            and person.primary_department_id not in known_department_ids
        )
        items.append(
            _preview_item(
                run,
                object_type="user",
                external_id=person.external_id,
                display_name=person.display_name,
                binding=binding,
                after={
                    "email": person.email,
                    "enabled": person.enabled,
                    "user_no": person.user_no,
                    "department_ids": list(person.department_ids),
                    "posts": [post.external_id for post in person.posts],
                },
                action=action,
                status=status,
                reason_code=reason
                or (
                    "PRIMARY_DEPARTMENT_UNKNOWN" if unknown_primary_department else None
                ),
            )
        )
        for post in person.posts:
            if "KEYCLOAK_SOURCE_MISMATCH" in issues:
                continue
            if post.external_id in seen_posts:
                continue
            seen_posts.add(post.external_id)
            post_binding = binding_map.get(("post", post.external_id))
            conflicted = post.external_id in conflicting_post_ids
            items.append(
                _preview_item(
                    run,
                    object_type="post",
                    external_id=post.external_id,
                    display_name=post.name,
                    binding=post_binding,
                    after={"name": post.name},
                    action="review" if conflicted else None,
                    status="failed" if conflicted else None,
                    reason_code="POST_NAME_CONFLICT" if conflicted else None,
                )
            )
    person_issue_keys = {
        ("user", person.external_id, code)
        for person in snapshot.people
        for code in person.issue_codes
    }
    for issue in snapshot.issues:
        if (issue.object_type, issue.external_id, issue.code) in person_issue_keys:
            continue
        if issue.code == "KEYCLOAK_POST_NAME_CONFLICT":
            continue
        items.append(
            DirectorySyncItem(
                tenant_id=run.tenant_id,
                run_id=run.id,
                object_type=issue.object_type,
                external_id=issue.external_id,
                action="review",
                status="failed",
                reason_code=issue.code,
                message=issue.message,
            )
        )
    return items


def _preview_item(
    run: DirectorySyncRun,
    *,
    object_type: str,
    external_id: str,
    display_name: str | None,
    binding: ExternalObjectBinding | None,
    after: dict[str, Any],
    action: str | None = None,
    status: str | None = None,
    reason_code: str | None = None,
) -> DirectorySyncItem:
    action = action or _action(binding)
    return DirectorySyncItem(
        tenant_id=run.tenant_id,
        run_id=run.id,
        object_type=object_type,
        external_id=external_id,
        display_name=display_name,
        internal_id=binding.internal_id if binding else None,
        action=action,
        status=status or "pending",
        reason_code=reason_code,
        before_json={"status": binding.status} if binding else {},
        after_json=after,
    )


def _action(binding: ExternalObjectBinding | None) -> str:
    return "update" if binding and binding.internal_id else "create"


def connection_fingerprint(connection: SocialClient) -> str:
    secret = connection.sync_client_secret
    if connection.sync_use_login_credentials:
        secret = connection.client_secret
    secret_fingerprint = ""
    if secret:
        try:
            secret = get_sensitive_value_protector().decrypt(secret)
        except Exception:
            pass
        secret_fingerprint = get_sensitive_value_protector().fingerprint(secret)
    value = {
        "issuer": connection.issuer,
        "client_id": connection.client_id,
        "sync_client_id": connection.sync_client_id,
        "sync_use_login_credentials": connection.sync_use_login_credentials,
        "secret_fingerprint": secret_fingerprint,
        "required_source": connection.required_source,
        "claim_mapping": connection.claim_mapping,
    }
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, default=str).encode()
    ).hexdigest()


class DirectorySyncRequestError(Exception):
    def __init__(self, code: str, message: str, status_code: int) -> None:
        self.code = code
        self.message = message
        self.status_code = status_code
        super().__init__(message)
