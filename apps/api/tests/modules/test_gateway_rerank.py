"""Offline unit tests for Model Gateway /v1/rerank proxy and routing."""

from __future__ import annotations

import asyncio
import uuid
from contextlib import nullcontext
from types import SimpleNamespace

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.modules.gateway.application import routing_service
from app.modules.gateway.domain.errors import GatewayHttpError
from app.modules.gateway.interfaces import openai_routes


def _candidate(
    *,
    protocol: str = "mock",
    provider_slug: str = "mock-rerank",
    model_id: str = "bge-reranker-v2-m3",
    base_url: str = "",
    extra_config: dict | None = None,
    request_headers: dict[str, str] | None = None,
) -> routing_service.RouteCandidate:
    return routing_service.RouteCandidate(
        provider_id=uuid.uuid4(),
        provider_slug=provider_slug,
        provider_name=provider_slug,
        protocol=protocol,
        base_url=base_url,
        api_key_encrypted="",
        timeout_seconds=10.0,
        extra_config=extra_config or {},
        model_id=model_id,
        request_headers=request_headers or {},
    )


def test_execute_rerank_mock_ranks_relevant_document_first_and_validates_bounds(
    monkeypatch,
):
    async def _run():
        tenant_id = uuid.uuid4()
        cand = _candidate(protocol="mock")
        monkeypatch.setattr(
            routing_service,
            "resolve_candidates",
            lambda *_a, **_kw: ("rerank-group", [cand], False),
        )

        result = await routing_service.execute_rerank(
            db=SimpleNamespace(),  # type: ignore[arg-type]
            tenant_id=tenant_id,
            payload={
                "model": "rerank-group",
                "query": "quarterly security audit checklist",
                "documents": [
                    "Lunch menu for Friday cafeteria",
                    "Quarterly security audit checklist and compliance steps",
                    "Security basics overview",
                ],
                "top_n": 2,
                "return_documents": True,
            },
            api_key=None,
        )
        assert result["model"] == "bge-reranker-v2-m3"
        assert result["_provider_slug"] == "mock-rerank"
        assert len(result["results"]) == 2
        assert result["results"][0]["index"] == 1
        assert result["results"][0]["relevance_score"] > result["results"][1]["relevance_score"]
        assert "document" in result["results"][0]

        # Reject empty documents / query / invalid top_n
        for bad_payload in (
            {"model": "rerank-group", "query": "   ", "documents": ["a"]},
            {"model": "rerank-group", "query": "q", "documents": []},
            {"model": "rerank-group", "query": "q", "documents": ["a"], "top_n": 0},
            {"model": "rerank-group", "query": "q", "documents": ["a"], "top_n": True},
        ):
            with pytest.raises(GatewayHttpError) as exc_info:
                await routing_service.execute_rerank(
                    db=SimpleNamespace(),  # type: ignore[arg-type]
                    tenant_id=tenant_id,
                    payload=bad_payload,
                    api_key=None,
                )
            assert exc_info.value.status_code == 400

    asyncio.run(_run())


def test_execute_rerank_failover_and_openai_compatible_upstream(monkeypatch):
    async def _run():
        tenant_id = uuid.uuid4()
        failing_primary = _candidate(
            protocol="mock",
            provider_slug="primary-down",
            extra_config={"simulate_error": 503},
        )
        healthy_upstream = _candidate(
            protocol="openai_compatible",
            provider_slug="siliconflow",
            model_id="BAAI/bge-reranker-v2-m3",
            base_url="https://rerank.example.test/v1",
            request_headers={"X-Custom": "1"},
        )
        monkeypatch.setattr(
            routing_service,
            "resolve_candidates",
            lambda *_a, **_kw: ("rerank-group", [failing_primary, healthy_upstream], False),
        )
        monkeypatch.setattr(routing_service, "decrypt_secret", lambda _enc: "upstream-secret")

        captured: list[dict] = []

        class _FakeAsyncClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, url, *, headers=None, json=None):
                captured.append({"url": url, "headers": headers, "json": json})
                # Return DashScope-style output.results + out-of-range/duplicate indices to verify normalization
                return httpx.Response(
                    200,
                    json={
                        "id": "up-1",
                        "output": {
                            "results": [
                                {"index": 2, "relevance_score": 0.92},
                                {"index": 99, "relevance_score": 0.99},  # invalid index ignored
                                {"index": 0, "relevance_score": 0.45},
                                {"index": 2, "relevance_score": 0.11},  # duplicate ignored
                            ]
                        },
                    },
                )

        monkeypatch.setattr(routing_service.httpx, "AsyncClient", _FakeAsyncClient)

        result = await routing_service.execute_rerank(
            db=SimpleNamespace(),  # type: ignore[arg-type]
            tenant_id=tenant_id,
            payload={
                "model": "rerank-group",
                "query": "alpha",
                "documents": ["d0", "d1", "d2"],
                "top_n": 2,
            },
            api_key=None,
        )
        assert len(captured) == 1
        assert captured[0]["url"] == "https://rerank.example.test/v1/rerank"
        assert captured[0]["headers"]["Authorization"] == "Bearer upstream-secret"
        assert captured[0]["headers"]["X-Custom"] == "1"
        assert result["_provider_slug"] == "siliconflow"
        assert result["results"] == [
            {"index": 2, "relevance_score": 0.92},
            {"index": 0, "relevance_score": 0.45},
        ]

    asyncio.run(_run())


def test_v1_rerank_route_auth_validation_and_headers(monkeypatch):
    app = FastAPI()
    app.include_router(openai_routes.router)
    tenant_id = uuid.uuid4()

    with TestClient(app) as client:
        # Missing auth -> 401
        resp_unauth = client.post(
            "/v1/rerank",
            json={"model": "m", "query": "q", "documents": ["a"]},
        )
        assert resp_unauth.status_code == 401

    monkeypatch.setattr(
        openai_routes, "_resolve_tenant_and_key_hash", lambda *_a, **_kw: (tenant_id, "kh")
    )
    monkeypatch.setattr(openai_routes, "_enforce_rate_limit", lambda *_a, **_kw: None)
    monkeypatch.setattr(
        openai_routes, "gateway_tenant_session", lambda _tid: nullcontext(SimpleNamespace())
    )
    monkeypatch.setattr(openai_routes, "_load_api_key", lambda *_a, **_kw: SimpleNamespace())

    async def _fake_execute_rerank(_db, _tid, _payload, _key):
        return {
            "id": "rerank_test",
            "model": "bge-reranker-v2-m3",
            "results": [{"index": 1, "relevance_score": 0.95}],
            "_provider_slug": "mock-rerank",
            "_model_id": "bge-reranker-v2-m3",
        }

    monkeypatch.setattr(openai_routes, "execute_rerank", _fake_execute_rerank)

    with TestClient(app) as client:
        # Missing model -> 400
        resp_bad = client.post(
            "/v1/rerank",
            headers={"Authorization": "Bearer syn_test"},
            json={"query": "q", "documents": ["a"]},
        )
        assert resp_bad.status_code == 400

        # Valid -> 200 with Gateway response headers
        resp_ok = client.post(
            "/v1/rerank",
            headers={"Authorization": "Bearer syn_test", "X-Request-ID": "req-rerank-1"},
            json={"model": "bge-reranker-v2-m3", "query": "q", "documents": ["a", "b"]},
        )
        assert resp_ok.status_code == 200
        assert resp_ok.headers["x-request-id"] == "req-rerank-1"
        assert resp_ok.headers["x-gateway-provider"] == "mock-rerank"
        assert resp_ok.headers["x-gateway-model"] == "bge-reranker-v2-m3"
        assert resp_ok.json() == {
            "id": "rerank_test",
            "model": "bge-reranker-v2-m3",
            "results": [{"index": 1, "relevance_score": 0.95}],
        }
