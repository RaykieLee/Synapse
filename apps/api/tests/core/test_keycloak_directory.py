from dataclasses import asdict
from types import SimpleNamespace

import httpx
import pytest

from app.platform.core.external_identity_contracts import ExternalIdentityError
from app.platform.infra.keycloak_directory import KeycloakAdminClient
from app.platform.sensitive_values import get_sensitive_value_protector


def _connection() -> SimpleNamespace:
    return SimpleNamespace(
        issuer="https://id.example.test/realms/oa-1",
        client_id="directory-client",
        client_secret=get_sensitive_value_protector().encrypt("test-directory-secret"),
        sync_client_id=None,
        sync_client_secret=None,
        sync_use_login_credentials=True,
        required_source="OA",
    )


def test_collect_normalizes_full_tree_memberships_and_excludes_sensitive_attributes() -> (
    None
):
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/protocol/openid-connect/token"):
            return httpx.Response(
                200, json={"access_token": "test-token", "expires_in": 300}
            )
        if path.endswith("/groups") and path.endswith("/admin/realms/oa-1/groups"):
            return httpx.Response(200, json=[{"id": "root"}])
        if path.endswith("/groups/root/children"):
            return httpx.Response(200, json=[{"id": "child"}])
        if path.endswith("/groups/child/children"):
            return httpx.Response(200, json=[])
        if path.endswith("/groups/root"):
            return httpx.Response(
                200,
                json={
                    "id": "root",
                    "name": "总部",
                    "attributes": {
                        "oa_dept_id": ["D1"],
                        "sort_order": ["3800"],
                        "org_code": ["HQ"],
                        "oa_status": ["0"],
                    },
                },
            )
        if path.endswith("/groups/child"):
            return httpx.Response(
                200,
                json={
                    "id": "child",
                    "name": "研发部",
                    "attributes": {"oa_dept_id": ["D2"]},
                },
            )
        if path.endswith("/admin/realms/oa-1/users"):
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "person-1",
                        "username": "alice",
                        "firstName": "Alice",
                        "lastName": "-",
                        "email": "ALICE@example.com",
                        "enabled": True,
                        "attributes": {
                            "user_no": ["U-1"],
                            "name": ["Alice Smith"],
                            "phone": ["13800000001"],
                            "company_code": ["COMPANY-1"],
                            "oa_user_id": ["legacy-1"],
                            "oa_main_dept_id": ["D1"],
                            "sync_source": ["OA"],
                            "oa_post_ids": ["P1"],
                            "oa_post_names": ["工程师"],
                            "oa_password_hash": ["must-not-be-copied"],
                            "private_custom_claim": ["must-not-be-copied"],
                        },
                    }
                ],
            )
        if path.endswith("/users/person-1/groups"):
            return httpx.Response(
                200,
                json=[
                    {"id": "root", "attributes": {"oa_dept_id": ["D1"]}},
                    {"id": "child", "attributes": {"oa_dept_id": ["D2"]}},
                ],
            )
        raise AssertionError(f"Unexpected request: {request.method} {request.url}")

    transport = httpx.MockTransport(handler)
    client = KeycloakAdminClient(_connection(), transport=transport)
    try:
        snapshot = client.collect()
    finally:
        client.close()

    assert snapshot.complete is True
    assert [
        (row.external_id, row.parent_external_id) for row in snapshot.departments
    ] == [
        ("D1", None),
        ("D2", "D1"),
    ]
    person = snapshot.people[0]
    assert person.display_name == "Alice Smith"
    assert person.mobile == "13800000001"
    assert person.source_profile == {
        "company_code": "COMPANY-1",
        "oa_user_id": "legacy-1",
    }
    assert snapshot.departments[0].sort == 3800
    assert snapshot.departments[0].enabled is True
    assert snapshot.departments[0].source_profile == {"org_code": "HQ"}
    assert person.email == "alice@example.com"
    assert person.department_ids == ("D1", "D2")
    assert person.primary_department_id == "D1"
    assert person.posts[0].external_id == "P1"
    assert "must-not-be-copied" not in repr(asdict(snapshot))
    assert "test-token" not in repr(asdict(snapshot))


def test_collect_marks_mismatched_post_arrays_instead_of_truncating() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/protocol/openid-connect/token"):
            return httpx.Response(
                200, json={"access_token": "test-token", "expires_in": 300}
            )
        if request.url.path.endswith("/admin/realms/oa-1/groups"):
            return httpx.Response(200, json=[])
        if request.url.path.endswith("/admin/realms/oa-1/users"):
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "person-2",
                        "username": "bob",
                        "email": "bob@example.com",
                        "attributes": {
                            "source": ["OA"],
                            "oa_post_ids": ["P1", "P2"],
                            "oa_post_names": ["Engineer"],
                        },
                    }
                ],
            )
        if request.url.path.endswith("/users/person-2/groups"):
            return httpx.Response(200, json=[])
        raise AssertionError(f"Unexpected request: {request.method} {request.url}")

    client = KeycloakAdminClient(_connection(), transport=httpx.MockTransport(handler))
    try:
        snapshot = client.collect()
    finally:
        client.close()

    assert snapshot.people[0].posts == ()
    assert "KEYCLOAK_POST_ARRAY_MISMATCH" in snapshot.people[0].issue_codes
    assert any(
        issue.code == "KEYCLOAK_POST_ARRAY_MISMATCH" for issue in snapshot.issues
    )


def test_forbidden_admin_access_has_stable_safe_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/protocol/openid-connect/token"):
            return httpx.Response(
                200, json={"access_token": "test-token", "expires_in": 300}
            )
        if request.url.path.endswith("/admin/realms/oa-1/groups"):
            return httpx.Response(403, json={"error": "private provider detail"})
        raise AssertionError(f"Unexpected request: {request.method} {request.url}")

    client = KeycloakAdminClient(_connection(), transport=httpx.MockTransport(handler))
    try:
        with pytest.raises(ExternalIdentityError) as captured:
            client.collect()
    finally:
        client.close()

    assert captured.value.code == "KEYCLOAK_FORBIDDEN"
    assert captured.value.status_code == 403
    assert "private provider detail" not in str(captured.value)


def test_directory_pagination_reads_all_pages_and_rejects_repeated_page() -> None:
    offsets = []
    repeat_page = False

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/protocol/openid-connect/token"):
            return httpx.Response(
                200, json={"access_token": "test-token", "expires_in": 300}
            )
        first = int(request.url.params["first"])
        offsets.append(first)
        if repeat_page or first == 0:
            return httpx.Response(
                200, json=[{"id": str(index)} for index in range(100)]
            )
        return httpx.Response(200, json=[{"id": "last-object"}])

    client = KeycloakAdminClient(_connection(), transport=httpx.MockTransport(handler))
    try:
        assert len(client._get_all("/users")) == 101
        assert offsets == [0, 100]
        repeat_page = True
        with pytest.raises(ExternalIdentityError) as captured:
            client._get_all("/users")
        assert captured.value.code == "KEYCLOAK_PAGE_UNSTABLE"
    finally:
        client.close()
