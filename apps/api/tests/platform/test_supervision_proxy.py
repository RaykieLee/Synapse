import json
import uuid
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

import httpx

from app.platform.infra import supervision_router as routes


def test_validate_path_allows_only_supervision_surface() -> None:
    assert routes._validate_path("biz/agent/teable/my/tasks")
    assert routes._validate_path("biz/agent/teable/my/follow-save")
    assert routes._validate_path("user/contacts/entries")
    assert routes._validate_path("file/upload")
    assert not routes._validate_path("biz/agent/teable/my/../admin")
    assert not routes._validate_path("biz/agent/teable/my\\..\\admin")
    assert not routes._validate_path("admin/users")


def test_prepare_body_injects_local_uuid_and_removes_spoof() -> None:
    user = SimpleNamespace(id=uuid.uuid4())
    body = json.dumps(
        {"user_id": "forged", "user_email": "x@y", "record_id": "rec-1"}
    ).encode()

    prepared, error = routes._prepare_body(
        None,  # type: ignore[arg-type]
        tenant_id=uuid.uuid4(),
        path="biz/agent/teable/my/follow-save",
        body=body,
        current_user=user,  # type: ignore[arg-type]
    )

    assert error is None
    payload = json.loads(prepared)
    assert payload["user_id"] == str(user.id)
    assert "user_email" not in payload
    assert payload["record_id"] == "rec-1"


def test_signed_url_roundtrip() -> None:
    file_id = str(uuid.uuid4())
    tenant_id = uuid.uuid4()

    url, expires = routes._signed_download_url(file_id, tenant_id)
    query = parse_qs(urlparse(url).query)

    assert int(query["expires"][0]) == expires
    assert expires > 1_000_000_000
    assert routes._verify_signature(
        file_id=file_id,
        tenant_id=tenant_id,
        expires=expires,
        signature=query["signature"][0],
    )
    assert not routes._verify_signature(
        file_id=file_id,
        tenant_id=tenant_id,
        expires=expires,
        signature="bad",
    )


def test_signed_url_uses_request_origin_when_public_base_missing() -> None:
    file_id = str(uuid.uuid4())
    tenant_id = uuid.uuid4()

    url, _ = routes._signed_download_url(
        file_id,
        tenant_id,
        public_base_url="http://172.16.198.71:8010/",
    )

    assert url.startswith("http://172.16.198.71:8010/api/v1/")


def test_public_base_url_keeps_proxy_port() -> None:
    request = SimpleNamespace(
        headers={
            "host": "172.16.198.71",
            "x-forwarded-host": "172.16.198.71:5173",
            "x-forwarded-proto": "http",
        },
        url=SimpleNamespace(scheme="http"),
        base_url="http://api:8000/",
    )

    assert (
        routes._public_base_url(request) == "http://172.16.198.71:5173"
    )


def test_success_wrapper_keeps_business_payload() -> None:
    response = httpx.Response(200, json={"ok": True, "total": 1})

    wrapped = routes._json_success(response)
    payload = json.loads(wrapped.body)

    assert wrapped.status_code == 200
    assert payload["code"] == "0"
    assert payload["data"] == {"ok": True, "total": 1}


def test_upstream_error_maps_business_code() -> None:
    response = httpx.Response(
        422,
        json={"ok": False, "error_code": "export_status_invalid", "message": "bad"},
    )

    mapped = routes._json_error_from_upstream(response)
    payload = json.loads(mapped.body)

    assert mapped.status_code == 200
    assert payload["code"] == "export_status_invalid"
    assert payload["message"] == "bad"
