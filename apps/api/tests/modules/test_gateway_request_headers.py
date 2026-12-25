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
    PlaygroundChatRequest,
    ProviderCreate,
    ProviderKeyCreate,
    ProviderKeyIn,
    ProviderKeyUpdate,
    ProviderModelDiscoverRequest,
    ProviderRequestHeader,
)
from app.modules.gateway.domain.balance import (
    BalanceQueryResult,
    probe_provider_key_balance,
)
from app.modules.gateway.domain.crypto import decrypt_secret, encrypt_secret
from app.modules.gateway.domain.errors import GatewayHttpError
from app.modules.gateway.domain.model_catalog import discover_upstream_models
from app.modules.gateway.domain.request_headers import (
    decode_request_headers,
    encrypt_request_headers,
)
from app.modules.gateway.infrastructure.models import (
    GatewayBase,
    Provider,
    ProviderKey,
)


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


def test_provider_key_request_headers_and_balance_config_are_independent(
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
    balance_secret = "balance-access-token"
    raw_balance_header = "raw-balance-query-token"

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
                    request_headers=[
                        ProviderRequestHeader(name="New-Api-User", value="294"),
                        ProviderRequestHeader(name="Authorization", value=secret),
                    ],
                    balance_request_headers=[
                        ProviderRequestHeader(name="New-Api-User", value="295"),
                        ProviderRequestHeader(
                            name="Authorization", value=raw_balance_header
                        ),
                    ],
                    balance_url="https://relay.example.com/api/balance-a",
                    balance_path="data.balance",
                    balance_method="POST",
                    balance_token=balance_secret,
                    low_balance_threshold=5.0,
                ),
                ProviderKeyIn(
                    label="Backup",
                    api_key="sk-provider-backup-key",
                    request_headers=[
                        ProviderRequestHeader(name="New-Api-User", value="300"),
                    ],
                    balance_url="https://relay.example.com/api/balance-b",
                    balance_path="data.personalBalance",
                    balance_method="GET",
                    low_balance_threshold=2.0,
                )
            ],
            models=["gpt-6-luna"],
        ),
    )

    assert len(created.keys) == 2
    primary, backup = created.keys
    assert primary.balance_url == "https://relay.example.com/api/balance-a"
    assert primary.balance_path == "data.balance"
    assert primary.balance_method == "POST"
    assert primary.low_balance_threshold == 5.0
    assert primary.has_balance_token
    assert balance_secret not in primary.model_dump_json()
    assert primary.balance_token_masked and balance_secret not in primary.balance_token_masked
    primary_headers = {h.name: h.value for h in primary.request_headers}
    assert primary_headers["New-Api-User"] == "294"
    assert primary_headers["Authorization"] != secret
    assert "***" in primary_headers["Authorization"]
    primary_balance_headers = {
        h.name: h.value for h in primary.balance_request_headers
    }
    assert primary_balance_headers["New-Api-User"] == "295"
    assert primary_balance_headers["Authorization"] != raw_balance_header
    assert "***" in primary_balance_headers["Authorization"]
    assert raw_balance_header not in created.model_dump_json()
    assert secret not in created.model_dump_json()

    assert backup.balance_url == "https://relay.example.com/api/balance-b"
    assert backup.balance_path == "data.personalBalance"
    assert backup.balance_method == "GET"
    assert backup.low_balance_threshold == 2.0
    assert {h.name: h.value for h in backup.request_headers} == {"New-Api-User": "300"}
    assert backup.balance_request_headers == []
    assert not backup.has_balance_token

    provider_payload = created.model_dump(mode="json")
    for provider_only_field in (
        "request_headers",
        "balance_request_headers",
        "balance_url",
        "balance_path",
        "balance_method",
        "low_balance_threshold",
    ):
        assert provider_only_field not in provider_payload

    rows = {
        row.id: row
        for row in gateway_sqlite_db.query(ProviderKey)
        .filter(ProviderKey.tenant_id == tenant_id)
        .all()
    }
    primary_row = rows[primary.id]
    backup_row = rows[backup.id]
    assert "top-secret-provider-token" not in primary_row.request_headers_encrypted
    assert balance_secret not in primary_row.balance_token_encrypted
    assert dict(decode_request_headers(primary_row.request_headers_encrypted)) == {
        "New-Api-User": "294",
        "Authorization": secret,
    }
    assert dict(
        decode_request_headers(primary_row.balance_request_headers_encrypted)
    ) == {
        "New-Api-User": "295",
        "Authorization": raw_balance_header,
    }
    assert dict(decode_request_headers(backup_row.request_headers_encrypted)) == {
        "New-Api-User": "300"
    }
    assert decode_request_headers(backup_row.balance_request_headers_encrypted) == []
    assert backup_row.balance_token_encrypted == ""

    updated = admin_service.update_provider_key(
        gateway_sqlite_db,
        tenant_id,
        created.id,
        primary.id,
        ProviderKeyUpdate(
            request_headers=[
                ProviderRequestHeader(name="New-Api-User", value="301"),
                ProviderRequestHeader(
                    name="Authorization",
                    value=primary_headers["Authorization"],
                ),
            ],
            balance_request_headers=[
                ProviderRequestHeader(name="New-Api-User", value="302"),
                ProviderRequestHeader(
                    name="Authorization",
                    value=primary_balance_headers["Authorization"],
                ),
            ],
            balance_url="https://relay.example.com/api/balance-new",
            balance_path="data.available_balance",
            balance_method="GET",
            low_balance_threshold=7.5,
        ),
    )
    assert updated.balance_url == "https://relay.example.com/api/balance-new"
    assert updated.balance_method == "GET"
    assert updated.low_balance_threshold == 7.5
    updated_headers = {h.name: h.value for h in updated.request_headers}
    assert updated_headers["New-Api-User"] == "301"
    assert updated_headers["Authorization"] != secret
    updated_balance_headers = {
        h.name: h.value for h in updated.balance_request_headers
    }
    assert updated_balance_headers["New-Api-User"] == "302"
    assert updated_balance_headers["Authorization"] != raw_balance_header
    gateway_sqlite_db.expire_all()
    primary_row = gateway_sqlite_db.get(ProviderKey, primary.id)
    backup_row = gateway_sqlite_db.get(ProviderKey, backup.id)
    assert primary_row is not None and backup_row is not None
    assert dict(decode_request_headers(primary_row.request_headers_encrypted)) == {
        "New-Api-User": "301",
        "Authorization": secret,
    }
    assert dict(
        decode_request_headers(primary_row.balance_request_headers_encrypted)
    ) == {
        "New-Api-User": "302",
        "Authorization": raw_balance_header,
    }
    assert primary_row.balance_token_masked == primary.balance_token_masked
    assert dict(decode_request_headers(backup_row.request_headers_encrypted)) == {
        "New-Api-User": "300"
    }
    assert backup_row.balance_url == "https://relay.example.com/api/balance-b"
    assert backup_row.low_balance_threshold == 2.0

    admin_service.update_provider_key(
        gateway_sqlite_db,
        tenant_id,
        created.id,
        primary.id,
        ProviderKeyUpdate(
            request_headers=[
                ProviderRequestHeader(name="New-Api-User", value="301"),
            ]
        ),
    )
    gateway_sqlite_db.expire_all()
    primary_row = gateway_sqlite_db.get(ProviderKey, primary.id)
    assert primary_row is not None
    assert decode_request_headers(primary_row.request_headers_encrypted) == [
        ("New-Api-User", "301")
    ]
    assert dict(
        decode_request_headers(primary_row.balance_request_headers_encrypted)
    ) == {
        "New-Api-User": "302",
        "Authorization": raw_balance_header,
    }
    assert primary_row.balance_token_encrypted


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
                keys=[
                    ProviderKeyIn(
                        label="Primary",
                        api_key="sk-duplicate-header-test",
                        request_headers=[
                            ProviderRequestHeader(name="X-Trace-Id", value="a"),
                            ProviderRequestHeader(name="x-trace-id", value="b"),
                        ],
                    )
                ],
            ),
        )
    assert exc.value.status_code == 422

    with pytest.raises(GatewayHttpError) as balance_exc:
        admin_service.create_provider(
            gateway_sqlite_db,
            uuid.uuid4(),
            ProviderCreate(
                name="Duplicate Balance Header Relay",
                slug="duplicate-balance-header-relay",
                keys=[
                    ProviderKeyIn(
                        label="Primary",
                        api_key="sk-duplicate-balance",
                        balance_request_headers=[
                            ProviderRequestHeader(name="Authorization", value="a"),
                            ProviderRequestHeader(name="authorization", value="b"),
                        ],
                    )
                ],
            ),
        )
    assert balance_exc.value.status_code == 422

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
                balance_request_headers=headers,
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
        models=["embed-test"],
    )
    gateway_sqlite_db.add(provider)
    gateway_sqlite_db.flush()
    gateway_sqlite_db.add(
        ProviderKey(
            tenant_id=tenant_id,
            provider_id=provider.id,
            label="Embedding Key",
            api_key_encrypted=encrypt_secret("sk-embedding-test"),
            api_key_masked="sk-e***test",
            request_headers_encrypted=encrypt_request_headers(
                [("New-Api-User", "294")]
            ),
            enabled=True,
            position=0,
            weight=1,
        )
    )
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


def test_routing_expands_keys_with_their_own_request_headers(
    gateway_sqlite_db: Session,
) -> None:
    tenant_id = uuid.uuid4()
    provider = Provider(
        tenant_id=tenant_id,
        name="Routing Relay",
        slug="routing-relay",
        vendor="openai",
        protocol="openai_compatible",
        base_url="https://relay.example.com/v1",
        api_key_encrypted=encrypt_secret("sk-first"),
        api_key_masked="sk-f***",
        models=["shared-model"],
        enabled=True,
        key_routing="order",
    )
    gateway_sqlite_db.add(provider)
    gateway_sqlite_db.flush()
    gateway_sqlite_db.add_all(
        [
            ProviderKey(
                tenant_id=tenant_id,
                provider_id=provider.id,
                label="Key A",
                api_key_encrypted=encrypt_secret("sk-first"),
                api_key_masked="sk-f***",
                request_headers_encrypted=encrypt_request_headers(
                    [("X-Key-Slot", "a"), ("New-Api-User", "294")]
                ),
                enabled=True,
                position=0,
                weight=1,
            ),
            ProviderKey(
                tenant_id=tenant_id,
                provider_id=provider.id,
                label="Key B",
                api_key_encrypted=encrypt_secret("sk-second"),
                api_key_masked="sk-s***",
                request_headers_encrypted=encrypt_request_headers(
                    [("X-Key-Slot", "b"), ("New-Api-User", "301")]
                ),
                enabled=True,
                position=1,
                weight=1,
            ),
        ]
    )
    gateway_sqlite_db.commit()

    _group, candidates, _semantic = routing_service.resolve_candidates(
        gateway_sqlite_db, tenant_id, "routing-relay/shared-model"
    )
    assert [candidate.key_label for candidate in candidates] == ["Key A", "Key B"]
    assert [candidate.request_headers for candidate in candidates] == [
        {"X-Key-Slot": "a", "New-Api-User": "294"},
        {"X-Key-Slot": "b", "New-Api-User": "301"},
    ]


def test_balance_query_uses_each_keys_own_config_and_threshold(
    gateway_sqlite_db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        admin_service,
        "commit_and_rebind",
        lambda db, _tenant_id: db.commit(),
    )
    tenant_id = uuid.uuid4()
    created = admin_service.create_provider(
        gateway_sqlite_db,
        tenant_id,
        ProviderCreate(
            name="Balance Relay",
            slug="balance-relay",
            vendor="custom",
            protocol="openai_compatible",
            base_url="https://relay.example.com/v1",
            keys=[
                ProviderKeyIn(
                    label="Key A",
                    api_key="sk-balance-a",
                    request_headers=[
                        ProviderRequestHeader(name="X-Model-Key", value="a"),
                    ],
                    balance_request_headers=[
                        ProviderRequestHeader(name="New-Api-User", value="294"),
                        ProviderRequestHeader(
                            name="Authorization", value="raw-token-a"
                        ),
                    ],
                    balance_url="https://relay.example.com/api/wallet/a",
                    balance_path="data.personalBalance",
                    balance_method="GET",
                    balance_token="balance-token-a",
                    low_balance_threshold=5.0,
                ),
                ProviderKeyIn(
                    label="Key B",
                    api_key="sk-balance-b",
                    request_headers=[
                        ProviderRequestHeader(name="X-Model-Key", value="b"),
                    ],
                    balance_request_headers=[
                        ProviderRequestHeader(name="New-Api-User", value="301"),
                    ],
                    balance_url="https://relay.example.com/api/wallet/b",
                    balance_path="data.balance",
                    balance_method="POST",
                    low_balance_threshold=2.0,
                ),
            ],
            models=["gpt-6-luna"],
        ),
    )
    key_a, key_b = created.keys

    calls: list[dict[str, Any]] = []

    async def fake_probe(**kwargs: Any) -> BalanceQueryResult:
        calls.append(kwargs)
        if kwargs["balance_url"].endswith("/a"):
            return BalanceQueryResult(ok=True, balance="3.00", numeric=3.0)
        return BalanceQueryResult(ok=True, balance="10.00", numeric=10.0)

    alerts: list[dict[str, Any]] = []
    monkeypatch.setattr(
        admin_service, "probe_provider_key_balance", fake_probe
    )
    monkeypatch.setattr(
        admin_service.alert_service,
        "emit_low_balance",
        lambda **kwargs: alerts.append(kwargs),
    )

    result = _run(
        admin_service.query_provider_balance(
            gateway_sqlite_db, tenant_id, created.id
        )
    )

    assert [call["balance_url"] for call in calls] == [
        "https://relay.example.com/api/wallet/a",
        "https://relay.example.com/api/wallet/b",
    ]
    assert [call["balance_method"] for call in calls] == ["GET", "POST"]
    assert calls[0]["balance_request_headers"] == {
        "New-Api-User": "294",
        "Authorization": "raw-token-a",
    }
    assert calls[1]["balance_request_headers"] == {"New-Api-User": "301"}
    assert decrypt_secret(calls[0]["balance_token_encrypted"]) == "balance-token-a"
    assert calls[1]["balance_token_encrypted"] == ""
    assert calls[0]["balance_path"] == "data.personalBalance"
    assert calls[1]["balance_path"] == "data.balance"
    assert len(alerts) == 1
    assert alerts[0]["key_label"] == "Key A"
    assert alerts[0]["threshold"] == 5.0

    keys_out = {key["label"]: key for key in result["provider"]["keys"]}
    assert keys_out["Key A"]["is_low_balance"] is True
    assert keys_out["Key B"]["is_low_balance"] is False
    assert keys_out["Key A"]["balance_url"].endswith("/a")
    assert keys_out["Key B"]["balance_url"].endswith("/b")
    assert keys_out["Key A"]["balance_method"] == "GET"
    assert keys_out["Key B"]["balance_method"] == "POST"
    assert keys_out["Key A"]["low_balance_threshold"] == 5.0
    assert keys_out["Key B"]["low_balance_threshold"] == 2.0
    assert keys_out["Key A"]["id"] == str(key_a.id)
    assert keys_out["Key B"]["id"] == str(key_b.id)

    _group, candidates, _semantic = routing_service.resolve_candidates(
        gateway_sqlite_db, tenant_id, "balance-relay/gpt-6-luna"
    )
    assert [candidate.request_headers for candidate in candidates] == [
        {"X-Model-Key": "a"},
        {"X-Model-Key": "b"},
    ]


def test_discovery_and_provider_test_use_selected_keys_request_headers(
    gateway_sqlite_db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        admin_service,
        "commit_and_rebind",
        lambda db, _tenant_id: db.commit(),
    )
    tenant_id = uuid.uuid4()
    created = admin_service.create_provider(
        gateway_sqlite_db,
        tenant_id,
        ProviderCreate(
            name="Discovery Relay",
            slug="discovery-relay",
            vendor="openai",
            protocol="openai_compatible",
            base_url="https://relay.example.com/v1",
            keys=[
                ProviderKeyIn(
                    label="First Key",
                    api_key="sk-discovery-first",
                    request_headers=[
                        ProviderRequestHeader(name="X-Key-Slot", value="first"),
                    ],
                ),
                ProviderKeyIn(
                    label="Second Key",
                    api_key="sk-discovery-second",
                    request_headers=[
                        ProviderRequestHeader(name="X-Key-Slot", value="second"),
                    ],
                ),
            ],
            models=["gpt-6-luna"],
        ),
    )

    discovered_calls: list[dict[str, Any]] = []

    async def fake_discover(**kwargs: Any) -> dict[str, Any]:
        discovered_calls.append(kwargs)
        return {
            "source": "upstream",
            "discovery_protocol": "openai_models",
            "endpoint_url": "https://relay.example.com/v1/models",
            "credential_source": kwargs["credential_source"],
            "credential_masked": kwargs["credential_masked"],
            "models": [],
            "total": 0,
            "latency_ms": 1,
            "warning": None,
            "warning_code": None,
            "upstream_error": None,
        }

    monkeypatch.setattr(admin_service, "discover_upstream_models", fake_discover)

    _run(admin_service.discover_models_for_provider(gateway_sqlite_db, tenant_id, created.id))
    assert discovered_calls[-1]["api_key"] == "sk-discovery-first"
    assert discovered_calls[-1]["request_headers"] == {"X-Key-Slot": "first"}

    _run(
        admin_service.discover_models_for_draft(
            gateway_sqlite_db,
            tenant_id,
            ProviderModelDiscoverRequest(
                protocol="openai_compatible",
                vendor="openai",
                base_url="https://relay.example.com/v1",
                provider_id=created.id,
            ),
        )
    )
    assert discovered_calls[-1]["api_key"] == "sk-discovery-first"
    assert discovered_calls[-1]["request_headers"] == {"X-Key-Slot": "first"}

    test_candidates: list[Any] = []

    async def fake_call(candidate: Any, _payload: Any) -> dict[str, Any]:
        test_candidates.append(candidate)
        return {"choices": [{"message": {"content": "OK"}}]}

    monkeypatch.setattr(admin_service, "call_upstream_non_stream", fake_call)
    _run(admin_service.test_provider(gateway_sqlite_db, tenant_id, created.id))
    assert test_candidates[-1].request_headers == {"X-Key-Slot": "first"}


def test_create_key_supports_its_own_balance_config(
    gateway_sqlite_db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        admin_service,
        "commit_and_rebind",
        lambda db, _tenant_id: db.commit(),
    )
    tenant_id = uuid.uuid4()
    created = admin_service.create_provider(
        gateway_sqlite_db,
        tenant_id,
        ProviderCreate(
            name="Add Key Relay",
            slug="add-key-relay",
            vendor="custom",
            protocol="openai_compatible",
            base_url="https://relay.example.com/v1",
            keys=[ProviderKeyIn(label="Primary", api_key="sk-primary")],
        ),
    )
    key = admin_service.add_provider_key(
        gateway_sqlite_db,
        tenant_id,
        created.id,
        ProviderKeyCreate(
            label="Wallet Key",
            api_key="sk-wallet",
            request_headers=[
                ProviderRequestHeader(name="New-Api-User", value="294"),
            ],
            balance_request_headers=[
                ProviderRequestHeader(name="New-Api-User", value="294"),
                ProviderRequestHeader(name="Authorization", value="raw-balance-key"),
            ],
            balance_url="https://tokens.store/api/wallet/my",
            balance_path="data.personalBalance",
            balance_method="GET",
            balance_token="wallet-token",
            low_balance_threshold=10.0,
        ),
    )
    assert key.request_headers == [
        ProviderRequestHeader(name="New-Api-User", value="294")
    ]
    balance_headers = {h.name: h.value for h in key.balance_request_headers}
    assert balance_headers["New-Api-User"] == "294"
    assert balance_headers["Authorization"] != "raw-balance-key"
    assert "***" in balance_headers["Authorization"]
    assert "raw-balance-key" not in key.model_dump_json()
    assert key.balance_url == "https://tokens.store/api/wallet/my"
    assert key.balance_path == "data.personalBalance"
    assert key.balance_method == "GET"
    assert key.has_balance_token is True
    assert key.low_balance_threshold == 10.0


def test_playground_maps_upstream_auth_failure_to_bad_gateway(
    gateway_sqlite_db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_execute(*_args: Any, **_kwargs: Any) -> dict[str, Any]:
        raise GatewayHttpError(
            401,
            "AuthenticationError: invalid provider key",
            "AuthenticationError",
        )

    monkeypatch.setattr(admin_service, "execute_non_stream_chat", fake_execute)

    with pytest.raises(GatewayHttpError) as exc_info:
        _run(
            admin_service.playground_chat(
                gateway_sqlite_db,
                uuid.uuid4(),
                PlaygroundChatRequest(
                    model="deepseek-v4-1-flash-1214",
                    message="hello",
                    session_id="playground-test",
                ),
            )
        )

    assert exc_info.value.status_code == 502
    assert exc_info.value.error_type == "upstream_auth_failed"


def test_playground_preserves_local_permission_and_model_errors(
    gateway_sqlite_db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_execute(*_args: Any, **_kwargs: Any) -> dict[str, Any]:
        raise GatewayHttpError(403, "group forbidden", "permission_denied")

    monkeypatch.setattr(admin_service, "execute_non_stream_chat", fake_execute)

    with pytest.raises(GatewayHttpError) as exc_info:
        _run(
            admin_service.playground_chat(
                gateway_sqlite_db,
                uuid.uuid4(),
                PlaygroundChatRequest(model="restricted-group", message="hello"),
            )
        )

    assert exc_info.value.status_code == 403
    assert exc_info.value.error_type == "permission_denied"

    async def fake_not_found(*_args: Any, **_kwargs: Any) -> dict[str, Any]:
        raise GatewayHttpError(404, "Model not found", "model_not_found")

    monkeypatch.setattr(admin_service, "execute_non_stream_chat", fake_not_found)

    with pytest.raises(GatewayHttpError) as exc_info:
        _run(
            admin_service.playground_chat(
                gateway_sqlite_db,
                uuid.uuid4(),
                PlaygroundChatRequest(model="missing-model", message="hello"),
            )
        )

    assert exc_info.value.status_code == 404
    assert exc_info.value.error_type == "model_not_found"
