import asyncio
import uuid
from types import SimpleNamespace

import pytest

from app.platform.application.external_provisioning import (
    _sync_managed_profile,
    _update_binding,
)
from app.platform.core.external_identity_contracts import (
    DirectorySnapshot,
    ExternalIdentityError,
    ExternalPerson,
    ExternalPost,
)


class ProfileSession:
    def __init__(self, conflict=None):
        self.conflict = conflict

    def exec(self, statement):
        return SimpleNamespace(first=lambda: self.conflict)

    def add(self, value):
        pass


def test_managed_mobile_backfill_and_incomplete_login_preserves_mobile():
    user = SimpleNamespace(
        id="00000000-0000-0000-0000-000000000001",
        email="alice@example.com",
        full_name="Alice -",
        mobile=None,
    )
    person = ExternalPerson(
        external_id="kc-1",
        subject="kc-1",
        email=user.email,
        display_name="Alice",
        mobile="13800000001",
    )
    _sync_managed_profile(ProfileSession(), user, person, user.email)
    assert user.mobile == "13800000001"
    assert user.full_name == "Alice"
    login = ExternalPerson(
        external_id="kc-1", subject="kc-1", email=user.email, display_name="Alice"
    )
    _sync_managed_profile(ProfileSession(), user, login, user.email)
    assert user.mobile == "13800000001"


def test_managed_mobile_rejects_conflict():
    user = SimpleNamespace(
        id="00000000-0000-0000-0000-000000000001",
        email="alice@example.com",
        full_name="Alice",
        mobile=None,
    )
    person = ExternalPerson(
        external_id="kc-1",
        subject="kc-1",
        email=user.email,
        display_name="Alice",
        mobile="13800000001",
    )
    with pytest.raises(ExternalIdentityError, match="Mobile belongs") as captured:
        _sync_managed_profile(
            ProfileSession(conflict="another-user"), user, person, user.email
        )
    assert captured.value.code == "MOBILE_CONFLICT"
    assert user.mobile is None


def test_binding_profile_is_source_scoped_sanitized_and_preserved_on_login():
    connection = SimpleNamespace(id=uuid.uuid4(), tenant_id=uuid.uuid4())
    person = ExternalPerson(
        external_id="kc-1",
        subject="kc-1",
        email="alice@example.com",
        display_name="Alice",
        source_profile={"company_code": "C1", "oa_password_hash": "never-save"},
    )
    binding = _update_binding(
        ProfileSession(), connection, person, None, None, None, status="linked"
    )
    assert binding.tenant_id == connection.tenant_id
    assert binding.connection_id == connection.id
    assert binding.metadata_json["source_profile"] == {"company_code": "C1"}
    login = ExternalPerson(
        external_id="kc-1", subject="kc-1", email=person.email, display_name="Alice"
    )
    _update_binding(
        ProfileSession(), connection, login, binding, None, None, status="linked"
    )
    assert binding.metadata_json["source_profile"] == {"company_code": "C1"}


def test_post_retry_preserves_person_profile():
    from app.platform.application.directory_worker import _filter_retry_snapshot

    person = ExternalPerson(
        external_id="kc-1",
        subject="kc-1",
        email="alice@example.com",
        display_name="Alice",
        mobile="13800000001",
        source_profile={"company_code": "C1"},
        posts=(ExternalPost(external_id="p1", name="Engineer"),),
    )
    retry = _filter_retry_snapshot(
        DirectorySnapshot(people=(person,)),
        [{"object_type": "post", "external_id": "p1"}],
    )
    assert retry.people[0].mobile == person.mobile
    assert retry.people[0].source_profile == person.source_profile


def test_oidc_login_keeps_directory_name_when_claim_contains_placeholder(monkeypatch):
    from app.platform.infra import identity_router

    class Client:
        async def exchange_code(self, **kwargs):
            return {}, {"sub": "kc-1", "email": "alice@example.com", "name": "Alice -"}

        async def close(self):
            pass

    class LoginSession(ProfileSession):
        def commit(self):
            pass

    binding = SimpleNamespace(
        external_id="kc-1",
        email="alice@example.com",
        display_name="Alice",
        external_username="alice",
        user_no="001",
        external_enabled=True,
    )
    monkeypatch.setattr(identity_router, "OIDCClient", lambda connection: Client())
    connection = SimpleNamespace(
        id=uuid.uuid4(),
        issuer="https://issuer.example.com",
        claim_mapping={},
        required_source="MDM",
    )
    person = asyncio.run(
        identity_router._exchange_person(
            LoginSession(conflict=binding),
            connection,
            code="code",
            redirect_uri="https://app.example.com/callback",
            verifier="verifier",
            nonce="nonce",
        )
    )
    assert person.display_name == "Alice"
    assert person.mobile is None
