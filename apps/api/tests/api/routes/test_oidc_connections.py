import time
import uuid
from contextlib import nullcontext
from urllib.parse import parse_qs, urlsplit

import httpx2
import pytest
from fastapi.testclient import TestClient
from joserfc import jwt
from joserfc.jwk import RSAKey
from sqlmodel import Session, delete, select

from app.api.deps import get_db
from app.core.config import settings
from app.core.mfa import decrypt_secret
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import EnterpriseOidcIdentity, SocialClient, User
from app.platform.infra import identity_router
from app.platform.infra.oidc_client import OIDCClient
from app.platform.tenant_uow import PlatformTenantUnitOfWork
from tests.platform.identity_runtime_support import identity_runtime_engine


def test_oidc_connection_crud_masks_and_preserves_secrets(
    client: TestClient,
    db: Session,
    superuser_token_headers: dict[str, str],
) -> None:
    code = f"oidc-{uuid.uuid4().hex[:12]}"
    response = client.post(
        f"{settings.API_V1_STR}/social/clients",
        headers=superuser_token_headers,
        json={
            "name": "OIDC route test",
            "social_type": "oidc",
            "user_type": "member",
            "client_id": "test-client",
            "client_secret": "login-secret-for-test",
            "sync_client_id": "directory-client",
            "sync_client_secret": "directory-secret-for-test",
            "protocol": "oidc",
            "code": code,
            "issuer": "https://idp.example/realms/test",
            "login_enabled": True,
            "auto_provision": True,
            "sync_enabled": True,
            "sync_use_login_credentials": False,
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["client_secret"] == "******"
    assert body["sync_client_secret"] == "******"
    connection_id = body["id"]

    try:
        with PlatformTenantUnitOfWork(
            db, uuid.UUID(body["tenant_id"]), privileged=True
        ):
            connection = db.get(SocialClient, uuid.UUID(connection_id))
            assert connection is not None
            login_secret = connection.client_secret
            sync_secret = connection.sync_client_secret
            assert decrypt_secret(login_secret) == "login-secret-for-test"
            assert decrypt_secret(sync_secret) == "directory-secret-for-test"

        updated = client.patch(
            f"{settings.API_V1_STR}/social/clients/{connection_id}",
            headers=superuser_token_headers,
            json={"client_secret": "******", "sync_client_secret": ""},
        )
        assert updated.status_code == 200
        assert updated.json()["client_secret"] == "******"
        assert updated.json()["sync_client_secret"] == "******"

        with PlatformTenantUnitOfWork(
            db, uuid.UUID(body["tenant_id"]), privileged=True
        ):
            connection = db.get(SocialClient, uuid.UUID(connection_id))
            assert connection is not None
            assert connection.client_secret == login_secret
            assert connection.sync_client_secret == sync_secret

        discovery = client.get(f"{settings.API_V1_STR}/login/oidc/connections")
        assert discovery.status_code == 200
        public_connection = next(
            item for item in discovery.json() if item["code"] == code
        )
        assert public_connection["id"] == connection_id
        assert public_connection["login_url"].endswith(f"/login/oidc/{code}")
        assert "client_secret" not in public_connection
    finally:
        deleted = client.delete(
            f"{settings.API_V1_STR}/social/clients/{connection_id}",
            headers=superuser_token_headers,
        )
        assert deleted.status_code == 204


@pytest.mark.parametrize("runtime_role", [False, True])
def test_oidc_callback_jit_cookie_binding_and_atomic_ticket_replay(
    client: TestClient,
    db: Session,
    superuser_token_headers: dict[str, str],
    monkeypatch,
    runtime_role,
) -> None:
    code = f"oidc-flow-{uuid.uuid4().hex[:12]}"
    email = f"oidc-{uuid.uuid4().hex}@example.com"
    issuer = "https://test-keycloak.example.com/realms/oa"
    signing_key = RSAKey.generate_key(
        2048, parameters={"kid": "route-key", "use": "sig"}
    )
    expected_nonce = ""

    async def handler(request: httpx2.Request) -> httpx2.Response:
        if request.url.path.endswith("openid-configuration"):
            return httpx2.Response(
                200,
                json={
                    "issuer": issuer,
                    "authorization_endpoint": f"{issuer}/auth",
                    "token_endpoint": f"{issuer}/token",
                    "jwks_uri": f"{issuer}/certs",
                    "id_token_signing_alg_values_supported": ["RS256"],
                },
            )
        if request.url.path.endswith("certs"):
            return httpx2.Response(200, json={"keys": [signing_key.as_dict()]})
        if request.url.path.endswith("token"):
            claims = {
                "iss": issuer,
                "sub": code,
                "aud": "route-client",
                "exp": int(time.time()) + 300,
                "iat": int(time.time()),
                "nonce": expected_nonce,
                "email": email,
                "name": "OIDC route person",
                "sync_source": "OA",
            }
            return httpx2.Response(
                200,
                json={
                    "access_token": "mock-upstream-access-token",
                    "token_type": "Bearer",
                    "id_token": jwt.encode(
                        {"alg": "RS256", "kid": "route-key"}, claims, signing_key
                    ),
                },
            )
        raise AssertionError("Unexpected OIDC request")

    monkeypatch.setattr(
        identity_router,
        "OIDCClient",
        lambda connection: OIDCClient(
            connection, transport=httpx2.MockTransport(handler)
        ),
    )
    response = client.post(
        f"{settings.API_V1_STR}/social/clients",
        headers=superuser_token_headers,
        json={
            "name": "OIDC callback test",
            "code": code,
            "protocol": "oidc",
            "social_type": "keycloak",
            "client_id": "route-client",
            "client_secret": "route-test-secret",
            "issuer": issuer,
            "redirect_uri": "http://testserver/api/v1/login/enterprise-oidc/callback",
            "login_enabled": True,
            "auto_provision": True,
            "required_source": "OA",
            "claim_mapping": {"source": "sync_source"},
        },
    )
    assert response.status_code == 200
    connection_id = uuid.UUID(response.json()["id"])
    tenant_id = uuid.UUID(response.json()["tenant_id"])

    def set_nonce(value):
        nonlocal expected_nonce
        expected_nonce = value

    role_scope = identity_runtime_engine() if runtime_role else nullcontext()
    with role_scope as runtime_engine:
        if runtime_engine is not None:

            def runtime_database():
                with Session(runtime_engine) as session:
                    yield session

            client.app.dependency_overrides[get_db] = runtime_database
        try:
            _exercise_oidc_callback(
                client, db, code, issuer, email, tenant_id, set_nonce
            )
        finally:
            client.app.dependency_overrides.pop(get_db, None)
            with PlatformTenantUnitOfWork(db, tenant_id, privileged=True):
                db.exec(
                    delete(ExternalObjectBinding).where(
                        ExternalObjectBinding.connection_id == connection_id
                    )
                )
                db.exec(delete(SocialClient).where(SocialClient.id == connection_id))
                db.exec(delete(User).where(User.email == email))
                db.commit()


def _exercise_oidc_callback(client, db, code, issuer, email, tenant_id, set_nonce):
    start = client.get(
        f"{settings.API_V1_STR}/login/oidc/{code}", follow_redirects=False
    )
    assert start.status_code == 302
    query = parse_qs(urlsplit(start.headers["location"]).query)
    set_nonce(query["nonce"][0])
    state_value = query["state"][0]
    assert query["code_challenge_method"] == ["S256"]
    callback_url = f"{settings.API_V1_STR}/login/enterprise-oidc/callback"
    params = {"state": state_value, "code": "mock-authorization-code"}
    callback = client.get(callback_url, params=params, follow_redirects=False)
    assert callback.status_code == 302
    ticket = parse_qs(urlsplit(callback.headers["location"]).query)[
        "enterprise_ticket"
    ][0]
    with TestClient(client.app) as another_browser:
        stolen = another_browser.post(
            f"{settings.API_V1_STR}/login/oidc/exchange", json={"ticket": ticket}
        )
        assert stolen.status_code == 400
    exchanged = client.post(
        f"{settings.API_V1_STR}/login/oidc/exchange", json={"ticket": ticket}
    )
    assert exchanged.status_code == 200, exchanged.text
    token_headers = {"Authorization": f"Bearer {exchanged.json()['access_token']}"}
    me = client.get(f"{settings.API_V1_STR}/users/me", headers=token_headers)
    assert me.status_code == 200
    assert me.json()["email"] == email
    assert me.json()["is_superuser"] is False
    replay = client.post(
        f"{settings.API_V1_STR}/login/oidc/exchange", json={"ticket": ticket}
    )
    assert replay.status_code == 400
    replay_state = client.get(callback_url, params=params, follow_redirects=False)
    assert replay_state.status_code == 400
    repeat_start = client.get(
        f"{settings.API_V1_STR}/login/oidc/{code}", follow_redirects=False
    )
    repeat_query = parse_qs(urlsplit(repeat_start.headers["location"]).query)
    set_nonce(repeat_query["nonce"][0])
    repeat_callback = client.get(
        callback_url,
        params={"state": repeat_query["state"][0], "code": "next-code"},
        follow_redirects=False,
    )
    assert "enterprise_ticket" in repeat_callback.headers["location"]
    with PlatformTenantUnitOfWork(db, tenant_id, privileged=True):
        identities = db.exec(
            select(EnterpriseOidcIdentity).where(
                EnterpriseOidcIdentity.issuer == issuer,
                EnterpriseOidcIdentity.subject == code,
            )
        ).all()
        assert len(identities) == 1
