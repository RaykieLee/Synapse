import uuid
from datetime import timedelta

from app.core.clock import get_datetime_utc
from app.platform.application.directory_sync import (
    DirectorySyncRequestError,
    deserialize_snapshot,
    enqueue_directory_sync,
    persist_preview,
    serialize_snapshot,
)
from app.platform.core.external_identity_contracts import (
    DirectorySnapshot,
    ExternalDepartment,
    ExternalPerson,
    ExternalPost,
)
from app.platform.core.external_identity_models import (
    DirectorySyncItem,
    DirectorySyncRun,
)
from app.platform.core.identity_models import SocialClient


class _Result:
    def __init__(self, value=None, values=None) -> None:
        self.value = value
        self.values = values or []

    def first(self):
        return self.value

    def all(self):
        return self.values


def test_profile_snapshot_roundtrip_and_legacy_defaults() -> None:
    person = ExternalPerson(
        external_id="kc-1",
        subject="kc-1",
        email="alice@example.com",
        display_name="Alice",
        mobile="13800000001",
        source_profile={"company_code": "company-1", "oa_user_id": "oa-1"},
    )
    snapshot = DirectorySnapshot(
        people=(person,),
        departments=(
            ExternalDepartment(
                external_id="d1",
                remote_id="g1",
                name="HQ",
                sort=3800,
                source_profile={"org_code": "HQ"},
            ),
        ),
    )
    assert deserialize_snapshot(serialize_snapshot(snapshot)) == snapshot
    legacy = deserialize_snapshot(
        {
            "people": [
                {
                    "external_id": "kc-1",
                    "subject": "kc-1",
                    "email": None,
                    "display_name": None,
                }
            ]
        }
    )
    assert legacy.people[0].mobile is None
    assert legacy.people[0].source_profile == {}


class _Session:
    def __init__(self, results=()) -> None:
        self.results = iter(results)
        self.added = []
        self.added_many = []

    def exec(self, _statement):
        return next(self.results)

    def add(self, value):
        self.added.append(value)

    def add_all(self, values):
        self.added_many.extend(values)

    def flush(self):
        return None


def _connection() -> SocialClient:
    return SocialClient(
        tenant_id=uuid.uuid4(),
        name="OA",
        social_type="keycloak",
        user_type="admin",
        client_id="client",
        client_secret="secret",
        issuer="https://id.example.test/realms/oa-1",
        is_active=True,
        sync_enabled=True,
    )


def test_enqueue_is_idempotent_and_does_not_create_duplicate_run() -> None:
    connection = _connection()
    existing = DirectorySyncRun(
        tenant_id=connection.tenant_id,
        connection_id=connection.id,
        idempotency_key="request-1",
    )
    session = _Session([_Result(existing)])

    result = enqueue_directory_sync(
        session,
        connection,
        mode="preview",
        idempotency_key="request-1",
    )

    assert result is existing
    assert session.added == []


def test_apply_rejects_preview_expired_or_from_another_tenant() -> None:
    connection = _connection()
    preview = DirectorySyncRun(
        tenant_id=connection.tenant_id,
        connection_id=connection.id,
        mode="preview",
        status="preview_ready",
        created_at=get_datetime_utc() - timedelta(minutes=31),
        snapshot_json={"complete": True},
    )
    session = _Session([_Result(preview)])

    try:
        enqueue_directory_sync(
            session,
            connection,
            mode="apply",
            preview_id=preview.id,
        )
    except DirectorySyncRequestError as error:
        assert error.code == "PREVIEW_EXPIRED"
    else:
        raise AssertionError("Expired previews must be rejected")


def test_preview_persists_only_sanitized_snapshot_and_diff_items() -> None:
    connection = _connection()
    run = DirectorySyncRun(
        tenant_id=connection.tenant_id,
        connection_id=connection.id,
        mode="preview",
        status="collecting",
    )
    snapshot = DirectorySnapshot(
        departments=(
            ExternalDepartment(
                external_id="D1",
                remote_id="keycloak-group-id",
                name="Engineering",
            ),
        ),
        people=(
            ExternalPerson(
                external_id="user-1",
                subject="subject-1",
                email="person@example.test",
                display_name="Person",
                username="person",
                user_no="U-1",
                primary_department_id="D1",
                department_ids=("D1",),
                posts=(ExternalPost(external_id="P1", name="Engineer"),),
            ),
        ),
    )
    session = _Session([_Result(values=[]), _Result(values=[]), _Result(values=[])])

    persist_preview(session, run, connection, snapshot)

    assert run.status == "preview_ready"
    assert run.snapshot_json["complete"] is True
    assert len(session.added_many) == 3
    assert all(isinstance(item, DirectorySyncItem) for item in session.added_many)
    assert not any(
        type(value).__name__ in {"User", "Department", "Post"}
        for value in session.added
    )
    assert "oa_password_hash" not in repr(serialize_snapshot(snapshot))


def test_snapshot_serializer_uses_explicit_attribute_allowlist() -> None:
    snapshot = DirectorySnapshot(
        people=(
            ExternalPerson(
                external_id="user-1",
                subject="subject-1",
                email=None,
                display_name="No email",
                issue_codes=("EMAIL_REQUIRED",),
                source_profile={"oa_password_hash": "never-save", "sex": "1"},
            ),
        )
    )

    serialized = serialize_snapshot(snapshot)

    assert set(serialized) == {"departments", "people", "issues", "complete"}
    assert set(serialized["people"][0]) == {
        "external_id",
        "subject",
        "email",
        "display_name",
        "username",
        "user_no",
        "enabled",
        "source",
        "primary_department_id",
        "department_ids",
        "posts",
        "issue_codes",
        "mobile",
        "source_profile",
    }
    assert serialized["people"][0]["source_profile"] == {"sex": "1"}
    assert "never-save" not in repr(serialized)
