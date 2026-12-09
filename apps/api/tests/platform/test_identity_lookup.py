import json
import uuid
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api.deps import get_db
from app.platform.application import identity_lookup as lookup
from app.platform.core.authorization_models import Department, Post
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import User
from app.platform.core.tenancy_models import TenantMembership
from app.platform.infra import identity_lookup_router as routes

TENANT_ID = uuid.uuid4()
USER_ID = uuid.uuid4()
AIPLUS_ID = "2088466038553374722"


@pytest.mark.parametrize(
    "peer,value,expected",
    [
        ("172.16.198.70", '["172.16.198.70"]', True),
        ("172.16.198.71", '["172.16.198.70"]', False),
        ("172.16.198.70", '["172.16.198.64/28"]', True),
        ("::ffff:172.16.198.70", '["172.16.198.70"]', True),
        ("2001:db8::1", '["2001:db8::/64"]', True),
        (None, '["127.0.0.1"]', False),
        ("testclient", '["127.0.0.1"]', False),
        ("172.16.198.70", "[]", False),
        ("172.16.198.70", "", False),
        ("172.16.198.70", '"172.16.198.70"', False),
        ("172.16.198.70", '["172.16.198.70", "invalid"]', False),
        ("172.16.198.70", '["0.0.0.0/0"]', False),
        ("172.16.198.70", '["::/0"]', False),
        ("172.16.198.70", "[null]", False),
    ],
)
def test_ip_allowlist(peer, value, expected):
    assert lookup.ip_is_allowed(peer, value) is expected


@pytest.fixture
def directory(monkeypatch):
    user = User(
        id=USER_ID,
        email="person@example.com",
        mobile="13800000000",
        full_name="测试用户",
        hashed_password="secret",
    )
    rows = [
        (
            ExternalObjectBinding(
                tenant_id=TENANT_ID,
                connection_id=uuid.uuid4(),
                object_type="user",
                external_id="kc-sub",
                internal_id=USER_ID,
            ),
            "enterprise-oa",
        ),
        (
            ExternalObjectBinding(
                tenant_id=TENANT_ID,
                connection_id=uuid.uuid4(),
                object_type="user",
                external_id=AIPLUS_ID,
                internal_id=USER_ID,
            ),
            "aiplus",
        ),
    ]

    def bindings(_session, tenant_id, *, system=None, external_id=None, user_id=None):
        return [
            (binding, code)
            for binding, code in rows
            if binding.tenant_id == tenant_id
            and (system is None or system == code)
            and (external_id is None or binding.external_id == external_id)
            and (user_id is None or binding.internal_id == user_id)
        ]

    monkeypatch.setattr(lookup, "_bindings", bindings)
    monkeypatch.setattr(lookup, "_can_derive_wildfire", lambda *_: True)
    monkeypatch.setattr(
        lookup,
        "get_active_tenant_membership",
        lambda **kwargs: (SimpleNamespace(department_id=None), None)
        if kwargs["tenant_id"] == TENANT_ID and kwargs["user_id"] == USER_ID
        else None,
    )
    session = Mock()
    session.get.return_value = user
    return session, user, rows


@pytest.mark.parametrize(
    "system,identifier",
    [
        ("synapse", str(USER_ID)),
        ("enterprise-oa", "kc-sub"),
        ("aiplus", AIPLUS_ID),
        ("wildfire", f"ap_{AIPLUS_ID}"),
    ],
)
def test_person_from_every_id(directory, system, identifier):
    session, user, _rows = directory
    result = lookup.lookup_person(
        session, TENANT_ID, lookup.IdentityQuery(system=system, id=identifier)
    )
    assert result.user_id == USER_ID
    assert result.email == user.email and result.mobile == user.mobile
    assert "hashed_password" not in result.model_dump()
    assert "metadata_json" not in result.model_dump()
    assert (
        next(
            identity for identity in result.identities if identity.system == "wildfire"
        ).provenance
        == "derived"
    )


def test_conversion_preserves_large_string(directory):
    session, _user, _rows = directory
    result = lookup.convert_identity(
        session,
        TENANT_ID,
        lookup.IdentityConversionQuery(
            system="synapse", id=str(USER_ID), target_system="aiplus"
        ),
    )
    assert result.identities[0].id == AIPLUS_ID
    assert "email" not in result.model_dump()


@pytest.mark.parametrize(
    "system,identifier",
    [
        ("wildfire", "apb_123"),
        ("wildfire", "n_123"),
        ("wildfire", "ap_0123"),
        ("synapse", "invalid"),
        ("aiplus", "missing"),
    ],
)
def test_unknown_id(directory, system, identifier):
    with pytest.raises(lookup.IdentityLookupError, match="IDENTITY_NOT_FOUND"):
        lookup.lookup_person(
            directory[0], TENANT_ID, lookup.IdentityQuery(system=system, id=identifier)
        )


def test_cross_tenant_denied_even_for_local_uuid(directory):
    with pytest.raises(lookup.IdentityLookupError, match="IDENTITY_NOT_FOUND"):
        lookup.lookup_person(
            directory[0],
            uuid.uuid4(),
            lookup.IdentityQuery(system="synapse", id=str(USER_ID)),
        )


def test_inactive_user_hidden(directory):
    directory[1].is_active = False
    with pytest.raises(lookup.IdentityLookupError, match="IDENTITY_NOT_FOUND"):
        lookup.lookup_person(
            directory[0], TENANT_ID, lookup.IdentityQuery(system="aiplus", id=AIPLUS_ID)
        )


def test_confirmed_wildfire_overrides_derivation(directory, monkeypatch):
    session, _user, rows = directory
    rows.append(
        (
            ExternalObjectBinding(
                tenant_id=TENANT_ID,
                connection_id=uuid.uuid4(),
                object_type="user",
                external_id="confirmed-im",
                internal_id=USER_ID,
            ),
            "wildfire",
        )
    )
    monkeypatch.setattr(lookup, "_can_derive_wildfire", lambda *_: False)
    result = lookup.lookup_person(
        session, TENANT_ID, lookup.IdentityQuery(system="wildfire", id="confirmed-im")
    )
    assert [
        (identity.id, identity.provenance)
        for identity in result.identities
        if identity.system == "wildfire"
    ] == [("confirmed-im", "binding")]
    with pytest.raises(lookup.IdentityLookupError):
        lookup.lookup_person(
            session,
            TENANT_ID,
            lookup.IdentityQuery(system="wildfire", id=f"ap_{AIPLUS_ID}"),
        )


def test_missing_target(directory):
    with pytest.raises(lookup.IdentityLookupError, match="TARGET_IDENTITY_NOT_FOUND"):
        lookup.convert_identity(
            directory[0],
            TENANT_ID,
            lookup.IdentityConversionQuery(
                system="aiplus", id=AIPLUS_ID, target_system="missing"
            ),
        )


def test_configured_wildfire_disables_fallback(directory, monkeypatch):
    monkeypatch.setattr(lookup, "_can_derive_wildfire", lambda *_: False)
    query = lookup.IdentityQuery(system="wildfire", id=f"ap_{AIPLUS_ID}")
    with pytest.raises(lookup.IdentityLookupError, match="IDENTITY_NOT_FOUND"):
        lookup.lookup_person(directory[0], TENANT_ID, query)
    result = lookup.lookup_person(
        directory[0], TENANT_ID, lookup.IdentityQuery(system="aiplus", id=AIPLUS_ID)
    )
    assert not any(identity.system == "wildfire" for identity in result.identities)


def test_ambiguous_source(directory):
    directory[2].append(
        (
            ExternalObjectBinding(
                tenant_id=TENANT_ID,
                connection_id=uuid.uuid4(),
                object_type="user",
                external_id=AIPLUS_ID,
                internal_id=uuid.uuid4(),
            ),
            "aiplus",
        )
    )
    with pytest.raises(lookup.IdentityLookupError, match="IDENTITY_AMBIGUOUS"):
        lookup.lookup_person(
            directory[0], TENANT_ID, lookup.IdentityQuery(system="aiplus", id=AIPLUS_ID)
        )


def test_ids_require_strings():
    with pytest.raises(ValidationError):
        lookup.IdentityQuery(system="aiplus", id=2088466038553374722)


def test_escape_like():
    assert lookup._escape_like("a%b_c\\d") == "a\\%b\\_c\\\\d"


@pytest.mark.parametrize(
    "value,expected",
    [
        (None, True),
        ("true", True),
        ("1", True),
        ("yes", True),
        ("on", True),
        ("false", False),
        ("0", False),
        ("no", False),
        ("off", False),
        (" FALSE ", False),
        ("invalid", True),
    ],
)
def test_ip_allowlist_enabled_parsing(value, expected):
    assert lookup.ip_allowlist_enabled(value) is expected


class FakeResult:
    def __init__(self, rows):
        self.rows = rows

    def all(self):
        return self.rows

    def one(self):
        return self.rows[0]

    def first(self):
        return self.rows[0] if self.rows else None


class FakeSession:
    def __init__(self, results):
        self.results = iter(results)

    def exec(self, _statement):
        return next(self.results)


def test_search_query_applies_active_scope_and_escaped_pattern():
    session = Mock()
    session.exec.side_effect = [FakeResult([2]), FakeResult([USER_ID])]
    ids, total = lookup._search_user_ids(
        session,
        TENANT_ID,
        lookup.IdentityUserSearchQuery(keyword="ali%ce"),
    )
    assert ids == [USER_ID] and total == 2
    statement = session.exec.call_args_list[1].args[0]
    sql = str(statement.compile(compile_kwargs={"literal_binds": True}))
    sql_lower = sql.lower().replace('"', "")
    for expected in (
        "lower",
        "like",
        "ali\\%ce",
        "user.full_name",
        "user.email",
        "user.mobile",
        "department.name",
        "post.name",
        "userpost",
        "externalobjectbinding.external_id",
        "externalobjectbinding.email",
        "externalobjectbinding.display_name",
        "externalobjectbinding.user_no",
        "externalobjectbinding.status",
        "tenantmembership.is_active",
        "user.is_active",
        "tenant.is_active",
        "tenantprofile.lifecycle_status",
    ):
        assert expected in sql_lower


def test_search_query_supports_derived_wildfire_id(monkeypatch):
    session = Mock()
    session.exec.side_effect = [FakeResult([1]), FakeResult([USER_ID])]
    monkeypatch.setattr(lookup, "_can_derive_wildfire", lambda *_: True)

    ids, total = lookup._search_user_ids(
        session,
        TENANT_ID,
        lookup.IdentityUserSearchQuery(keyword=f"ap_{AIPLUS_ID}"),
    )

    assert ids == [USER_ID] and total == 1
    statement = session.exec.call_args_list[1].args[0]
    sql = str(statement.compile(compile_kwargs={"literal_binds": True}))
    sql_lower = sql.lower().replace('"', "")
    assert f"externalobjectbinding.external_id = '{AIPLUS_ID}'" in sql_lower
    assert "socialclient.code = 'aiplus'" in sql_lower


def test_search_users_assembles_profile_department_posts_and_ids(monkeypatch):
    department_id = uuid.uuid4()
    post_id = uuid.uuid4()
    user = User(
        id=USER_ID,
        email="person@example.com",
        mobile="13800000000",
        full_name="测试用户",
        hashed_password="secret",
    )
    membership = TenantMembership(
        user_id=USER_ID,
        tenant_id=TENANT_ID,
        department_id=department_id,
        is_active=True,
    )
    department = Department(
        id=department_id, tenant_id=TENANT_ID, name="研发部", code="RD"
    )
    post = Post(id=post_id, tenant_id=TENANT_ID, name="工程师", code="ENG")
    bindings = [
        (
            ExternalObjectBinding(
                tenant_id=TENANT_ID,
                connection_id=uuid.uuid4(),
                object_type="user",
                external_id="kc-sub",
                internal_id=USER_ID,
                external_username="alice",
            ),
            "enterprise-oa",
        ),
        (
            ExternalObjectBinding(
                tenant_id=TENANT_ID,
                connection_id=uuid.uuid4(),
                object_type="user",
                external_id=AIPLUS_ID,
                internal_id=USER_ID,
                external_username="alice-ai",
            ),
            "aiplus",
        ),
    ]
    monkeypatch.setattr(lookup, "_search_user_ids", lambda *_: ([USER_ID], 1))
    monkeypatch.setattr(lookup, "_bindings", lambda *_args, **_kwargs: bindings)
    monkeypatch.setattr(lookup, "_can_derive_wildfire", lambda *_: True)
    session = FakeSession(
        [
            FakeResult([user]),
            FakeResult([membership]),
            FakeResult([department]),
            FakeResult([(post, USER_ID)]),
        ]
    )
    result = lookup.search_users(
        session, TENANT_ID, lookup.IdentityUserSearchQuery(keyword="ali")
    )
    item = result.items[0]
    assert result.total == 1
    assert item.user_id == USER_ID
    assert item.username == "alice"
    assert item.email == "person@example.com"
    assert item.mobile == "13800000000"
    assert item.department is not None
    assert (item.department.name, item.department.code) == ("研发部", "RD")
    assert [(post.name, post.code) for post in item.posts] == [("工程师", "ENG")]
    assert {identity.system for identity in item.identities} == {
        "synapse",
        "enterprise-oa",
        "aiplus",
        "wildfire",
    }
    assert "hashed_password" not in item.model_dump()


def test_search_users_empty_page_does_not_load_relations():
    session = Mock()
    session.exec.side_effect = [FakeResult([0]), FakeResult([])]
    result = lookup.search_users(
        session, TENANT_ID, lookup.IdentityUserSearchQuery(keyword="nobody")
    )
    assert result.total == 0
    assert result.items == []


def test_search_query_pagination_limits():
    with pytest.raises(ValidationError):
        lookup.IdentityUserSearchQuery(keyword="ali", page_size=101)
    with pytest.raises(ValidationError):
        lookup.IdentityUserSearchQuery(keyword="")


def test_binding_query_filters():
    session = Mock()
    session.exec.return_value.all.return_value = []
    lookup._bindings(session, TENANT_ID, system="aiplus", external_id=AIPLUS_ID)
    statement = session.exec.call_args.args[0]
    sql = str(statement.compile(compile_kwargs={"literal_binds": True}))
    for expected in (
        "socialclient.tenant_id",
        "externalobjectbinding.tenant_id",
        "socialclient.is_active",
        "externalobjectbinding.external_enabled",
        "linked",
        "user",
        AIPLUS_ID,
    ):
        assert expected in sql


@pytest.mark.parametrize("endpoint", ["person", "convert"])
def test_routes_enforce_ip_without_bearer(directory, monkeypatch, endpoint):
    session = directory[0]
    session.exec.return_value.first.return_value = SimpleNamespace(
        value=json.dumps(["172.16.198.70"])
    )
    scopes = []

    @contextmanager
    def scope(_current_session, tenant_id):
        scopes.append(tenant_id)
        try:
            yield
        finally:
            scopes.pop()

    monkeypatch.setattr(routes, "PlatformTenantUnitOfWork", scope)
    app = FastAPI()
    app.include_router(routes.router)
    app.dependency_overrides[get_db] = lambda: session
    body = {"system": "aiplus", "id": AIPLUS_ID}
    if endpoint == "convert":
        body["target_system"] = "synapse"
    url = f"/integrations/identity/{TENANT_ID}/{endpoint}"
    with TestClient(app, client=("172.16.198.70", 1234)) as client:
        response = client.post(url, json=body)
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        for header in ("X-Forwarded-For", "X-Real-IP", "Forwarded"):
            assert (
                client.post(
                    url, json=body, headers={header: "172.16.198.70"}
                ).status_code
                == 403
            )
        session.exec.return_value.first.return_value = None
        assert client.post(url, json=body).status_code == 403
    session.exec.return_value.first.return_value = SimpleNamespace(
        value='["172.16.198.70"]'
    )
    with TestClient(app, client=("172.16.198.99", 1234)) as client:
        assert client.post(url, json=body).status_code == 403
    assert scopes == []


def test_search_route_enforces_ip_without_bearer(monkeypatch):
    session = Mock()
    session.exec.return_value.first.return_value = SimpleNamespace(
        value=json.dumps(["172.16.198.70"])
    )
    scopes = []

    @contextmanager
    def scope(_current_session, tenant_id):
        scopes.append(tenant_id)
        try:
            yield
        finally:
            scopes.pop()

    monkeypatch.setattr(routes, "PlatformTenantUnitOfWork", scope)
    monkeypatch.setattr(
        routes,
        "search_users",
        lambda *_: routes.IdentityUserSearchResult(
            tenant_id=TENANT_ID,
            keyword="ali",
            items=[],
            total=0,
            page=1,
            page_size=20,
        ),
    )
    app = FastAPI()
    app.include_router(routes.router)
    app.dependency_overrides[get_db] = lambda: session
    url = f"/integrations/identity/{TENANT_ID}/users/search"
    body = {"keyword": "ali"}
    with TestClient(app, client=("172.16.198.70", 1234)) as client:
        response = client.post(url, json=body)
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        for header in ("X-Forwarded-For", "X-Real-IP", "Forwarded"):
            assert (
                client.post(
                    url, json=body, headers={header: "172.16.198.70"}
                ).status_code
                == 403
            )
        session.exec.return_value.first.return_value = None
        assert client.post(url, json=body).status_code == 403
    session.exec.return_value.first.return_value = SimpleNamespace(
        value='["172.16.198.70"]'
    )
    with TestClient(app, client=("172.16.198.99", 1234)) as client:
        assert client.post(url, json=body).status_code == 403
    assert scopes == []


def test_search_route_allows_any_ip_when_allowlist_disabled(monkeypatch):
    session = Mock()
    session.exec.return_value.first.return_value = SimpleNamespace(value="false")
    scopes = []

    @contextmanager
    def scope(_current_session, tenant_id):
        scopes.append(tenant_id)
        try:
            yield
        finally:
            scopes.pop()

    monkeypatch.setattr(routes, "PlatformTenantUnitOfWork", scope)
    monkeypatch.setattr(
        routes,
        "search_users",
        lambda *_: routes.IdentityUserSearchResult(
            tenant_id=TENANT_ID,
            keyword="ali",
            items=[],
            total=0,
            page=1,
            page_size=20,
        ),
    )
    app = FastAPI()
    app.include_router(routes.router)
    app.dependency_overrides[get_db] = lambda: session
    url = f"/integrations/identity/{TENANT_ID}/users/search"
    body = {"keyword": "ali"}

    with TestClient(app, client=("203.0.113.9", 1234)) as client:
        response = client.post(url, json=body)
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        forwarded = client.post(
            url,
            json=body,
            headers={"X-Forwarded-For": "203.0.113.9"},
        )
        assert forwarded.status_code == 200, forwarded.text
    assert scopes == []
