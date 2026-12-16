from __future__ import annotations

import asyncio
import re
import uuid
from pathlib import Path
from typing import Any

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.modules.gateway.application import admin_service, routing_service
from app.modules.gateway.application.schemas import (
    ProviderCreate,
    ProviderKeyIn,
    ProviderRequestHeader,
    ProviderUpdate,
)
from app.modules.gateway.domain.balance import probe_provider_key_balance
from app.modules.gateway.domain.crypto import encrypt_secret
from app.modules.gateway.domain.errors import GatewayHttpError
from app.modules.gateway.domain.model_catalog import discover_upstream_models
from app.modules.gateway.domain.request_headers import (
    decode_request_headers,
    encrypt_request_headers,
)
from app.modules.gateway.infrastructure.models import GatewayBase, Provider


def test_gateway_migration_revisions_fit_alembic_version_column() -> None:
    versions_dir = (
        Path(__file__).resolve().parents[2]
        / "app"
        / "modules"
        / "gateway"
        / "migrations"
        / "versions"
    )
    migration_files = sorted(versions_dir.glob("*.py"))
    assert migration_files
    for migration_file in migration_files:
        source = migration_file.read_text(encoding="utf-8")
        match = re.search(r'^revision\s*=\s*"([^"]+)"', source, re.MULTILINE)
        assert match is not None, migration_file.name
        assert len(match.group(1)) <= 32, (
            f"{migration_file.name}: revision {match.group(1)!r} exceeds "
            "alembic version_num VARCHAR(32)"
        )


@pytest.fixture()
def gateway_sqlite_db() -> Session:
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        execution_options={"schema_translate_map": {"gateway": None}},
    )
    GatewayBase.metadata.create_all(engine)
    session_local = sessionmaker(bind=engine, expire_on_commit=False)
    session = session_local()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _run(coro: Any) -> Any:
    return asyncio.run(coro)


def test_provider_request_headers_are_encrypted_masked_and_preserved(
    gateway_sqlite_db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        admin_service,
        "commit_and_rebind",
        lambda db, _tenant_id: db.commit(),
    )
    tenant_id = uuid.uuid4()
    secret = "Bearer top-secret-provider-token"

    created = admin_service.create_provider(
        gateway_sqlite_db,
        tenant_id,
        ProviderCreate(
            name="Custom Relay",
            slug="custom-relay",
            vendor="openai",
            protocol="openai_compatible",
            base_url="https://relay.example.com/v1",
            keys=[
                ProviderKeyIn(
                    label="Primary",
                    api_key="sk-provider-primary-key",
                )
            ],
            models=["gpt-6-luna"],
            request_headers=[
                ProviderRequestHeader(name="New-Api-User", value="294"),
                ProviderRequestHeader(name="Authorization", value=secret),
            ],
            balance_method="POST",
        ),
    )

    assert created.balance_method == "POST"
    headers_by_name = {h.name: h.value for h in created.request_headers}
    assert headers_by_name["New-Api-User"] == "294"
    assert headers_by_name["Authorization"] != secret
    assert "***" in headers_by_name["Authorization"]
    assert secret not in created.model_dump_json()

    row = (
        gateway_sqlite_db.query(Provider)
        .filter(Provider.tenant_id == tenant_id, Provider.id == created.id)
        .one()
    )
    assert "top-secret-provider-token" not in row.request_headers_encrypted
    assert dict(decode_request_headers(row.request_headers_encrypted)) == {
        "New-Api-User": "294",
        "Authorization": secret,
    }

    updated = admin_service.update_provider(
        gateway_sqlite_db,
        tenant_id,
        created.id,
        ProviderUpdate(
            request_headers=[
                ProviderRequestHeader(name="New-Api-User", value="300"),
                ProviderRequestHeader(
                    name="Authorization",
                    value=headers_by_name["Authorization"],
                ),
            ],
            balance_method="GET",
        ),
    )
    assert updated.balance_method == "GET"
    updated_headers = {h.name: h.value for h in updated.request_headers}
    assert updated_headers["New-Api-User"] == "300"
    assert updated_headers["Authorization"] != secret
    gateway_sqlite_db.expire_all()
    row = (
        gateway_sqlite_db.query(Provider)
        .filter(Provider.tenant_id == tenant_id, Provider.id == created.id)
        .one()
    )
    assert dict(decode_request_headers(row.request_headers_encrypted)) == {
        "New-Api-User": "300",
        "Authorization": secret,
    }

    admin_service.update_provider(
        gateway_sqlite_db,
        tenant_id,
        created.id,
        ProviderUpdate(
            request_headers=[
                ProviderRequestHeader(name="New-Api-User", value="300"),
            ]
        ),
    )
    gateway_sqlite_db.expire_all()
    row = (
        gateway_sqlite_db.query(Provider)
        .filter(Provider.tenant_id == tenant_id, Provider.id == created.id)
        .one()
    )
    assert decode_request_headers(row.request_headers_encrypted) == [
        ("New-Api-User", "300")
    ]


def test_provider_request_header_validation_rejects_duplicates_and_injection(
    gateway_sqlite_db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        admin_service,
        "commit_and_rebind",
        lambda db, _tenant_id: db.commit(),
    )
    with pytest.raises(GatewayHttpError) as exc:
        admin_service.create_provider(
            gateway_sqlite_db,
            uuid.uuid4(),
            ProviderCreate(
                name="Duplicate Header Relay",
                slug="duplicate-header-relay",
                request_headers=[
                    ProviderRequestHeader(name="X-Trace-Id", value="a"),
                    ProviderRequestHeader(name="x-trace-id", value="b"),
                ],
            ),
        )
    assert exc.value.status_code == 422

    with pytest.raises(ValidationError):
        ProviderRequestHeader(name="X-Bad", value="ok\r\nInjected: 1")
    with pytest.raises(ValidationError):
        ProviderRequestHeader(name="X-Bad Header", value="ok")


def test_balance_probe_supports_get_post_and_custom_headers() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"data": {"balance": 12.5}})

    async def probe(
        method: str,
        headers: dict[str, str],
    ) -> Any:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handler)
        ) as client:
            return await probe_provider_key_balance(
                balance_url="https://relay.example.com/api/balance",
                balance_path="data.balance",
                balance_method=method,
                balance_token_encrypted="",
                request_headers=headers,
                protocol="openai_compatible",
                base_url="https://relay.example.com/v1",
                vendor="custom",
                extra_config={},
                api_key_encrypted=encrypt_secret("sk-balance-test-key"),
                key_position=0,
                http_client=client,
            )

    post_res = _run(
        probe(
            "POST",
            {
                "New-Api-User": "294",
                "authorization": "Custom balance-token",
            },
        )
    )
    assert post_res.ok and post_res.numeric == pytest.approx(12.5)
    assert seen[-1].method == "POST"
    assert seen[-1].headers["new-api-user"] == "294"
    assert seen[-1].headers["authorization"] == "Custom balance-token"
    assert seen[-1].content == b"{}"

    get_res = _run(probe("GET", {"New-Api-User": "294"}))
    assert get_res.ok and get_res.numeric == pytest.approx(12.5)
    assert seen[-1].method == "GET"
    assert seen[-1].headers["new-api-user"] == "294"
    assert seen[-1].headers["authorization"] == "Bearer sk-balance-test-key"
    assert seen[-1].headers["accept"] == "application/json"


def test_routing_passes_request_headers_to_chat_stream_and_embeddings(
    gateway_sqlite_db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: list[tuple[str, dict[str, Any]]] = []

    async def fake_acompletion(**kwargs: Any) -> Any:
        captured.append(("completion", kwargs))
        if kwargs.get("stream"):

            async def chunks() -> Any:
                yield {"choices": []}

            return chunks()
        return {"choices": [{"message": {"role": "assistant", "content": "ok"}}]}

    async def fake_aembedding(**kwargs: Any) -> Any:
        captured.append(("embedding", kwargs))
        return {"data": [{"embedding": [0.1, 0.2], "index": 0}], "model": "embed-test"}

    monkeypatch.setattr(routing_service.litellm, "acompletion", fake_acompletion)
    monkeypatch.setattr(routing_service.litellm, "aembedding", fake_aembedding)

    candidate = routing_service.RouteCandidate(
        provider_id=uuid.uuid4(),
        provider_slug="custom-relay",
        provider_name="Custom Relay",
        protocol="openai_compatible",
        base_url="https://relay.example.com/v1",
        api_key_encrypted=encrypt_secret("sk-routing-test"),
        timeout_seconds=10.0,
        extra_config={},
        model_id="gpt-6-luna",
        request_headers={"New-Api-User": "294"},
    )

    chat_res = _run(
        routing_service.call_upstream_non_stream(
            candidate,
            {
                "model": "custom-relay/gpt-6-luna",
                "messages": [{"role": "user", "content": "hello"}],
            },
        )
    )
    assert chat_res["choices"][0]["message"]["content"] == "ok"
    assert captured[-1][0] == "completion"
    assert captured[-1][1]["extra_headers"] == {"New-Api-User": "294"}

    async def collect_stream() -> list[dict[str, Any]]:
        output = []
        async for chunk in routing_service.call_upstream_stream(
            candidate,
            {
                "model": "custom-relay/gpt-6-luna",
                "messages": [{"role": "user", "content": "hello"}],
            },
        ):
            output.append(chunk)
        return output

    stream_chunks = _run(collect_stream())
    assert stream_chunks == [{"choices": []}]
    assert captured[-1][0] == "completion"
    assert captured[-1][1]["stream"] is True
    assert captured[-1][1]["extra_headers"] == {"New-Api-User": "294"}

    tenant_id = uuid.uuid4()
    provider = Provider(
        tenant_id=tenant_id,
        name="Embedding Relay",
        slug="embed-relay",
        vendor="openai",
        protocol="openai_compatible",
        base_url="https://relay.example.com/v1",
        api_key_encrypted=encrypt_secret("sk-embedding-test"),
        api_key_masked="sk-e***test",
        request_headers_encrypted=encrypt_request_headers(
            [("New-Api-User", "294")]
        ),
        models=["embed-test"],
    )
    gateway_sqlite_db.add(provider)
    gateway_sqlite_db.commit()

    embedding_res = _run(
        routing_service.execute_embeddings(
            gateway_sqlite_db,
            tenant_id,
            {"model": "embed-relay/embed-test", "input": ["hello"]},
            None,
        )
    )
    assert embedding_res["_provider_slug"] == "embed-relay"
    assert captured[-1][0] == "embedding"
    assert captured[-1][1]["extra_headers"] == {"New-Api-User": "294"}


def test_model_discovery_sends_custom_headers_and_scrubs_auth_errors() -> None:
    seen_headers: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen_headers.update(dict(request.headers))
        return httpx.Response(
            200,
            json={"data": [{"id": "gpt-6-luna", "owned_by": "openai"}]},
        )

    async def discover() -> dict[str, Any]:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handler)
        ) as client:
            return await discover_upstream_models(
                protocol="openai_compatible",
                vendor="openai",
                base_url="https://api.openai.com/v1",
                api_key="",
                request_headers={
                    "New-Api-User": "294",
                    "Authorization": "Bearer custom-discovery-secret",
                },
                credential_source="draft_key",
                http_client=client,
            )

    result = _run(discover())
    assert result["source"] == "upstream"
    assert seen_headers["new-api-user"] == "294"
    assert seen_headers["authorization"] == "Bearer custom-discovery-secret"

    def auth_error_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            401,
            text=f"rejected {request.headers.get('authorization', '')}",
        )

    async def discover_auth_error() -> dict[str, Any]:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(auth_error_handler)
        ) as client:
            return await discover_upstream_models(
                protocol="openai_compatible",
                vendor="openai",
                base_url="https://api.openai.com/v1",
                api_key="",
                request_headers={
                    "Authorization": "Bearer custom-discovery-secret",
                },
                credential_source="draft_key",
                http_client=client,
            )

    error_result = _run(discover_auth_error())
    assert error_result["source"] == "catalog_fallback"
    assert error_result["warning_code"] == "UPSTREAM_AUTH_FAILED"
    assert "custom-discovery-secret" not in (error_result["upstream_error"] or "")
