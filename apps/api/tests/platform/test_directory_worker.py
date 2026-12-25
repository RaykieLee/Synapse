import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from sqlmodel import Session, delete, select

from app.core.clock import get_datetime_utc
from app.core.database import engine
from app.core.tenancy_constants import DEFAULT_TENANT_ID
from app.platform.application.directory_sync import enqueue_directory_sync
from app.platform.application.directory_worker import (
    _claim_next_run,
    _persist_and_apply,
    run_directory_worker_once,
)
from app.platform.core.external_identity_contracts import (
    DirectorySnapshot,
    ExternalPerson,
)
from app.platform.core.external_identity_models import (
    DirectorySyncItem,
    DirectorySyncRun,
    ExternalObjectBinding,
)
from app.platform.core.identity_models import SocialClient, User
from app.platform.infra.keycloak_directory import KeycloakAdminClient
from app.platform.public_api import get_sensitive_value_protector
from app.platform.tenant_uow import PlatformTenantUnitOfWork


@pytest.fixture
def worker_connection(db: Session):
    assert db is not None
    connection = SocialClient(
        tenant_id=DEFAULT_TENANT_ID,
        name="Worker test",
        code=f"worker-{uuid.uuid4().hex}",
        protocol="oidc",
        social_type="keycloak",
        client_id="worker-client",
        client_secret=get_sensitive_value_protector().encrypt("mock-worker-secret"),
        issuer=f"https://keycloak.example.com/realms/{uuid.uuid4().hex}",
        sync_enabled=True,
        required_source="OA",
    )
    with (
        Session(engine) as session,
        PlatformTenantUnitOfWork(session, DEFAULT_TENANT_ID),
    ):
        session.add(connection)
        session.commit()
        session.refresh(connection)
        connection = SocialClient.model_validate(connection.model_dump())
    try:
        yield connection
    finally:
        with (
            Session(engine) as session,
            PlatformTenantUnitOfWork(session, DEFAULT_TENANT_ID),
        ):
            user_ids = session.exec(
                select(ExternalObjectBinding.internal_id).where(
                    ExternalObjectBinding.connection_id == connection.id,
                    ExternalObjectBinding.object_type == "user",
                )
            ).all()
            run_ids = session.exec(
                select(DirectorySyncRun.id).where(
                    DirectorySyncRun.connection_id == connection.id
                )
            ).all()
            session.exec(
                delete(DirectorySyncItem).where(DirectorySyncItem.run_id.in_(run_ids))
            )
            session.exec(
                delete(DirectorySyncRun).where(
                    DirectorySyncRun.connection_id == connection.id,
                    DirectorySyncRun.preview_id.is_not(None),
                )
            )
            session.exec(
                delete(DirectorySyncRun).where(
                    DirectorySyncRun.connection_id == connection.id
                )
            )
            session.exec(
                delete(ExternalObjectBinding).where(
                    ExternalObjectBinding.connection_id == connection.id
                )
            )
            session.exec(delete(SocialClient).where(SocialClient.id == connection.id))
            session.exec(
                delete(User).where(
                    User.id.in_([user_id for user_id in user_ids if user_id])
                )
            )
            session.commit()


def enqueue(connection: SocialClient, mode="preview", preview_id=None):
    with (
        Session(engine) as session,
        PlatformTenantUnitOfWork(session, connection.tenant_id),
    ):
        run = enqueue_directory_sync(
            session, connection, mode=mode, preview_id=preview_id
        )
        session.commit()
        return run.id


def test_two_workers_claim_once_and_expired_lease_rejects_stale_writer(
    worker_connection,
) -> None:
    run_id = enqueue(worker_connection)
    with ThreadPoolExecutor(max_workers=2) as executor:
        claims = list(executor.map(lambda _index: _claim_next_run(), range(2)))
    active_claims = [claim for claim in claims if claim]
    assert len(active_claims) == 1
    first_claim = active_claims[0]
    assert first_claim.run_id == run_id
    with (
        Session(engine) as session,
        PlatformTenantUnitOfWork(session, worker_connection.tenant_id),
    ):
        run = session.get(DirectorySyncRun, run_id)
        run.locked_until = get_datetime_utc() - timedelta(seconds=1)
        session.add(run)
        session.commit()
    recovered = _claim_next_run()
    assert recovered.run_id == run_id
    assert recovered.owner != first_claim.owner
    _persist_and_apply(first_claim, worker_connection, DirectorySnapshot())
    with (
        Session(engine) as session,
        PlatformTenantUnitOfWork(session, worker_connection.tenant_id),
    ):
        run = session.get(DirectorySyncRun, run_id)
        assert run.lease_owner == recovered.owner
        assert run.attempts == 2
        assert run.status == "collecting"


def test_incomplete_snapshot_fails_without_directory_writes(worker_connection) -> None:
    run_id = enqueue(worker_connection)
    claim = _claim_next_run()
    _persist_and_apply(claim, worker_connection, DirectorySnapshot(complete=False))
    with (
        Session(engine) as session,
        PlatformTenantUnitOfWork(session, worker_connection.tenant_id),
    ):
        run = session.get(DirectorySyncRun, run_id)
        assert run.status == "failed"
        assert run.error_code == "SNAPSHOT_INCOMPLETE"
        assert (
            session.exec(
                select(ExternalObjectBinding).where(
                    ExternalObjectBinding.connection_id == worker_connection.id
                )
            ).first()
            is None
        )


def test_worker_preview_apply_and_repeat_are_durable_and_idempotent(
    worker_connection, monkeypatch
) -> None:
    person = ExternalPerson(
        external_id=uuid.uuid4().hex,
        subject=uuid.uuid4().hex,
        email=f"worker-{uuid.uuid4().hex}@example.com",
        display_name="Worker person",
        source="OA",
    )
    snapshot = DirectorySnapshot(people=(person,))
    monkeypatch.setattr(KeycloakAdminClient, "collect", lambda _self: snapshot)
    user_ids = set()
    for _attempt in range(2):
        preview_id = enqueue(worker_connection)
        assert run_directory_worker_once() == 1
        with (
            Session(engine) as session,
            PlatformTenantUnitOfWork(session, worker_connection.tenant_id),
        ):
            preview = session.get(DirectorySyncRun, preview_id)
            assert preview.status == "preview_ready"
        apply_id = enqueue(worker_connection, "apply", preview_id)
        assert run_directory_worker_once() == 1
        with (
            Session(engine) as session,
            PlatformTenantUnitOfWork(session, worker_connection.tenant_id),
        ):
            applied = session.get(DirectorySyncRun, apply_id)
            assert applied.status == "succeeded"
            assert applied.stats_json["applied"] == 1
            binding = session.exec(
                select(ExternalObjectBinding).where(
                    ExternalObjectBinding.connection_id == worker_connection.id,
                    ExternalObjectBinding.object_type == "user",
                )
            ).one()
            user_ids.add(binding.internal_id)
    assert len(user_ids) == 1
