import base64
import time
import uuid
from urllib.parse import parse_qs, urlsplit

import httpx2 as httpx
import pytest
from joserfc import jwt
from joserfc.jwk import RSAKey

from app.platform.application.connections import (
    apply_connection_update,
    ensure_connection_unique,
    mask_connection,
)
from app.platform.application.external_provisioning import provision_person
from app.platform.core.external_identity_contracts import (
    ExternalIdentityError,
    ExternalPerson,
)
from app.platform.core.identity_models import (
    SocialClient,
    SocialClientCreate,
    SocialClientUpdate,
)
from app.platform.infra import oidc_client
from app.platform.infra.oidc_client import OIDCClient, OIDCProtocolError


@pytest.mark.anyio
async def test_oidc_discovery_and_authorization_use_mock_transport(monkeypatch) -> None:
    issuer = "https://idp.example/realms/demo"
    seen: list[str] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        if request.url.path.endswith("openid-configuration"):
            return httpx.Response(
                200,
                json={
                    "issuer": issuer,
                    "authorization_endpoint": f"{issuer}/protocol/openid-connect/auth",
                    "token_endpoint": f"{issuer}/protocol/openid-connect/token",
                    "jwks_uri": f"{issuer}/protocol/openid-connect/certs",
                },
            )
        if request.url.path.endswith("certs"):
            return httpx.Response(
                200,
                json={
                    "keys": [
                        {
                            "kty": "oct",
                            "k": base64.urlsafe_b64encode(b"test mock oidc jwk key")
                            .rstrip(b"=")
                            .decode(),
                            "use": "sig",
                            "alg": "HS256",
                            "kid": "mock-key",
                        }
                    ]
                },
            )
        return httpx.Response(404)

    monkeypatch.setattr(oidc_client, "get_connection_secret", lambda *_: "mock-secret")
    connection = SocialClient(
        name="Mock OIDC",
        social_type="oidc",
        user_type="member",
        client_id="mock-client",
        client_secret="encrypted-secret",
        protocol="oidc",
        issuer=issuer,
    )
    client = OIDCClient(connection, transport=httpx.MockTransport(handler))
    try:
        url = await client.authorization_url(
            redirect_uri="https://synapse.example/api/v1/login/oidc/demo/callback",
            state="state-value",
            nonce="nonce-value",
            code_verifier="verifier-value-which-is-long-enough-for-pkce",
        )
    finally:
        await client.close()

    query = parse_qs(urlsplit(url).query)
    assert query["state"] == ["state-value"]
    assert query["nonce"] == ["nonce-value"]
    assert query["code_challenge_method"] == ["S256"]
    assert query["code_challenge"] != ["verifier-value-which-is-long-enough-for-pkce"]
    assert len(seen) == 2


@pytest.mark.anyio
async def test_oidc_discovery_rejects_issuer_mismatch(monkeypatch) -> None:
    async def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"issuer": "https://unexpected.example"})

    monkeypatch.setattr(oidc_client, "get_connection_secret", lambda *_: "mock-secret")
    connection = SocialClient(
        name="Mock OIDC",
        social_type="oidc",
        user_type="member",
        client_id="mock-client",
        protocol="oidc",
        issuer="https://idp.example",
    )
    client = OIDCClient(connection, transport=httpx.MockTransport(handler))
    try:
        with pytest.raises(OIDCProtocolError, match="issuer"):
            await client.discover()
    finally:
        await client.close()


def test_connection_secrets_are_masked() -> None:
    connection = SocialClient(
        name="Mock OIDC",
        social_type="oidc",
        user_type="member",
        client_id="mock-client",
        client_secret="ciphertext-one",
        sync_client_secret="ciphertext-two",
        protocol="oidc",
        issuer="https://idp.example",
    )

    public = mask_connection(connection)

    assert public.client_secret == "******"
    assert public.sync_client_secret == "******"


def test_oidc_code_and_legacy_type_uniqueness_are_scoped_correctly() -> None:
    class Result:
        def first(self):
            return None

    class FakeSession:
        def __init__(self) -> None:
            self.statements = []

        def exec(self, statement):
            self.statements.append(statement)
            return Result()

    session = FakeSession()
    oidc_data = SocialClientCreate(
        name="Connection",
        social_type="same-type",
        user_type="same-user-type",
        client_id="client-a",
        protocol="oidc",
        code="external-login",
        issuer="https://idp.example",
    )
    legacy_data = SocialClientCreate(
        name="Legacy",
        social_type="same-type",
        user_type="same-user-type",
        client_id="client-b",
    )

    ensure_connection_unique(
        session=session, tenant_id=uuid.UUID(int=1), connection=oidc_data
    )
    ensure_connection_unique(
        session=session, tenant_id=uuid.UUID(int=1), connection=legacy_data
    )

    assert len(session.statements) == 2


def test_blank_or_masked_secret_update_preserves_ciphertext(monkeypatch) -> None:
    class Result:
        def first(self):
            return None

    class FakeSession:
        def exec(self, _statement):
            return Result()

    monkeypatch.setattr(
        "app.platform.application.connections.encrypt_secret",
        lambda value: f"encrypted:{value}",
    )
    connection = SocialClient(
        name="Connection",
        social_type="oidc",
        user_type="member",
        client_id="client-a",
        client_secret="encrypted:keep-login",
        sync_client_secret="encrypted:keep-sync",
        protocol="oidc",
        code="connection-a",
        issuer="https://idp.example",
        is_active=True,
        login_enabled=True,
    )

    apply_connection_update(
        session=FakeSession(),
        tenant_id=connection.tenant_id,
        connection=connection,
        data=SocialClientUpdate(client_secret="******", sync_client_secret=""),
    )

    assert connection.client_secret == "encrypted:keep-login"
    assert connection.sync_client_secret == "encrypted:keep-sync"


def test_provision_rejects_missing_email_before_account_lookup() -> None:
    class FakeSession:
        def get_bind(self):
            raise AssertionError("database access should not occur")

    connection = SocialClient(
        name="Connection",
        social_type="oidc",
        user_type="member",
        client_id="client-a",
        protocol="oidc",
        code="connection-a",
        issuer="https://idp.example",
        is_active=True,
        login_enabled=True,
    )
    person = ExternalPerson(
        external_id="subject-1",
        subject="subject-1",
        email=None,
        display_name="External Person",
    )

    with pytest.raises(ExternalIdentityError, match="no email"):
        provision_person(
            FakeSession(), connection, person, allow_create=True, login=True
        )


@pytest.mark.anyio
@pytest.mark.parametrize("invalid_claim", [None, "iss", "aud", "nonce", "exp"])
async def test_authorization_code_exchange_validates_signed_identity(
    monkeypatch, invalid_claim
) -> None:
    issuer = "https://idp.example.com/realms/demo"
    key = RSAKey.generate_key(
        2048, parameters={"kid": "test-signing-key", "use": "sig"}
    )
    claims = {
        "iss": issuer,
        "sub": "external-person",
        "aud": "test-client",
        "nonce": "expected-nonce",
        "iat": int(time.time()),
        "exp": int(time.time()) + 300,
    }
    if invalid_claim == "exp":
        claims["exp"] = int(time.time()) - 300
    elif invalid_claim:
        claims[invalid_claim] = "unexpected-value"
    signed = jwt.encode({"alg": "RS256", "kid": "test-signing-key"}, claims, key)

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("openid-configuration"):
            return httpx.Response(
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
            return httpx.Response(200, json={"keys": [key.as_dict()]})
        if request.url.path.endswith("token"):
            body = parse_qs(request.content.decode())
            assert body["code_verifier"] == ["test-pkce-verifier"]
            assert body["grant_type"] == ["authorization_code"]
            return httpx.Response(
                200,
                json={
                    "access_token": "external-access-token",
                    "token_type": "Bearer",
                    "id_token": signed,
                },
            )
        raise AssertionError("Unexpected protocol request")

    monkeypatch.setattr(oidc_client, "get_connection_secret", lambda *_: "test-secret")
    connection = SocialClient(
        name="Test", social_type="keycloak", client_id="test-client", issuer=issuer
    )
    client = OIDCClient(connection, transport=httpx.MockTransport(handler))
    try:
        arguments = {
            "code": "authorization-code",
            "redirect_uri": "https://synapse.example.com/callback",
            "code_verifier": "test-pkce-verifier",
            "nonce": "expected-nonce",
        }
        if invalid_claim:
            with pytest.raises(OIDCProtocolError):
                await client.exchange_code(**arguments)
        else:
            _, validated = await client.exchange_code(**arguments)
            assert validated["sub"] == "external-person"
    finally:
        await client.close()


@pytest.mark.anyio
async def test_userinfo_cannot_replace_validated_subject(monkeypatch) -> None:
    async def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"sub": "another-person", "email": "other@example.com"}
        )

    monkeypatch.setattr(oidc_client, "get_connection_secret", lambda *_: "test-secret")
    connection = SocialClient(
        name="Test",
        social_type="keycloak",
        client_id="test-client",
        issuer="https://idp.example.com",
    )
    client = OIDCClient(connection, transport=httpx.MockTransport(handler))
    client.metadata = {"userinfo_endpoint": "https://idp.example.com/userinfo"}
    client.http.token = {"access_token": "test-access-token", "token_type": "Bearer"}
    try:
        with pytest.raises(OIDCProtocolError, match="subject"):
            await client.fetch_userinfo(subject="verified-person")
    finally:
        await client.close()
