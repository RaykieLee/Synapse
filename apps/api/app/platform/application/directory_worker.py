from __future__ import annotations

import hashlib
import threading
import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from sqlalchemy import update
from sqlmodel import Session, select

from app.core.clock import get_datetime_utc
from app.core.database import engine
from app.platform.application.directory_sync import (
    PREVIEW_TTL,
    build_preview_items,
    connection_fingerprint,
    deserialize_snapshot,
    persist_preview,
    serialize_snapshot,
)
from app.platform.application.external_provisioning import (
    provision_person,
    record_person_conflict,
)
from app.platform.core.authorization_models import Department, Post, UserPost
from app.platform.core.external_identity_contracts import (
    DEPARTMENT_PROFILE_FIELDS,
    DirectorySnapshot,
    ExternalDepartment,
    ExternalIdentityError,
    ExternalPerson,
)
from app.platform.core.external_identity_models import (
    DirectorySyncItem,
    DirectorySyncRun,
    ExternalDepartmentMembership,
    ExternalObjectBinding,
    ExternalPostMembership,
)
from app.platform.core.identity_models import SocialClient, User, UserSession
from app.platform.core.tenancy_models import Tenant, TenantMembership
from app.platform.infra.keycloak_directory import KeycloakAdminClient
from app.platform.tenant_uow import PlatformTenantUnitOfWork

_LEASE_SECONDS = 90
_HEARTBEAT_SECONDS = 15


@dataclass(frozen=True)
class _Claim:
    run_id: uuid.UUID
    tenant_id: uuid.UUID
    connection_id: uuid.UUID
    owner: str
    mode: str
    preview_id: uuid.UUID | None


def run_directory_worker_once() -> int:
    claim = _claim_next_run()
    if claim is None:
        return 0
    heartbeat_stop = threading.Event()
    heartbeat = threading.Thread(
        target=_heartbeat_loop,
        args=(claim, heartbeat_stop),
        daemon=True,
    )
    heartbeat.start()
    try:
        connection = _connection_snapshot(claim)
        if connection is None:
            _fail_claim(claim, "CONNECTION_NOT_FOUND", "Connection is unavailable")
            return 1
        if claim.mode == "apply":
            snapshot = _load_apply_snapshot(claim, connection)
            if snapshot is None:
                return 1
        else:
            client = KeycloakAdminClient(connection)
            try:
                snapshot = client.collect()
            finally:
                client.close()
        _persist_and_apply(claim, connection, snapshot)
    except ExternalIdentityError as exc:
        _fail_claim(claim, exc.code, exc.message)
    except Exception:
        _fail_claim(claim, "DIRECTORY_SYNC_FAILED", "Directory sync failed safely")
    finally:
        heartbeat_stop.set()
        heartbeat.join(timeout=2)
    return 1


def _claim_next_run() -> _Claim | None:
    owner = uuid.uuid4().hex
    now = get_datetime_utc()
    with Session(engine) as directory_session:
        tenant_ids = directory_session.exec(select(Tenant.id)).all()
    for tenant_id in tenant_ids:
        with Session(engine) as session, PlatformTenantUnitOfWork(session, tenant_id):
            run = session.exec(
                select(DirectorySyncRun)
                .where(
                    DirectorySyncRun.tenant_id == tenant_id,
                    (DirectorySyncRun.status == "pending")
                    | (
                        DirectorySyncRun.status.in_(("collecting", "applying"))
                        & (DirectorySyncRun.locked_until <= now)
                    ),
                )
                .order_by(DirectorySyncRun.created_at)
                .with_for_update(skip_locked=True)
                .limit(1)
            ).first()
            if run is None:
                continue
            run.status = "applying" if run.mode == "apply" else "collecting"
            run.stage = run.status
            run.lease_owner = owner
            run.locked_until = now + timedelta(seconds=_LEASE_SECONDS)
            run.heartbeat_at = now
            run.attempts += 1
            run.started_at = run.started_at or now
            session.add(run)
            session.commit()
            return _Claim(
                run_id=run.id,
                tenant_id=tenant_id,
                connection_id=run.connection_id,
                owner=owner,
                mode=run.mode,
                preview_id=run.preview_id,
            )
    return None


def _connection_snapshot(claim: _Claim) -> SocialClient | None:
    with Session(engine) as session, PlatformTenantUnitOfWork(session, claim.tenant_id):
        connection = session.exec(
            select(SocialClient).where(
                SocialClient.id == claim.connection_id,
                SocialClient.tenant_id == claim.tenant_id,
            )
        ).first()
        if connection is None:
            return None
        tenant = session.get(Tenant, claim.tenant_id)
        if (
            not connection.is_active
            or not connection.sync_enabled
            or connection.protocol != "oidc"
            or not tenant
            or not tenant.is_active
        ):
            raise ExternalIdentityError(
                "CONNECTION_DISABLED",
                "Directory connection or tenant is unavailable",
                status_code=409,
            )
        copied = SocialClient.model_validate(connection.model_dump())
        session.commit()
        return copied


def _load_apply_snapshot(
    claim: _Claim, connection: SocialClient
) -> DirectorySnapshot | None:
    with Session(engine) as session, PlatformTenantUnitOfWork(session, claim.tenant_id):
        run = _owned_run(session, claim)
        preview = session.exec(
            select(DirectorySyncRun).where(
                DirectorySyncRun.id == claim.preview_id,
                DirectorySyncRun.connection_id == claim.connection_id,
                DirectorySyncRun.tenant_id == claim.tenant_id,
                DirectorySyncRun.mode == "preview",
                DirectorySyncRun.status == "preview_ready",
            )
        ).first()
        if preview is None and claim.preview_id is not None:
            preview = session.exec(
                select(DirectorySyncRun).where(
                    DirectorySyncRun.id == claim.preview_id,
                    DirectorySyncRun.connection_id == claim.connection_id,
                    DirectorySyncRun.tenant_id == claim.tenant_id,
                    DirectorySyncRun.mode.in_(("apply", "scheduled")),
                    DirectorySyncRun.status.in_(("failed", "partial", "succeeded")),
                )
            ).first()
        now = get_datetime_utc()
        if (
            run is None
            or preview is None
            or not preview.snapshot_json.get("complete")
            or now - preview.created_at > PREVIEW_TTL
            or preview.snapshot_json.get("config_fingerprint")
            != connection_fingerprint(connection)
        ):
            if run is not None:
                _mark_failed(run, "PREVIEW_STALE", "Preview is unavailable or expired")
                session.commit()
            return None
        snapshot = deserialize_snapshot(preview.snapshot_json)
        run.snapshot_json = dict(preview.snapshot_json)
        session.add(run)
        session.commit()
        return snapshot


def _persist_and_apply(
    claim: _Claim, connection: SocialClient, snapshot: DirectorySnapshot
) -> None:
    with Session(engine) as session, PlatformTenantUnitOfWork(session, claim.tenant_id):
        run = _owned_run(session, claim)
        if run is None:
            return
        current_connection = session.get(SocialClient, claim.connection_id)
        if (
            current_connection is None
            or not current_connection.is_active
            or not current_connection.sync_enabled
            or connection_fingerprint(current_connection)
            != connection_fingerprint(connection)
        ):
            _mark_failed(
                run,
                "CONNECTION_CHANGED",
                "Connection changed while the directory was being collected",
            )
            session.commit()
            return
        if not snapshot.complete:
            _mark_failed(run, "SNAPSHOT_INCOMPLETE", "Directory snapshot is incomplete")
            session.commit()
            return
        if claim.mode == "apply":
            from sqlalchemy import delete

            session.exec(
                delete(DirectorySyncItem).where(DirectorySyncItem.run_id == run.id)
            )
        retry_objects = run.stats_json.get("retry_objects")
        if isinstance(retry_objects, list):
            snapshot = _filter_retry_snapshot(snapshot, retry_objects)
            run.snapshot_json = serialize_snapshot(snapshot)
            run.snapshot_json["complete"] = True
            run.snapshot_json["config_fingerprint"] = connection_fingerprint(connection)
        if claim.mode != "apply":
            persist_preview(session, run, connection, snapshot)
            if run.mode != "scheduled" or run.status == "failed":
                run.lease_owner = None
                run.locked_until = None
                session.add(run)
                session.commit()
                return
        else:
            items = build_preview_items(session, run, connection, snapshot)
            session.add_all(items)
        run.status = "applying"
        run.stage = "applying"
        session.add(run)
        session.flush()
        _apply_snapshot(session, run, connection, snapshot)
        if run.status == "succeeded":
            current_connection.last_sync_at = get_datetime_utc()
        current_connection.last_sync_status = run.status
        session.add(current_connection)
        session.commit()
    from app.core.cache import CacheNamespace, redis_cache

    redis_cache.bump_namespace(CacheNamespace.RBAC)


def _filter_retry_snapshot(
    snapshot: DirectorySnapshot,
    retry_objects: list[dict[str, Any]],
) -> DirectorySnapshot:
    targets = {
        (str(item.get("object_type")), str(item.get("external_id")))
        for item in retry_objects
        if isinstance(item, dict)
    }
    if not targets:
        raise ExternalIdentityError(
            "RETRY_TARGET_MISSING",
            "No failed objects were selected for retry",
            status_code=409,
        )
    departments_by_id = {row.external_id: row for row in snapshot.departments}
    posts_by_id = {
        post.external_id: post for person in snapshot.people for post in person.posts
    }
    selected_people: dict[str, ExternalPerson] = {}
    selected_departments: set[str] = set()
    selected_posts: set[str] = set()
    full_user_retries: set[str] = set()
    post_only_people: dict[str, set[str]] = {}
    for object_type, external_id in targets:
        if object_type == "user":
            person = next(
                (row for row in snapshot.people if row.external_id == external_id),
                None,
            )
            if person:
                selected_people[person.external_id] = person
                full_user_retries.add(person.external_id)
                selected_departments.update(person.department_ids)
                if person.primary_department_id:
                    selected_departments.add(person.primary_department_id)
                selected_posts.update(post.external_id for post in person.posts)
        elif object_type == "department" and external_id in departments_by_id:
            current = departments_by_id[external_id]
            while current.external_id not in selected_departments:
                selected_departments.add(current.external_id)
                if not current.parent_external_id:
                    break
                parent = departments_by_id.get(current.parent_external_id)
                if parent is None:
                    break
                current = parent
        elif object_type == "post" and external_id in posts_by_id:
            selected_posts.add(external_id)
            for person in snapshot.people:
                if any(post.external_id == external_id for post in person.posts):
                    selected_people[person.external_id] = person
                    post_only_people.setdefault(person.external_id, set()).add(
                        external_id
                    )
    for person in selected_people.values():
        if person.external_id not in full_user_retries:
            continue
        selected_departments.update(person.department_ids)
        if person.primary_department_id:
            selected_departments.add(person.primary_department_id)
        selected_posts.update(post.external_id for post in person.posts)
    for department_id in tuple(selected_departments):
        current = departments_by_id.get(department_id)
        visited_parents = set()
        while (
            current
            and current.parent_external_id
            and current.parent_external_id not in visited_parents
        ):
            visited_parents.add(current.parent_external_id)
            selected_departments.add(current.parent_external_id)
            current = departments_by_id.get(current.parent_external_id)
    departments = tuple(
        department
        for department in snapshot.departments
        if department.external_id in selected_departments
    )
    people = tuple(selected_people.values())
    retry_people: list[ExternalPerson] = []
    for person in people:
        if person.external_id in full_user_retries:
            retry_people.append(person)
            continue
        post_ids = post_only_people.get(person.external_id, set())
        retry_people.append(
            ExternalPerson(
                **{
                    **person.__dict__,
                    "primary_department_id": None,
                    "department_ids": (),
                    "posts": tuple(
                        post for post in person.posts if post.external_id in post_ids
                    ),
                }
            )
        )
    people = tuple(retry_people)
    issues = tuple(
        issue
        for issue in snapshot.issues
        if (issue.object_type, issue.external_id) in targets
        or (issue.object_type == "post" and issue.external_id in selected_posts)
    )
    if not departments and not people and not issues:
        raise ExternalIdentityError(
            "RETRY_TARGET_MISSING",
            "Failed objects are missing from the snapshot",
            status_code=409,
        )
    return DirectorySnapshot(
        departments=departments,
        people=people,
        issues=issues,
        complete=True,
    )


def _collect_run_item_map(
    session: Session, run: DirectorySyncRun
) -> dict[tuple[str, str], list[DirectorySyncItem]]:
    item_map: dict[tuple[str, str], list[DirectorySyncItem]] = {}
    for item in session.exec(
        select(DirectorySyncItem).where(
            DirectorySyncItem.run_id == run.id,
            DirectorySyncItem.tenant_id == run.tenant_id,
        )
    ).all():
        item_map.setdefault((item.object_type, item.external_id), []).append(item)
    return item_map


def _apply_department_items(
    session: Session,
    connection: SocialClient,
    snapshot: DirectorySnapshot,
    item_map: dict[tuple[str, str], list[DirectorySyncItem]],
) -> dict[str, uuid.UUID]:
    department_map: dict[str, uuid.UUID] = {}
    departments = {row.external_id: row for row in snapshot.departments}
    for department in snapshot.departments:
        item = _next_item(item_map, "department", department.external_id)
        try:
            with session.begin_nested():
                entity = _upsert_department(
                    session, connection, department, departments
                )
                department_map[department.external_id] = entity.id
                if item:
                    item.internal_id = entity.id
                    item.status = "applied"
                    item.action = "update" if item.before_json else "create"
                    session.add(item)
        except Exception:
            _item_failed(item, "DEPARTMENT_APPLY_FAILED")
    return department_map


def _apply_post_items(
    session: Session,
    connection: SocialClient,
    snapshot: DirectorySnapshot,
    item_map: dict[tuple[str, str], list[DirectorySyncItem]],
    conflicting_post_ids: set[str],
) -> None:
    all_posts = {
        post.external_id: post
        for person in snapshot.people
        if "KEYCLOAK_SOURCE_MISMATCH" not in person.issue_codes
        for post in person.posts
    }
    for external_post in all_posts.values():
        item = _next_item(item_map, "post", external_post.external_id)
        if external_post.external_id in conflicting_post_ids:
            _item_failed(item, "POST_NAME_CONFLICT")
            continue
        try:
            with session.begin_nested():
                post = _upsert_post(session, connection, external_post)
                if item:
                    item.internal_id = post.id
                    item.status = "applied"
                    session.add(item)
        except Exception:
            _item_failed(item, "POST_APPLY_FAILED")


def _find_person_sync_item(
    session: Session,
    run: DirectorySyncRun,
    item_map: dict[tuple[str, str], list[DirectorySyncItem]],
    person: ExternalPerson,
) -> DirectorySyncItem | None:
    person_item = _next_item(item_map, "user", person.external_id)
    if person_item is not None:
        return person_item
    return next(
        (
            item
            for item in session.exec(
                select(DirectorySyncItem).where(
                    DirectorySyncItem.run_id == run.id,
                    DirectorySyncItem.object_type == "user",
                    DirectorySyncItem.external_id == person.external_id,
                )
            ).all()
            if item.status == "failed"
        ),
        None,
    )


def _apply_person_items(
    session: Session,
    run: DirectorySyncRun,
    connection: SocialClient,
    snapshot: DirectorySnapshot,
    item_map: dict[tuple[str, str], list[DirectorySyncItem]],
    department_map: dict[str, uuid.UUID],
    conflicting_post_ids: set[str],
    retry_targets: set[tuple[str, str]],
) -> None:
    for person in snapshot.people:
        person_item = _find_person_sync_item(session, run, item_map, person)
        if not person.email:
            _item_skipped(person_item, "EMAIL_REQUIRED")
            continue
        if "KEYCLOAK_SOURCE_MISMATCH" in person.issue_codes:
            _item_skipped(person_item, "SOURCE_NOT_ALLOWED")
            continue
        try:
            with session.begin_nested():
                result = provision_person(
                    session,
                    connection,
                    person,
                    allow_create=True,
                    login=False,
                )
                if result.user is None:
                    _item_skipped(person_item, "USER_NOT_PROVISIONED")
                    continue
                user = result.user
                binding = result.binding
                if result.created and binding:
                    binding.metadata_json = {
                        **binding.metadata_json,
                        "membership_managed": True,
                    }
                    session.add(binding)
                if person_item:
                    person_item.internal_id = user.id
                    person_item.status = "applied"
                    session.add(person_item)
                full_person_apply = (
                    not retry_targets or ("user", person.external_id) in retry_targets
                )
                if full_person_apply and binding and binding.source_managed:
                    _apply_person_departments(
                        session,
                        connection,
                        user,
                        person,
                        department_map,
                        reconcile=True,
                    )
                if "KEYCLOAK_POST_ARRAY_MISMATCH" not in person.issue_codes:
                    _apply_person_posts(
                        session,
                        connection,
                        user,
                        person,
                        item_map,
                        conflicting_post_ids,
                        reconcile=full_person_apply,
                    )
                else:
                    _item_failed(person_item, "POST_ARRAY_MISMATCH")
                if not person.enabled:
                    _disable_source_sessions(session, connection, user)
                    if binding and binding.metadata_json.get("membership_managed"):
                        _disable_owned_membership(session, connection, user)
        except ExternalIdentityError as exc:
            _item_failed(person_item, exc.code)
            if exc.code in {"EMAIL_CONFLICT", "IDENTITY_CONFLICT"}:
                with session.begin_nested():
                    record_person_conflict(session, connection, person, exc.code)
        except Exception:
            _item_failed(person_item, "USER_APPLY_FAILED")


def _finalize_apply_run(session: Session, run: DirectorySyncRun) -> None:
    item_statuses = session.exec(
        select(DirectorySyncItem.status).where(
            DirectorySyncItem.run_id == run.id,
            DirectorySyncItem.tenant_id == run.tenant_id,
        )
    ).all()
    applied = sum(status == "applied" for status in item_statuses)
    failed = sum(status == "failed" for status in item_statuses)
    skipped = sum(status == "skipped" for status in item_statuses)
    run.stats_json = {
        "objects": len(item_statuses),
        "applied": applied,
        "failed": failed,
        "skipped": skipped,
    }
    run.status = "succeeded" if failed == 0 else "partial"
    run.stage = "completed"
    run.completed_at = get_datetime_utc()
    run.lease_owner = None
    run.locked_until = None
    session.add(run)


def _apply_snapshot(
    session: Session,
    run: DirectorySyncRun,
    connection: SocialClient,
    snapshot: DirectorySnapshot,
) -> None:
    conflicting_post_ids = {
        issue.external_id
        for issue in snapshot.issues
        if issue.object_type == "post" and issue.code == "KEYCLOAK_POST_NAME_CONFLICT"
    }
    retry_targets = {
        (str(item.get("object_type")), str(item.get("external_id")))
        for item in run.stats_json.get("retry_objects", [])
        if isinstance(item, dict)
    }
    item_map = _collect_run_item_map(session, run)
    department_map = _apply_department_items(session, connection, snapshot, item_map)
    _apply_post_items(session, connection, snapshot, item_map, conflicting_post_ids)
    _apply_person_items(
        session,
        run,
        connection,
        snapshot,
        item_map,
        department_map,
        conflicting_post_ids,
        retry_targets,
    )
    _finalize_apply_run(session, run)


def _upsert_department(
    session: Session,
    connection: SocialClient,
    department: ExternalDepartment,
    department_snapshot: dict[str, ExternalDepartment],
) -> Department:
    binding = _get_binding(session, connection, "department", department.external_id)
    local_disabled = bool(
        binding and binding.metadata_json.get("local_disabled") is True
    )
    desired_active = department.enabled and not local_disabled
    entity = _bound_entity(session, Department, binding, connection.tenant_id)
    if entity is None:
        parent = department_snapshot.get(department.parent_external_id or "")
        parent_binding = (
            _get_binding(session, connection, "department", parent.external_id)
            if parent
            else None
        )
        parent_entity = _bound_entity(
            session, Department, parent_binding, connection.tenant_id
        )
        if department.parent_external_id and parent_entity is None:
            raise ExternalIdentityError(
                "DEPARTMENT_PARENT_UNAVAILABLE",
                "Parent department has not been applied",
            )
        code = _external_code(connection.id, department.external_id)
        entity = Department(
            tenant_id=connection.tenant_id,
            name=department.name[:100],
            code=code,
            parent_id=parent_entity.id if parent_entity else None,
            sort=department.sort,
            is_active=desired_active,
        )
        session.add(entity)
        session.flush()
        binding = binding or _new_binding(
            connection, "department", department.external_id
        )
    else:
        entity.name = department.name[:100]
        entity.sort = department.sort
        entity.is_active = desired_active
        parent = department_snapshot.get(department.parent_external_id or "")
        parent_binding = (
            _get_binding(session, connection, "department", parent.external_id)
            if parent
            else None
        )
        parent_entity = _bound_entity(
            session, Department, parent_binding, connection.tenant_id
        )
        if department.parent_external_id and parent_entity is None:
            raise ExternalIdentityError(
                "DEPARTMENT_PARENT_UNAVAILABLE",
                "Parent department has not been applied",
            )
        entity.parent_id = parent_entity.id if parent_entity else None
        session.add(entity)
    binding.internal_id = entity.id
    binding.display_name = department.name[:255]
    binding.metadata_json = {
        **(binding.metadata_json or {}),
        "source_profile": {
            key: value
            for key, value in department.source_profile.items()
            if key in DEPARTMENT_PROFILE_FIELDS and isinstance(value, str)
        },
    }
    binding.external_enabled = department.enabled
    binding.status = "linked"
    binding.reason_code = None
    binding.last_seen_at = get_datetime_utc()
    binding.updated_at = get_datetime_utc()
    session.add(binding)
    return entity


def _upsert_post(
    session: Session, connection: SocialClient, external_post: Any
) -> Post:
    binding = _get_binding(session, connection, "post", external_post.external_id)
    local_disabled = bool(
        binding and binding.metadata_json.get("local_disabled") is True
    )
    post = _bound_entity(session, Post, binding, connection.tenant_id)
    if post is None:
        post = Post(
            tenant_id=connection.tenant_id,
            name=external_post.name[:100],
            code=_external_code(connection.id, external_post.external_id),
            is_active=not local_disabled,
        )
        session.add(post)
        session.flush()
        binding = binding or _new_binding(connection, "post", external_post.external_id)
    else:
        post.name = external_post.name[:100]
        post.is_active = not local_disabled
        session.add(post)
    binding.internal_id = post.id
    binding.display_name = external_post.name[:255]
    binding.external_enabled = True
    binding.status = "linked"
    binding.last_seen_at = get_datetime_utc()
    binding.updated_at = get_datetime_utc()
    session.add(binding)
    return post


def _apply_person_departments(
    session: Session,
    connection: SocialClient,
    user: User,
    person: ExternalPerson,
    department_map: dict[str, uuid.UUID],
    *,
    reconcile: bool,
) -> None:
    membership = session.exec(
        select(TenantMembership).where(
            TenantMembership.user_id == user.id,
            TenantMembership.tenant_id == connection.tenant_id,
        )
    ).first()
    if membership is None:
        return
    primary_id = department_map.get(person.primary_department_id or "")
    membership.department_id = primary_id
    session.add(membership)
    department_ids = set(person.department_ids)
    if person.primary_department_id:
        department_ids.add(person.primary_department_id)
    if reconcile:
        current_rows = session.exec(
            select(ExternalDepartmentMembership).where(
                ExternalDepartmentMembership.connection_id == connection.id,
                ExternalDepartmentMembership.tenant_id == connection.tenant_id,
                ExternalDepartmentMembership.user_id == user.id,
            )
        ).all()
        for current_row in current_rows:
            source_external_ids = session.exec(
                select(ExternalObjectBinding.external_id).where(
                    ExternalObjectBinding.connection_id == connection.id,
                    ExternalObjectBinding.tenant_id == connection.tenant_id,
                    ExternalObjectBinding.object_type == "department",
                    ExternalObjectBinding.internal_id == current_row.department_id,
                )
            ).all()
            if source_external_ids and not set(source_external_ids).intersection(
                department_ids
            ):
                session.delete(current_row)
    for external_department_id in department_ids:
        department_id = department_map.get(external_department_id)
        if department_id is None:
            continue
        row = session.get(
            ExternalDepartmentMembership,
            (connection.id, user.id, department_id),
        )
        if row is None:
            row = ExternalDepartmentMembership(
                connection_id=connection.id,
                user_id=user.id,
                department_id=department_id,
                tenant_id=connection.tenant_id,
            )
        row.is_primary = external_department_id == person.primary_department_id
        session.add(row)


def _apply_person_posts(
    session: Session,
    connection: SocialClient,
    user: User,
    person: ExternalPerson,
    item_map: dict[tuple[str, str], list[DirectorySyncItem]],
    conflicting_post_ids: set[str],
    *,
    reconcile: bool,
) -> None:
    current_external_ids = {post.external_id for post in person.posts}
    if reconcile:
        current_rows = session.exec(
            select(ExternalPostMembership).where(
                ExternalPostMembership.connection_id == connection.id,
                ExternalPostMembership.tenant_id == connection.tenant_id,
                ExternalPostMembership.user_id == user.id,
            )
        ).all()
        for current_row in current_rows:
            source_external_ids = session.exec(
                select(ExternalObjectBinding.external_id).where(
                    ExternalObjectBinding.connection_id == connection.id,
                    ExternalObjectBinding.tenant_id == connection.tenant_id,
                    ExternalObjectBinding.object_type == "post",
                    ExternalObjectBinding.internal_id == current_row.post_id,
                )
            ).all()
            if not source_external_ids or set(source_external_ids).intersection(
                current_external_ids
            ):
                continue
            session.delete(current_row)
            if current_row.owns_link:
                other_source = session.exec(
                    select(ExternalPostMembership.connection_id).where(
                        ExternalPostMembership.tenant_id == connection.tenant_id,
                        ExternalPostMembership.user_id == user.id,
                        ExternalPostMembership.post_id == current_row.post_id,
                        ExternalPostMembership.connection_id != connection.id,
                    )
                ).first()
                if other_source is None:
                    user_post = session.get(
                        UserPost,
                        (user.id, current_row.post_id, connection.tenant_id),
                    )
                    if user_post is not None:
                        session.delete(user_post)
    for external_post in person.posts:
        item = _next_item(item_map, "post", external_post.external_id)
        if external_post.external_id in conflicting_post_ids:
            _item_failed(item, "POST_NAME_CONFLICT")
            continue
        post = _upsert_post(session, connection, external_post)
        user_post = session.get(UserPost, (user.id, post.id, connection.tenant_id))
        owns_link = user_post is None
        if owns_link:
            user_post = UserPost(
                user_id=user.id,
                post_id=post.id,
                tenant_id=connection.tenant_id,
            )
            session.add(user_post)
        post_membership = session.get(
            ExternalPostMembership, (connection.id, user.id, post.id)
        )
        if post_membership is None:
            post_membership = ExternalPostMembership(
                connection_id=connection.id,
                user_id=user.id,
                post_id=post.id,
                tenant_id=connection.tenant_id,
                owns_link=owns_link,
            )
        session.add(post_membership)
        if item:
            item.internal_id = post.id
            item.status = "applied"
            session.add(item)


def _disable_source_sessions(
    session: Session, connection: SocialClient, user: User
) -> None:
    now = get_datetime_utc()
    sessions = session.exec(
        select(UserSession).where(
            UserSession.user_id == user.id,
            UserSession.tenant_id == connection.tenant_id,
            UserSession.identity_connection_id == connection.id,
            UserSession.revoked_at.is_(None),
        )
    ).all()
    for user_session in sessions:
        user_session.revoked_at = now
        session.add(user_session)


def _disable_owned_membership(
    session: Session, connection: SocialClient, user: User
) -> None:
    other_source = session.exec(
        select(ExternalObjectBinding.id).where(
            ExternalObjectBinding.tenant_id == connection.tenant_id,
            ExternalObjectBinding.object_type == "user",
            ExternalObjectBinding.internal_id == user.id,
            ExternalObjectBinding.connection_id != connection.id,
            ExternalObjectBinding.external_enabled,
            ExternalObjectBinding.status == "linked",
        )
    ).first()
    if other_source is not None:
        return
    membership = session.exec(
        select(TenantMembership).where(
            TenantMembership.user_id == user.id,
            TenantMembership.tenant_id == connection.tenant_id,
        )
    ).first()
    if membership:
        membership.is_active = False
        session.add(membership)
        from app.platform.bootstrap_rbac import revoke_user_workspace_memberships

        revoke_user_workspace_memberships(
            session=session, tenant_id=connection.tenant_id, user_id=user.id
        )


def _get_binding(
    session: Session,
    connection: SocialClient,
    object_type: str,
    external_id: str,
) -> ExternalObjectBinding | None:
    return session.exec(
        select(ExternalObjectBinding).where(
            ExternalObjectBinding.tenant_id == connection.tenant_id,
            ExternalObjectBinding.connection_id == connection.id,
            ExternalObjectBinding.object_type == object_type,
            ExternalObjectBinding.external_id == external_id,
        )
    ).first()


def _bound_entity(
    session: Session,
    model: type[Any],
    binding: ExternalObjectBinding | None,
    tenant_id: uuid.UUID,
) -> Any | None:
    if binding is None or binding.internal_id is None:
        return None
    return session.exec(
        select(model).where(
            model.id == binding.internal_id,
            model.tenant_id == tenant_id,
        )
    ).first()


def _new_binding(
    connection: SocialClient, object_type: str, external_id: str
) -> ExternalObjectBinding:
    return ExternalObjectBinding(
        tenant_id=connection.tenant_id,
        connection_id=connection.id,
        object_type=object_type,
        external_id=external_id,
    )


def _external_code(connection_id: uuid.UUID, external_id: str) -> str:
    digest = hashlib.sha256(external_id.encode()).hexdigest()[:24]
    return f"ext-{connection_id.hex[:12]}-{digest}"


def _next_item(
    item_map: dict[tuple[str, str], list[DirectorySyncItem]],
    object_type: str,
    external_id: str,
) -> DirectorySyncItem | None:
    rows = item_map.get((object_type, external_id), [])
    while rows:
        row = rows.pop(0)
        if row.status == "pending":
            return row
    return None


def _item_failed(item: DirectorySyncItem | None, code: str) -> None:
    if item:
        item.status = "failed"
        item.reason_code = code
        item.message = "Object could not be applied"


def _item_skipped(item: DirectorySyncItem | None, code: str) -> None:
    if item:
        item.status = "skipped"
        item.reason_code = code
        item.message = "Object was not applied"


def _owned_run(session: Session, claim: _Claim) -> DirectorySyncRun | None:
    return session.exec(
        select(DirectorySyncRun)
        .where(
            DirectorySyncRun.id == claim.run_id,
            DirectorySyncRun.tenant_id == claim.tenant_id,
            DirectorySyncRun.lease_owner == claim.owner,
        )
        .with_for_update()
    ).first()


def _mark_failed(run: DirectorySyncRun, code: str, message: str) -> None:
    run.status = "failed"
    run.stage = "failed"
    run.error_code = code
    run.error_message = message
    run.completed_at = get_datetime_utc()
    run.lease_owner = None
    run.locked_until = None


def _fail_claim(claim: _Claim, code: str, message: str) -> None:
    with Session(engine) as session, PlatformTenantUnitOfWork(session, claim.tenant_id):
        run = _owned_run(session, claim)
        if run is None:
            return
        _mark_failed(run, code, message)
        session.add(run)
        session.commit()


def _heartbeat_loop(claim: _Claim, stop: threading.Event) -> None:
    while not stop.wait(_HEARTBEAT_SECONDS):
        now = get_datetime_utc()
        with (
            Session(engine) as session,
            PlatformTenantUnitOfWork(session, claim.tenant_id),
        ):
            result = session.exec(
                update(DirectorySyncRun)
                .where(
                    DirectorySyncRun.id == claim.run_id,
                    DirectorySyncRun.tenant_id == claim.tenant_id,
                    DirectorySyncRun.lease_owner == claim.owner,
                )
                .values(
                    heartbeat_at=now,
                    locked_until=now + timedelta(seconds=_LEASE_SECONDS),
                )
            )
            session.commit()
            if result.rowcount != 1:
                return
