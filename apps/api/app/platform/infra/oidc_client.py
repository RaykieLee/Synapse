from collections.abc import Mapping
from typing import Any

import httpx2
from authlib.integrations.httpx_client import AsyncOAuth2Client
from authlib.oidc.core import CodeIDToken
from joserfc import jwt
from joserfc.jwk import KeySet

from app.platform.application.connections import get_connection_secret
from app.platform.core.identity_models import SocialClient


class OIDCProtocolError(Exception):
    pass


class OIDCClient:
    def __init__(
        self,
        connection: SocialClient,
        *,
        transport: httpx2.AsyncBaseTransport | None = None,
        client_secret: str | None = None,
    ) -> None:
        self.connection = connection
        self.transport = transport
        self.http = AsyncOAuth2Client(
            client_id=connection.client_id,
            client_secret=(
                client_secret
                if client_secret is not None
                else get_connection_secret(connection, "client_secret")
            ),
            scope=connection.scopes or "openid profile email",
            code_challenge_method="S256",
            timeout=10.0,
            transport=transport,
        )
        self.metadata: dict[str, Any] | None = None
        self.jwks: KeySet | None = None

    async def discover(self) -> dict[str, Any]:
        issuer = (self.connection.issuer or "").rstrip("/")
        discovery_url = self.connection.discovery_url or (
            f"{issuer}/.well-known/openid-configuration"
        )
        try:
            response = await self.http.request(
                "GET", discovery_url, withhold_token=True
            )
            response.raise_for_status()
            metadata: dict[str, Any] = dict(response.json())
        except Exception as exc:
            raise OIDCProtocolError("OIDC discovery failed") from exc
        if metadata.get("issuer") != self.connection.issuer:
            raise OIDCProtocolError("OIDC issuer does not match the configured issuer")
        required = (
            "authorization_endpoint",
            "token_endpoint",
            "jwks_uri",
        )
        if any(not metadata.get(key) for key in required):
            raise OIDCProtocolError("OIDC discovery document is incomplete")
        self.metadata = metadata
        try:
            keys_response = await self.http.request(
                "GET", metadata["jwks_uri"], withhold_token=True
            )
            keys_response.raise_for_status()
            self.jwks = KeySet.import_key_set(keys_response.json())
        except Exception as exc:
            raise OIDCProtocolError("OIDC signing keys are unavailable") from exc
        return metadata

    async def authorization_url(
        self,
        *,
        redirect_uri: str,
        state: str,
        nonce: str,
        code_verifier: str,
    ) -> str:
        metadata = self.metadata or await self.discover()
        try:
            authorization, _ = self.http.create_authorization_url(
                metadata["authorization_endpoint"],
                redirect_uri=redirect_uri,
                response_type="code",
                scope=self.connection.scopes or "openid profile email",
                state=state,
                nonce=nonce,
                code_verifier=code_verifier,
            )
        except Exception as exc:
            raise OIDCProtocolError(
                "OIDC authorization request could not be created"
            ) from exc
        return str(authorization)

    async def exchange_code(
        self,
        *,
        code: str,
        redirect_uri: str,
        code_verifier: str,
        nonce: str,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        metadata = self.metadata or await self.discover()
        try:
            token = await self.http.fetch_token(
                metadata["token_endpoint"],
                grant_type="authorization_code",
                code=code,
                redirect_uri=redirect_uri,
                code_verifier=code_verifier,
            )
            if self.jwks is None:
                raise OIDCProtocolError("OIDC signing keys are unavailable")
            supported = metadata.get("id_token_signing_alg_values_supported") or [
                "RS256"
            ]
            algorithms = [
                algorithm
                for algorithm in supported
                if algorithm
                in {
                    "RS256",
                    "RS384",
                    "RS512",
                    "PS256",
                    "PS384",
                    "PS512",
                    "ES256",
                    "ES384",
                    "ES512",
                    "EdDSA",
                }
            ]
            if not algorithms:
                raise OIDCProtocolError("OIDC signing algorithm is unsupported")
            decoded = jwt.decode(token["id_token"], self.jwks, algorithms=algorithms)
            claims = CodeIDToken(
                decoded.claims,
                decoded.header,
                options={
                    "iss": {"value": self.connection.issuer},
                    "aud": {"value": self.connection.client_id},
                },
                params={
                    "client_id": self.connection.client_id,
                    "nonce": nonce,
                    "access_token": token.get("access_token"),
                },
            )
            claims.validate()
        except Exception as exc:
            raise OIDCProtocolError("OIDC authorization response is invalid") from exc
        claims_data = dict(claims)
        if not claims_data.get("sub"):
            raise OIDCProtocolError("OIDC identity subject is missing")
        return token, claims_data

    async def fetch_userinfo(self, *, subject: str) -> dict[str, Any]:
        metadata = self.metadata or await self.discover()
        endpoint = metadata.get("userinfo_endpoint")
        if not endpoint:
            return {}
        try:
            response = await self.http.get(endpoint)
            response.raise_for_status()
            result = response.json()
        except Exception as exc:
            raise OIDCProtocolError("OIDC user profile could not be read") from exc
        if not isinstance(result, dict) or result.get("sub") != subject:
            raise OIDCProtocolError(
                "OIDC user profile subject does not match the ID token"
            )
        return {
            key: value
            for key, value in result.items()
            if key not in {"iss", "sub", "aud", "nonce", "exp", "iat", "azp"}
        }

    async def test_connection(self) -> None:
        await self.discover()

    async def close(self) -> None:
        await self.http.aclose()


def mapped_claim(
    claims: Mapping[str, Any], mapping: Mapping[str, Any], field: str
) -> Any:
    path = mapping.get(field, field)
    if not isinstance(path, str) or not path:
        return None
    value: Any = claims
    for segment in path.split("."):
        if not isinstance(value, Mapping):
            return None
        value = value.get(segment)
    return value
