import uuid
from contextlib import contextmanager
from datetime import timedelta

import pytest
from sqlalchemy import func
from sqlmodel import Session, select

from app.core.clock import get_datetime_utc
from app.core.database import engine
from app.core.tenancy_constants import DEFAULT_TENANT_ID
from app.platform.application.directory_sync import build_preview_items, persist_preview
from app.platform.application.directory_worker import _apply_snapshot
from app.platform.application.external_accounts import (
    bind_external_account,
    unbind_external_account,
)
from app.platform.application.external_provisioning import provision_person
from app.platform.core.authorization_models import Department, Post, UserPost
from app.platform.core.external_identity_contracts import (
    DirectorySnapshot,
    ExternalDepartment,
    ExternalIdentityError,
    ExternalPerson,
    ExternalPost,
)
from app.platform.core.external_identity_models import (
    DirectorySyncRun,
    ExternalDepartmentMembership,
    ExternalObjectBinding,
)
from app.platform.core.identity_models import (
    EnterpriseOidcIdentity,
    SocialClient,
    User,
    UserSession,
)
from app.platform.core.tenancy_models import TenantMembership
from app.platform.core.workspace_models import WorkspaceMembership
from app.platform.tenant_uow import PlatformTenantUnitOfWork


@contextmanager
def identity_session():
    with (
        Session(engine) as session,
        PlatformTenantUnitOfWork(session, DEFAULT_TENANT_ID),
    ):
        try:
            yield session
        finally:
            session.rollback()


def connection_for(session: Session, issuer: str | None = None) -> SocialClient:
    connection = SocialClient(
        tenant_id=DEFAULT_TENANT_ID,
        code=f"flow-{uuid.uuid4().hex}",
        name="Identity flow test",
        protocol="oidc",
        social_type="keycloak",
        client_id="flow-client",
        issuer=issuer or f"https://issuer.example.com/{uuid.uuid4().hex}",
        required_source="OA",
        login_enabled=True,
        auto_provision=True,
        sync_enabled=True,
    )
    session.add(connection)
    session.flush()
    return connection


def person_for(subject: str | None = None, **overrides) -> ExternalPerson:
    subject = subject or uuid.uuid4().hex
    return ExternalPerson(
        **{
            "external_id": subject,
            "subject": subject,
            "email": f"identity-{uuid.uuid4().hex}@example.com",
            "display_name": "Test person",
            "source": "OA",
            **overrides,
        }
    )


def test_jit_and_sync_share_identity_without_workspace_or_password_access(
    db: Session,
) -> None:
    assert db is not None
    with identity_session() as session:
        connection = connection_for(session)
        person = person_for()
        first = provision_person(
            session, connection, person, allow_create=True, login=True
        )
        second = provision_person(session, connection, person, allow_create=True)
        assert first.created is True
        assert second.created is False
        assert first.user.id == second.user.id
        assert first.identity.id == second.identity.id
        assert first.user.password_login_enabled is False
        assert first.user.is_superuser is False
        assert (
            session.exec(
                select(WorkspaceMembership).where(
                    WorkspaceMembership.user_id == first.user.id
                )
            ).first()
            is None
        )
        assert (
            session.exec(
                select(func.count())
                .select_from(EnterpriseOidcIdentity)
                .where(
                    EnterpriseOidcIdentity.issuer == connection.issuer,
                    EnterpriseOidcIdentity.subject == person.subject,
                )
            ).one()
            == 1
        )


def test_subject_and_employee_number_do_not_merge_different_issuers(
    db: Session,
) -> None:
    assert db is not None
    with identity_session() as session:
        first = provision_person(
            session,
            connection_for(session),
            person_for("same-subject", user_no="001"),
            allow_create=True,
        )
        second = provision_person(
            session,
            connection_for(session),
            person_for("same-subject", user_no="001"),
            allow_create=True,
        )
        assert first.user.id != second.user.id
        assert first.identity.provider != second.identity.provider


def test_email_conflict_never_automatically_takes_over_existing_account(
    db: Session,
) -> None:
    assert db is not None
    with identity_session() as session:
        person = person_for()
        existing = User(
            email=person.email, hashed_password="unused-test-hash", is_active=True
        )
        session.add(existing)
        session.flush()
        with pytest.raises(ExternalIdentityError) as captured:
            provision_person(
                session, connection_for(session), person, allow_create=True
            )
        assert captured.value.code == "EMAIL_CONFLICT"
        assert (
            session.exec(
                select(EnterpriseOidcIdentity).where(
                    EnterpriseOidcIdentity.user_id == existing.id
                )
            ).first()
            is None
        )


def test_snapshot_preview_then_apply_is_idempotent_and_keeps_secondary_departments(
    db: Session,
) -> None:
    assert db is not None
    with identity_session() as session:
        connection = connection_for(session)
        person = person_for(
            primary_department_id="D1",
            department_ids=("D1", "D2"),
            posts=(ExternalPost("P1", "Engineer"), ExternalPost("P2", "Engineer")),
        )
        snapshot = DirectorySnapshot(
            departments=(
                ExternalDepartment("D1", "root", "Head office"),
                ExternalDepartment("D2", "child", "Engineering", "D1"),
            ),
            people=(person, person_for(email=None)),
        )
        preview = DirectorySyncRun(
            tenant_id=connection.tenant_id, connection_id=connection.id, mode="preview"
        )
        session.add(preview)
        session.flush()
        users_before = session.exec(select(func.count()).select_from(User)).one()
        persist_preview(session, preview, connection, snapshot)
        session.flush()
        assert (
            session.exec(select(func.count()).select_from(User)).one() == users_before
        )
        for iteration in range(2):
            run = DirectorySyncRun(
                tenant_id=connection.tenant_id,
                connection_id=connection.id,
                mode="apply",
            )
            session.add(run)
            session.flush()
            session.add_all(build_preview_items(session, run, connection, snapshot))
            session.flush()
            _apply_snapshot(session, run, connection, snapshot)
            session.flush()
            assert run.status == "succeeded"
            assert run.stats_json["skipped"] == 1
            assert (
                session.exec(select(func.count()).select_from(User)).one()
                == users_before + 1
            )
            assert iteration in (0, 1)
        source_bindings = session.exec(
            select(ExternalObjectBinding).where(
                ExternalObjectBinding.connection_id == connection.id
            )
        ).all()
        user_binding = next(
            binding for binding in source_bindings if binding.object_type == "user"
        )
        department_links = session.exec(
            select(ExternalDepartmentMembership).where(
                ExternalDepartmentMembership.user_id == user_binding.internal_id
            )
        ).all()
        assert len(department_links) == 2
        assert sum(link.is_primary for link in department_links) == 1
        assert (
            session.exec(
                select(func.count()).select_from(Post).where(Post.name == "Engineer")
            ).one()
            == 2
        )
        assert (
            session.exec(
                select(func.count())
                .select_from(UserPost)
                .where(UserPost.user_id == user_binding.internal_id)
            ).one()
            == 2
        )


def test_external_disable_revokes_only_source_sessions_and_preserves_manual_disable(
    db: Session,
) -> None:
    assert db is not None
    with identity_session() as session:
        connection = connection_for(session)
        person = person_for()
        result = provision_person(session, connection, person, allow_create=True)
        external_session = UserSession(
            user_id=result.user.id,
            tenant_id=connection.tenant_id,
            token_jti=uuid.uuid4().hex,
            identity_connection_id=connection.id,
            external_identity_id=result.identity.id,
            expires_at=get_datetime_utc() + timedelta(hours=1),
        )
        other_session = UserSession(
            user_id=result.user.id,
            tenant_id=connection.tenant_id,
            token_jti=uuid.uuid4().hex,
            expires_at=get_datetime_utc() + timedelta(hours=1),
        )
        session.add_all([external_session, other_session])
        session.flush()
        provision_person(
            session,
            connection,
            ExternalPerson(**{**person.__dict__, "enabled": False}),
            allow_create=True,
        )
        assert external_session.revoked_at is not None
        assert other_session.revoked_at is None
        assert result.user.is_active is True
        membership = session.get(
            TenantMembership, (result.user.id, connection.tenant_id)
        )
        membership.is_active = False
        session.add(membership)
        session.flush()
        with pytest.raises(ExternalIdentityError):
            provision_person(session, connection, person, allow_create=True, login=True)
        assert membership.is_active is False


def test_local_department_disable_is_not_overwritten(db: Session) -> None:
    assert db is not None
    with identity_session() as session:
        connection = connection_for(session)
        snapshot = DirectorySnapshot(
            departments=(ExternalDepartment("D1", "root", "Head office"),)
        )
        for disabled in (False, True):
            run = DirectorySyncRun(
                tenant_id=connection.tenant_id,
                connection_id=connection.id,
                mode="apply",
            )
            session.add(run)
            session.flush()
            session.add_all(build_preview_items(session, run, connection, snapshot))
            session.flush()
            _apply_snapshot(session, run, connection, snapshot)
            binding = session.exec(
                select(ExternalObjectBinding).where(
                    ExternalObjectBinding.connection_id == connection.id,
                    ExternalObjectBinding.object_type == "department",
                )
            ).one()
            department = session.get(Department, binding.internal_id)
            if not disabled:
                department.is_active = False
                binding.metadata_json = {"local_disabled": True}
                session.add_all([department, binding])
                session.flush()
            else:
                assert department.is_active is False


def test_explicit_unlink_is_not_undone_by_sync_and_can_be_rebound(db: Session) -> None:
    assert db is not None
    with identity_session() as session:
        connection = connection_for(session)
        person = person_for()
        result = provision_person(session, connection, person, allow_create=True)
        binding_id, user_id = result.binding.id, result.user.id
        unlinked = unbind_external_account(session, connection.tenant_id, binding_id)
        assert unlinked.status == "unlinked"
        with pytest.raises(ExternalIdentityError) as captured:
            provision_person(session, connection, person, allow_create=True)
        assert captured.value.code == "IDENTITY_UNLINKED"
        rebound = bind_external_account(
            session, connection.tenant_id, binding_id, user_id
        )
        assert rebound.internal_id == user_id
        assert rebound.source_managed is False
        again = provision_person(
            session, connection, person, allow_create=True, login=True
        )
        assert again.user.id == user_id


def test_partial_apply_records_conflict_without_blocking_other_people(
    db: Session,
) -> None:
    assert db is not None
    with identity_session() as session:
        connection = connection_for(session)
        conflicting = person_for()
        valid = person_for()
        session.add(User(email=conflicting.email, hashed_password="unused-test-hash"))
        session.flush()
        snapshot = DirectorySnapshot(people=(conflicting, valid))
        run = DirectorySyncRun(
            tenant_id=connection.tenant_id, connection_id=connection.id, mode="apply"
        )
        session.add(run)
        session.flush()
        session.add_all(build_preview_items(session, run, connection, snapshot))
        session.flush()
        _apply_snapshot(session, run, connection, snapshot)
        session.flush()
        assert run.status == "partial"
        assert run.stats_json["failed"] == 1
        assert run.stats_json["applied"] == 1
        bindings = session.exec(
            select(ExternalObjectBinding).where(
                ExternalObjectBinding.connection_id == connection.id
            )
        ).all()
        conflict = next(
            binding
            for binding in bindings
            if binding.external_id == conflicting.external_id
        )
        assert conflict.internal_id is None
        assert conflict.reason_code == "EMAIL_CONFLICT"
