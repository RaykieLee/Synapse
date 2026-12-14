"""Repeatable verification tests for Model Gateway vendor catalog & dynamic model discovery.

NOTE ON SIMULATION SCOPE:
- Outbound upstream HTTP calls in this module use `httpx.MockTransport` (SIMULATED)
  and do not contact live external LLM providers.
- Persistence & cross-tenant service tests use an in-memory SQLite database mapped to
  `GatewayBase` metadata (`schema_translate_map={"gateway": None}`).
- Live PostgreSQL RLS policies and real external vendor API credentials require
  separate real-environment acceptance.
"""

from __future__ import annotations

import asyncio
import json
import socket
import uuid
from contextlib import contextmanager
from typing import Any

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import TenantContext, get_current_tenant_context
from app.core.config import settings
from app.main import app as main_app
from app.modules.gateway.application import admin_service
from app.modules.gateway.application.schemas import (
    ProviderCreate,
    ProviderKeyIn,
    ProviderModelDiscoverRequest,
)
from app.modules.gateway.domain.context_analyzer import lookup_context_window
from app.modules.gateway.domain.errors import GatewayHttpError
from app.modules.gateway.domain.model_catalog import (
    MAX_DISCOVERY_RESPONSE_BYTES,
    VENDOR_CATALOG,
    build_vendor_catalog,
    discover_upstream_models,
    validate_upstream_base_url,
)
from app.modules.gateway.infrastructure.models import GatewayBase
from app.modules.gateway.interfaces import control_plane_routes, internal_admin_routes
from app.modules.gateway.standalone_app import app as standalone_gateway_app
from app.platform.infra import audit as platform_audit
from app.platform.web_api import Principal, get_current_principal


@pytest.fixture()
def gateway_sqlite_db() -> Session:
    """In-memory SQLite session for GatewayBase tables (no external PostgreSQL needed)."""
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        execution_options={"schema_translate_map": {"gateway": None}},
    )
    GatewayBase.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _run(coro: Any) -> Any:
    return asyncio.run(coro)


# ---------------------------------------------------------------------------
# 1. Vendor Catalog & LiteLLM Enrichment
# ---------------------------------------------------------------------------


def test_vendor_catalog_structure_2026_models_and_litellm_limits() -> None:
    raw = build_vendor_catalog()
    out = admin_service.get_vendor_catalog()

    assert raw["version"] == "2026.12"
    assert out.version == "2026.12"
    assert out.litellm_version and out.litellm_version != "unknown"
    assert len(VENDOR_CATALOG) == 29
    assert len(out.vendors) == 29

    by_id = {v.id: v for v in out.vendors}
    assert len(by_id) == 29
    assert {v.category for v in out.vendors} == {"international", "china", "cloud_local"}

    # Spot-check 2026 models across categories
    assert "gpt-6.2-sol" in by_id["openai"].models
    assert "gpt-6-luna" in by_id["openai"].models
    assert "claude-opus-5-5" in by_id["anthropic"].models
    assert "claude-sonnet-5-5" in by_id["anthropic"].models
    assert "gemini-4-neon" in by_id["gemini"].models
    assert "gemini-4-hydrogen" in by_id["gemini"].models
    assert "deepseek-v4-pro" in by_id["deepseek"].models
    assert "qwen4-max" in by_id["qwen"].models
    assert "glm-5.4" in by_id["zhipu"].models
    assert "kimi-k3.1-pro" in by_id["moonshot"].models
    assert "MiniMax-M3.1-Flash" in by_id["minimax"].models
    assert "grok-4.7" in by_id["xai"].models
    assert "LongCat-Flash-Chat" in by_id["longcat"].models
    assert "mimo-v2.6-pro" in by_id["mimo"].models
    assert "step-3.7-flash" in by_id["stepfun"].models

    # Discovery capability flags
    for unsupported in ("cohere", "perplexity", "azure", "bedrock", "vertex"):
        assert by_id[unsupported].supports_model_discovery is False
    for supported in ("openai", "anthropic", "gemini", "deepseek", "ollama", "openrouter", "vllm", "mock"):
        assert by_id[supported].supports_model_discovery is True

    for no_key_needed in ("openrouter", "ollama", "vllm", "mock"):
        assert by_id[no_key_needed].requires_api_key_for_discovery is False
    for key_needed in ("openai", "anthropic", "gemini", "deepseek"):
        assert by_id[key_needed].requires_api_key_for_discovery is True

    # Model details carry context_window / max_output_tokens limits from LiteLLM
    openai_details = {m.id: m for m in by_id["openai"].model_details}
    assert openai_details["gpt-6-luna"].context_window == 922_000
    assert openai_details["gpt-6-luna"].max_output_tokens == 128_000
    assert openai_details["gpt-6-luna"].recommended is True

    gemini_details = {m.id: m for m in by_id["gemini"].model_details}
    assert gemini_details["gemini-4-neon"].context_window == 1_048_576


def test_internal_admin_vendor_catalog_endpoint() -> None:
    client = TestClient(standalone_gateway_app)
    tenant_id = str(uuid.uuid4())

    # Rejects missing internal secret
    unauth = client.get("/internal/admin/vendor-catalog", headers={"X-Tenant-ID": tenant_id})
    assert unauth.status_code == 401

    resp = client.get(
        "/internal/admin/vendor-catalog",
        headers={
            "X-Gateway-Internal-Secret": settings.GATEWAY_INTERNAL_SECRET,
            "X-Tenant-ID": tenant_id,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["version"] == "2026.12"
    assert len(data["vendors"]) == 29
    assert data["litellm_version"] != "unknown"


# ---------------------------------------------------------------------------
# 2. Context Analyzer Lookup
# ---------------------------------------------------------------------------


def test_context_analyzer_lookup_2026_models_and_backwards_compatibility() -> None:
    assert lookup_context_window("gpt-6-luna") == 922_000
    assert lookup_context_window("gpt-6.2-sol") == 922_000
    assert lookup_context_window("gemini-4-neon") == 1_048_576
    assert lookup_context_window("claude-sonnet-5-5") == 1_000_000
    assert lookup_context_window("deepseek-v4-pro") == 1_000_000
    assert lookup_context_window("glm-5.4") == 1_000_000
    assert lookup_context_window("kimi-k3.1-pro") == 1_048_576

    # Backwards compatibility
    assert lookup_context_window("gpt-4o") == 128_000
    assert lookup_context_window("mock-local") == 32_768
    assert lookup_context_window(None) == 128_000


# ---------------------------------------------------------------------------
# 3. SSRF & URL Validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_url",
    [
        "",
        "file:///etc/passwd",
        "ftp://example.com/v1",
        "javascript:alert(1)",
        "https://",
        "https://user:pass@api.openai.com/v1",
        "https://api.openai.com:99999/v1",
    ],
)
def test_validate_upstream_base_url_rejects_invalid_urls(bad_url: str) -> None:
    with pytest.raises(GatewayHttpError) as exc_info:
        validate_upstream_base_url(bad_url, "openai_compatible", allow_private=True)
    assert exc_info.value.status_code == 400
    assert exc_info.value.error_type == "invalid_upstream_url"
    assert "INVALID_UPSTREAM_URL" in exc_info.value.message


@pytest.mark.parametrize(
    "blocked_url",
    [
        "http://169.254.169.254/latest/meta-data",
        "http://metadata.google.internal/computeMetadata/v1",
        "http://100.100.100.200/latest/meta-data",
        "http://[fe80::1]/v1",
        "http://0.0.0.0/v1",
        "http://[::ffff:169.254.169.254]/v1",
        "http://[fd00:ec2::254]/latest/meta-data",
    ],
)
def test_validate_upstream_base_url_always_blocks_imds_and_link_local(
    blocked_url: str,
) -> None:
    with pytest.raises(GatewayHttpError) as exc_info:
        validate_upstream_base_url(blocked_url, "openai_compatible", allow_private=True)
    assert exc_info.value.status_code == 400
    assert exc_info.value.error_type == "upstream_url_blocked"
    assert "UPSTREAM_URL_BLOCKED" in exc_info.value.message


def test_validate_upstream_base_url_private_network_policy() -> None:
    # Private loopback allowed when allow_private=True (local Ollama/vLLM)
    assert (
        validate_upstream_base_url(
            "http://127.0.0.1:11434/v1", "openai_compatible", allow_private=True
        )
        == "http://127.0.0.1:11434/v1"
    )

    # Private/loopback blocked when allow_private=False
    for private_url in (
        "http://127.0.0.1:11434/v1",
        "http://localhost:11434/v1",
        "http://10.0.0.5:8000/v1",
        "http://192.168.1.10/v1",
    ):
        with pytest.raises(GatewayHttpError) as exc_info:
            validate_upstream_base_url(
                private_url, "openai_compatible", allow_private=False
            )
        assert exc_info.value.status_code == 400
        assert exc_info.value.error_type == "upstream_url_blocked"
        assert "UPSTREAM_URL_BLOCKED" in exc_info.value.message


def test_validate_upstream_base_url_blocks_dns_resolving_to_imds_or_private(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda host, port, **kw: [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("169.254.169.254", port))
        ],
    )
    with pytest.raises(GatewayHttpError) as exc_info:
        validate_upstream_base_url(
            "https://rebind.example.com/v1", "openai_compatible", allow_private=True
        )
    assert exc_info.value.error_type == "upstream_url_blocked"

    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda host, port, **kw: [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.5", port))
        ],
    )
    with pytest.raises(GatewayHttpError) as exc_info:
        validate_upstream_base_url(
            "https://internal.example.com/v1", "openai_compatible", allow_private=False
        )
    assert exc_info.value.error_type == "upstream_url_blocked"


def test_discovery_blocks_http_302_redirect_simulated() -> None:
    """SIMULATED via httpx.MockTransport: ensures redirects are never followed."""
    seen_urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        return httpx.Response(
            302,
            headers={"Location": "http://169.254.169.254/latest/meta-data/"},
        )

    async def _go() -> dict[str, Any]:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handler), follow_redirects=False
        ) as client:
            return await discover_upstream_models(
                protocol="openai_compatible",
                vendor="openai",
                base_url="https://api.openai.com/v1",
                api_key="sk-test-redirect-key",
                credential_source="draft_key",
                http_client=client,
            )

    res = _run(_go())
    assert len(seen_urls) == 1
    assert "169.254.169.254" not in seen_urls[0]
    assert res["source"] == "catalog_fallback"
    assert res["warning_code"] == "UPSTREAM_ERROR"
    assert "redirect" in (res["upstream_error"] or "").lower()


# ---------------------------------------------------------------------------
# 4. Protocol Discovery via httpx.MockTransport (SIMULATED)
# ---------------------------------------------------------------------------


def test_openai_discovery_data_and_root_array_dedup_order_and_limits_simulated() -> None:
    """SIMULATED via httpx.MockTransport."""
    captured_auth: list[str | None] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_auth.append(request.headers.get("authorization"))
        assert str(request.url) == "https://api.openai.com/v1/models"
        return httpx.Response(
            200,
            json={
                "data": [
                    {"id": "zzz-custom-model", "owned_by": "org"},
                    {"id": "gpt-6-luna", "owned_by": "openai"},
                    {"id": "gpt-6.2-sol", "owned_by": "openai"},
                    {"id": "gpt-6-luna", "owned_by": "openai"},  # duplicate
                    {"id": "aaa-custom-model", "owned_by": "org"},
                ]
            },
        )

    async def _go() -> dict[str, Any]:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await discover_upstream_models(
                protocol="openai_compatible",
                vendor="openai",
                base_url="https://api.openai.com/v1",
                api_key="sk-sim-openai-1234",
                credential_source="draft_key",
                http_client=client,
            )

    res = _run(_go())
    assert captured_auth == ["Bearer sk-sim-openai-1234"]
    assert res["source"] == "upstream"
    assert res["discovery_protocol"] == "openai_models"
    ids = [m["id"] for m in res["models"]]
    assert ids == ["gpt-6.2-sol", "gpt-6-luna", "aaa-custom-model", "zzz-custom-model"]
    assert res["total"] == 4
    by_id = {m["id"]: m for m in res["models"]}
    assert by_id["gpt-6-luna"]["recommended"] is True
    assert by_id["gpt-6-luna"]["context_window"] == 922_000
    assert by_id["gpt-6-luna"]["max_output_tokens"] == 128_000
    assert by_id["aaa-custom-model"]["recommended"] is False

    # Root array shape (e.g., Together AI)
    def root_array_handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "https://api.together.xyz/v1/models"
        return httpx.Response(
            200,
            json=[
                {"id": "meta-llama/Llama-3.3-70B-Instruct-Turbo", "context_length": 131072},
                {"id": "custom/foo-7b"},
            ],
        )

    async def _go_array() -> dict[str, Any]:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(root_array_handler)
        ) as client:
            return await discover_upstream_models(
                protocol="litellm_native",
                vendor="together",
                base_url="https://api.together.xyz/v1",
                api_key="sk-together-sim",
                credential_source="draft_key",
                http_client=client,
            )

    res_arr = _run(_go_array())
    assert res_arr["source"] == "upstream"
    assert [m["id"] for m in res_arr["models"]] == [
        "meta-llama/Llama-3.3-70B-Instruct-Turbo",
        "custom/foo-7b",
    ]


@pytest.mark.parametrize(
    "base_url",
    ["https://api.anthropic.com", "https://api.anthropic.com/v1", "https://api.anthropic.com/v1/"],
)
def test_anthropic_discovery_headers_no_v1_doubling_and_display_name_simulated(
    base_url: str,
) -> None:
    """SIMULATED via httpx.MockTransport."""
    seen: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["x-api-key"] = request.headers.get("x-api-key")
        seen["anthropic-version"] = request.headers.get("anthropic-version")
        return httpx.Response(
            200,
            json={
                "data": [
                    {
                        "id": "claude-sonnet-5-5",
                        "display_name": "Claude Sonnet 5.5",
                        "type": "model",
                    }
                ]
            },
        )

    async def _go() -> dict[str, Any]:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await discover_upstream_models(
                protocol="anthropic",
                vendor="anthropic",
                base_url=base_url,
                api_key="sk-ant-sim-secret",
                credential_source="draft_key",
                http_client=client,
            )

    res = _run(_go())
    assert seen["url"] == "https://api.anthropic.com/v1/models?limit=100"
    assert "/v1/v1/" not in seen["url"]
    assert seen["x-api-key"] == "sk-ant-sim-secret"
    assert seen["anthropic-version"] == "2023-06-01"
    assert res["source"] == "upstream"
    assert res["discovery_protocol"] == "anthropic_models"
    assert res["models"][0]["id"] == "claude-sonnet-5-5"
    assert res["models"][0]["display_name"] == "Claude Sonnet 5.5"
    assert res["models"][0]["context_window"] == 1_000_000


def test_gemini_discovery_header_auth_filters_embeddings_and_preserves_limits_simulated() -> None:
    """SIMULATED via httpx.MockTransport."""
    seen: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["x-goog-api-key"] = request.headers.get("x-goog-api-key")
        return httpx.Response(
            200,
            json={
                "models": [
                    {
                        "name": "models/gemini-4-neon",
                        "displayName": "Gemini 4 Neon",
                        "supportedGenerationMethods": ["generateContent", "countTokens"],
                        "inputTokenLimit": 2_000_000,
                        "outputTokenLimit": 131_072,
                    },
                    {
                        "name": "models/text-embedding-004",
                        "displayName": "Text Embedding 004",
                        "supportedGenerationMethods": ["embedContent"],
                        "inputTokenLimit": 2048,
                        "outputTokenLimit": 1,
                    },
                ]
            },
        )

    async def _go() -> dict[str, Any]:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await discover_upstream_models(
                protocol="gemini",
                vendor="gemini",
                base_url="",
                api_key="AIzaSySimulatedGeminiKey",
                credential_source="draft_key",
                http_client=client,
            )

    res = _run(_go())
    assert seen["url"] == "https://generativelanguage.googleapis.com/v1beta/models"
    assert "key=" not in seen["url"]
    assert "AIzaSySimulatedGeminiKey" not in res["endpoint_url"]
    assert seen["x-goog-api-key"] == "AIzaSySimulatedGeminiKey"
    assert res["source"] == "upstream"
    assert res["discovery_protocol"] == "gemini_models"
    assert [m["id"] for m in res["models"]] == ["gemini-4-neon"]
    assert res["models"][0]["display_name"] == "Gemini 4 Neon"
    assert res["models"][0]["context_window"] == 2_000_000
    assert res["models"][0]["max_output_tokens"] == 131_072


def test_ollama_discovery_tags_and_fallback_to_v1_models_simulated() -> None:
    """SIMULATED via httpx.MockTransport."""
    # Case A: /api/tags succeeds directly
    def tags_ok(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "http://127.0.0.1:11434/api/tags"
        return httpx.Response(
            200,
            json={"models": [{"name": "qwen3:14b"}, {"name": "deepseek-r1:14b"}]},
        )

    async def _go_tags() -> dict[str, Any]:
        async with httpx.AsyncClient(transport=httpx.MockTransport(tags_ok)) as client:
            return await discover_upstream_models(
                protocol="openai_compatible",
                vendor="ollama",
                base_url="http://127.0.0.1:11434/v1",
                api_key="",
                credential_source="none",
                http_client=client,
            )

    res_tags = _run(_go_tags())
    assert res_tags["source"] == "upstream"
    assert res_tags["discovery_protocol"] == "ollama_tags"
    assert [m["id"] for m in res_tags["models"]] == ["qwen3:14b", "deepseek-r1:14b"]

    # Case B: /api/tags returns 404, falls back to /v1/models
    seen_paths: list[str] = []

    def tags_404_then_v1(request: httpx.Request) -> httpx.Response:
        seen_paths.append(request.url.path)
        if request.url.path == "/api/tags":
            return httpx.Response(404, text="not found")
        if request.url.path == "/v1/models":
            return httpx.Response(200, json={"data": [{"id": "llama3.3"}]})
        return httpx.Response(500)

    async def _go_fallback() -> dict[str, Any]:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(tags_404_then_v1)
        ) as client:
            return await discover_upstream_models(
                protocol="openai_compatible",
                vendor="ollama",
                base_url="http://127.0.0.1:11434/v1",
                api_key="",
                credential_source="none",
                http_client=client,
            )

    res_fb = _run(_go_fallback())
    assert seen_paths == ["/api/tags", "/v1/models"]
    assert res_fb["source"] == "upstream"
    assert res_fb["discovery_protocol"] == "openai_models"
    assert [m["id"] for m in res_fb["models"]] == ["llama3.3"]


def test_mock_protocol_discovery() -> None:
    res = _run(
        discover_upstream_models(
            protocol="mock",
            vendor="mock",
            base_url="mock://custom.local/v1",
        )
    )
    assert res["source"] == "mock"
    assert res["discovery_protocol"] == "mock"
    assert res["warning"] is None
    assert [m["id"] for m in res["models"]] == ["gpt-6-luna", "gpt-4o-mini"]
    assert all(m["source"] == "mock" for m in res["models"])


def test_graceful_catalog_fallback_warning_codes_secret_scrubbing_and_size_limit_simulated() -> None:
    """SIMULATED via httpx.MockTransport: verifies all fallback warning codes, secret scrubbing, and 2 MiB limit."""
    # 1. UPSTREAM_UNSUPPORTED (bedrock & vertex) — no HTTP call made
    for vendor_id in ("bedrock", "vertex"):
        res = _run(
            discover_upstream_models(
                protocol="litellm_native",
                vendor=vendor_id,
                base_url="",
            )
        )
        assert res["source"] == "catalog_fallback"
        assert res["warning_code"] == "UPSTREAM_UNSUPPORTED"
        assert res["total"] > 0

    # 2. NO_API_KEY
    res_no_key = _run(
        discover_upstream_models(
            protocol="openai_compatible",
            vendor="openai",
            base_url="https://api.openai.com/v1",
            api_key="",
        )
    )
    assert res_no_key["source"] == "catalog_fallback"
    assert res_no_key["warning_code"] == "NO_API_KEY"
    assert res_no_key["total"] > 0

    # 3. UPSTREAM_AUTH_FAILED (401) + secret scrubbing
    raw_secret = "sk-super-secret-token-987654321"

    def auth_fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            401,
            text=f"Invalid API key {raw_secret} on url https://api.openai.com/v1/models?key={raw_secret}",
        )

    async def _go_auth_fail() -> dict[str, Any]:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(auth_fail_handler)
        ) as client:
            return await discover_upstream_models(
                protocol="openai_compatible",
                vendor="openai",
                base_url="https://api.openai.com/v1",
                api_key=raw_secret,
                credential_source="draft_key",
                http_client=client,
            )

    res_401 = _run(_go_auth_fail())
    assert res_401["source"] == "catalog_fallback"
    assert res_401["warning_code"] == "UPSTREAM_AUTH_FAILED"
    assert raw_secret not in (res_401["upstream_error"] or "")
    assert raw_secret not in (res_401["endpoint_url"] or "")
    assert "***" in (res_401["upstream_error"] or "")

    # 4. UPSTREAM_TIMEOUT
    def timeout_handler(_request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout(f"Timed out with {raw_secret}")

    async def _go_timeout() -> dict[str, Any]:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(timeout_handler)
        ) as client:
            return await discover_upstream_models(
                protocol="openai_compatible",
                vendor="openai",
                base_url="https://api.openai.com/v1",
                api_key=raw_secret,
                http_client=client,
            )

    res_to = _run(_go_timeout())
    assert res_to["source"] == "catalog_fallback"
    assert res_to["warning_code"] == "UPSTREAM_TIMEOUT"
    assert raw_secret not in (res_to["upstream_error"] or "")

    # 5. EMPTY_UPSTREAM_LIST
    def empty_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"data": []})

    async def _go_empty() -> dict[str, Any]:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(empty_handler)
        ) as client:
            return await discover_upstream_models(
                protocol="openai_compatible",
                vendor="openai",
                base_url="https://api.openai.com/v1",
                api_key="sk-ok",
                http_client=client,
            )

    res_empty = _run(_go_empty())
    assert res_empty["source"] == "catalog_fallback"
    assert res_empty["warning_code"] == "EMPTY_UPSTREAM_LIST"
    assert res_empty["total"] > 0

    # 6. UPSTREAM_ERROR (500)
    def err500_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="Internal upstream error")

    async def _go_500() -> dict[str, Any]:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(err500_handler)
        ) as client:
            return await discover_upstream_models(
                protocol="openai_compatible",
                vendor="openai",
                base_url="https://api.openai.com/v1",
                api_key="sk-ok",
                http_client=client,
            )

    res_500 = _run(_go_500())
    assert res_500["source"] == "catalog_fallback"
    assert res_500["warning_code"] == "UPSTREAM_ERROR"
    assert "HTTP 500" in (res_500["upstream_error"] or "")

    # 7. >2 MiB response body cap protection
    oversized_body = json.dumps(
        {"data": [{"id": f"m-{i:06d}-" + ("x" * 200)} for i in range(12_000)]}
    ).encode("utf-8")
    assert len(oversized_body) > MAX_DISCOVERY_RESPONSE_BYTES

    def oversized_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=oversized_body)

    async def _go_big() -> dict[str, Any]:
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(oversized_handler)
        ) as client:
            return await discover_upstream_models(
                protocol="openai_compatible",
                vendor="openai",
                base_url="https://api.openai.com/v1",
                api_key="sk-ok",
                http_client=client,
            )

    res_big = _run(_go_big())
    assert res_big["source"] == "catalog_fallback"
    assert res_big["warning_code"] == "UPSTREAM_ERROR"
    assert "exceeded" in (res_big["upstream_error"] or "").lower()


# ---------------------------------------------------------------------------
# 5. Service-Level Security, Credential Masking & Cross-Tenant Isolation
# ---------------------------------------------------------------------------


def test_admin_service_credential_isolation_and_cross_tenant_404(
    gateway_sqlite_db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()
    stored_secret = "sk-tenant-a-real-secret-9999"

    # Avoid PG-specific SET LOCAL in commit_and_rebind during SQLite unit test
    monkeypatch.setattr(
        admin_service,
        "commit_and_rebind",
        lambda db, tid: db.commit(),
    )

    provider_a = admin_service.create_provider(
        gateway_sqlite_db,
        tenant_a,
        ProviderCreate(
            name="Tenant A OpenAI",
            slug="ta-openai",
            vendor="openai",
            protocol="openai_compatible",
            base_url="https://api.openai.com/v1",
            keys=[ProviderKeyIn(label="Primary", api_key=stored_secret)],
            models=["gpt-6-luna"],
        ),
    )

    captured_calls: list[dict[str, Any]] = []

    async def fake_discover(**kwargs: Any) -> dict[str, Any]:
        captured_calls.append(kwargs)
        return {
            "source": "upstream",
            "discovery_protocol": "openai_models",
            "endpoint_url": "https://api.openai.com/v1/models",
            "credential_source": kwargs["credential_source"],
            "credential_masked": kwargs["credential_masked"],
            "models": [
                {
                    "id": "gpt-6-luna",
                    "display_name": None,
                    "owned_by": "openai",
                    "context_window": 922_000,
                    "max_output_tokens": 128_000,
                    "source": "upstream",
                    "recommended": True,
                }
            ],
            "total": 1,
            "latency_ms": 12,
            "warning": None,
            "warning_code": None,
            "upstream_error": None,
        }

    monkeypatch.setattr(admin_service, "discover_upstream_models", fake_discover)

    # 1. draft_key is never echoed (credential_masked == "")
    draft_secret = "sk-draft-secret-never-echo-8888"
    draft_out = _run(
        admin_service.discover_models_for_draft(
            gateway_sqlite_db,
            tenant_a,
            ProviderModelDiscoverRequest(
                protocol="openai_compatible",
                vendor="openai",
                base_url="https://api.openai.com/v1",
                api_key=draft_secret,
            ),
        )
    )
    assert draft_out.credential_source == "draft_key"
    assert draft_out.credential_masked == ""
    assert draft_secret not in draft_out.model_dump_json()
    assert captured_calls[-1]["api_key"] == draft_secret

    # 2. stored_key decrypts in memory and only returns masked value
    stored_out = _run(
        admin_service.discover_models_for_provider(
            gateway_sqlite_db, tenant_a, provider_a.id
        )
    )
    assert stored_out.credential_source == "stored_key"
    assert stored_out.credential_masked != ""
    assert stored_secret not in stored_out.model_dump_json()
    assert captured_calls[-1]["api_key"] == stored_secret

    # 3. Cross-tenant isolation: Tenant B gets 404 on BOTH saved & draft-with-provider_id
    with pytest.raises(GatewayHttpError) as exc_saved:
        _run(
            admin_service.discover_models_for_provider(
                gateway_sqlite_db, tenant_b, provider_a.id
            )
        )
    assert exc_saved.value.status_code == 404

    with pytest.raises(GatewayHttpError) as exc_draft:
        _run(
            admin_service.discover_models_for_draft(
                gateway_sqlite_db,
                tenant_b,
                ProviderModelDiscoverRequest(
                    protocol="openai_compatible",
                    vendor="openai",
                    base_url="https://api.openai.com/v1",
                    provider_id=provider_a.id,
                ),
            )
        )
    assert exc_draft.value.status_code == 404


# ---------------------------------------------------------------------------
# 6. Route Ordering, Control-Plane RBAC, Proxy Forwarding & Error Envelope
# ---------------------------------------------------------------------------


def test_discover_models_route_registered_before_provider_id_in_both_routers() -> None:
    cp_paths = [r.path for r in control_plane_routes.router.routes]
    ia_paths = [r.path for r in internal_admin_routes.router.routes]

    assert cp_paths.index("/gateway/providers/discover-models") < cp_paths.index(
        "/gateway/providers/{provider_id}"
    )
    assert ia_paths.index("/internal/admin/providers/discover-models") < ia_paths.index(
        "/internal/admin/providers/{provider_id}"
    )


def _find_route_dep_callables(path: str, method: str) -> list[Any]:
    matches = []
    for route in control_plane_routes.router.routes:
        if getattr(route, "path", None) == path and method in getattr(route, "methods", set()):
            for dep in getattr(route, "dependencies", []):
                matches.append(dep.dependency)
    return matches


def test_control_plane_rbac_readonly_vs_manage(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id = uuid.uuid4()
    user_id = uuid.uuid4()
    provider_id = uuid.uuid4()

    list_deps = _find_route_dep_callables("/gateway/vendor-catalog", "GET")
    draft_deps = _find_route_dep_callables("/gateway/providers/discover-models", "POST")
    saved_deps = _find_route_dep_callables(
        "/gateway/providers/{provider_id}/models/discover", "POST"
    )
    assert len(list_deps) == 1 and len(draft_deps) == 1 and len(saved_deps) == 1

    def allow_list() -> None:
        return None

    def deny_manage() -> None:
        raise HTTPException(status_code=403, detail="Not enough permissions")

    monkeypatch.setattr(platform_audit, "should_log_operation", lambda _req: False)
    monkeypatch.setattr(settings, "GATEWAY_MODE", "embedded")
    overrides = {
        get_current_tenant_context: lambda: TenantContext(
            tenant_id=tenant_id, tenant_code="t1", user_id=user_id
        ),
        get_current_principal: lambda: Principal(id=user_id, is_superuser=False),
        list_deps[0]: allow_list,
        draft_deps[0]: deny_manage,
        saved_deps[0]: deny_manage,
    }
    main_app.dependency_overrides.update(overrides)
    try:
        client = TestClient(main_app, raise_server_exceptions=False)
        r_cat = client.get("/api/v1/gateway/vendor-catalog")
        assert r_cat.status_code == 200
        assert len(r_cat.json()["vendors"]) == 29

        r_draft = client.post(
            "/api/v1/gateway/providers/discover-models",
            json={"protocol": "mock", "vendor": "mock", "base_url": "mock://local/v1"},
        )
        assert r_draft.status_code == 403

        r_saved = client.post(
            f"/api/v1/gateway/providers/{provider_id}/models/discover"
        )
        assert r_saved.status_code == 403
    finally:
        for k in overrides:
            main_app.dependency_overrides.pop(k, None)


def test_control_plane_proxy_mode_forwards_all_three_endpoints(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = uuid.uuid4()
    user_id = uuid.uuid4()
    provider_id = uuid.uuid4()

    list_deps = _find_route_dep_callables("/gateway/vendor-catalog", "GET")
    draft_deps = _find_route_dep_callables("/gateway/providers/discover-models", "POST")
    saved_deps = _find_route_dep_callables(
        "/gateway/providers/{provider_id}/models/discover", "POST"
    )

    forwarded: list[tuple[str, str, uuid.UUID, uuid.UUID | None, Any]] = []

    async def fake_forward_json(
        method: str,
        internal_path: str,
        *,
        tenant_id: uuid.UUID,
        actor_user_id: uuid.UUID | None = None,
        workspace_id: uuid.UUID | None = None,
        params: dict[str, Any] | None = None,
        json_body: Any = None,
    ) -> Any:
        _ = (workspace_id, params)
        forwarded.append((method, internal_path, tenant_id, actor_user_id, json_body))
        if internal_path == "/vendor-catalog":
            return build_vendor_catalog()
        return {
            "source": "mock",
            "discovery_protocol": "mock",
            "endpoint_url": "mock://custom.local/v1",
            "credential_source": "none",
            "credential_masked": "",
            "models": [
                {
                    "id": "gpt-6-luna",
                    "display_name": None,
                    "owned_by": "mock",
                    "context_window": 922_000,
                    "max_output_tokens": 128_000,
                    "source": "mock",
                    "recommended": True,
                }
            ],
            "total": 1,
            "latency_ms": 0,
            "warning": None,
            "warning_code": None,
            "upstream_error": None,
        }

    monkeypatch.setattr(platform_audit, "should_log_operation", lambda _req: False)
    monkeypatch.setattr(settings, "GATEWAY_MODE", "proxy")
    monkeypatch.setattr(control_plane_routes.proxy_client, "forward_json", fake_forward_json)

    overrides = {
        get_current_tenant_context: lambda: TenantContext(
            tenant_id=tenant_id, tenant_code="t1", user_id=user_id
        ),
        get_current_principal: lambda: Principal(id=user_id, is_superuser=True),
        list_deps[0]: lambda: None,
        draft_deps[0]: lambda: None,
        saved_deps[0]: lambda: None,
    }
    main_app.dependency_overrides.update(overrides)
    try:
        client = TestClient(main_app, raise_server_exceptions=False)

        r1 = client.get("/api/v1/gateway/vendor-catalog")
        assert r1.status_code == 200

        r2 = client.post(
            "/api/v1/gateway/providers/discover-models",
            json={"protocol": "mock", "vendor": "mock", "base_url": "mock://custom.local/v1"},
        )
        assert r2.status_code == 200

        r3 = client.post(f"/api/v1/gateway/providers/{provider_id}/models/discover")
        assert r3.status_code == 200

        assert [(m, p, tid, uid) for m, p, tid, uid, _ in forwarded] == [
            ("GET", "/vendor-catalog", tenant_id, user_id),
            ("POST", "/providers/discover-models", tenant_id, user_id),
            ("POST", f"/providers/{provider_id}/models/discover", tenant_id, user_id),
        ]
    finally:
        for k in overrides:
            main_app.dependency_overrides.pop(k, None)


def test_control_plane_ssrf_and_invalid_url_return_stable_error_codes(
    gateway_sqlite_db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verifies control-plane 400 error envelope exposes INVALID_UPSTREAM_URL / UPSTREAM_URL_BLOCKED
    as top-level `code` matching ProvidersPage.tsx ApiError.code handling."""
    tenant_id = uuid.uuid4()
    user_id = uuid.uuid4()
    draft_deps = _find_route_dep_callables("/gateway/providers/discover-models", "POST")

    @contextmanager
    def _fake_session(_tid: uuid.UUID):
        yield gateway_sqlite_db

    monkeypatch.setattr(platform_audit, "should_log_operation", lambda _req: False)
    monkeypatch.setattr(settings, "GATEWAY_MODE", "embedded")
    monkeypatch.setattr(control_plane_routes, "gateway_tenant_session", _fake_session)

    overrides = {
        get_current_tenant_context: lambda: TenantContext(
            tenant_id=tenant_id, tenant_code="t1", user_id=user_id
        ),
        get_current_principal: lambda: Principal(id=user_id, is_superuser=True),
        draft_deps[0]: lambda: None,
    }
    main_app.dependency_overrides.update(overrides)
    try:
        client = TestClient(main_app, raise_server_exceptions=False)

        r_invalid = client.post(
            "/api/v1/gateway/providers/discover-models",
            json={
                "protocol": "openai_compatible",
                "vendor": "openai",
                "base_url": "file:///etc/passwd",
            },
        )
        assert r_invalid.status_code == 400
        assert r_invalid.json()["code"] == "INVALID_UPSTREAM_URL", r_invalid.json()

        r_blocked = client.post(
            "/api/v1/gateway/providers/discover-models",
            json={
                "protocol": "openai_compatible",
                "vendor": "openai",
                "base_url": "http://169.254.169.254/latest/meta-data",
            },
        )
        assert r_blocked.status_code == 400
        assert r_blocked.json()["code"] == "UPSTREAM_URL_BLOCKED", r_blocked.json()
    finally:
        for k in overrides:
            main_app.dependency_overrides.pop(k, None)
