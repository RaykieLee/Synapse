from __future__ import annotations

import asyncio
import hashlib
import json
import math
import random
import re
import time
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import httpx
import litellm
from sqlalchemy import update
from sqlalchemy.orm import Session, selectinload

from app.modules.gateway.application.alert_service import alert_service
from app.modules.gateway.domain.context_analyzer import (
    analyze_prompt_context,
    extract_cache_tokens,
    extract_turn_summary,
    lookup_context_window,
)
from app.modules.gateway.domain.crypto import decrypt_secret
from app.modules.gateway.domain.errors import (
    GatewayHttpError,
    RedactionFailedError,
    UpstreamError,
)
from app.modules.gateway.domain.redaction import (
    PLACEHOLDER_RE,
    RedactionEngine,
    StreamUnredactor,
)
from app.modules.gateway.domain.request_headers import request_headers_dict
from app.modules.gateway.infrastructure.database import (
    commit_and_rebind,
    gateway_tenant_session,
)
from app.modules.gateway.infrastructure.models import (
    ApiKey,
    GatewayRequest,
    Provider,
    ProviderKey,
    RedactionConfig,
    RedactionRule,
    RequestAttempt,
    RouteGroup,
    RouteGroupMember,
)
from app.modules.gateway.infrastructure.redis_store import gateway_runtime_state

litellm.telemetry = False
litellm.suppress_debug_info = True


@dataclass
class RouteCandidate:
    provider_id: uuid.UUID
    provider_slug: str
    provider_name: str
    protocol: str
    base_url: str
    api_key_encrypted: str
    timeout_seconds: float
    extra_config: dict[str, Any]
    model_id: str
    weight: int = 100
    vendor: str = ""
    key_id: uuid.UUID | None = None
    key_label: str = ""
    request_headers: dict[str, str] = field(default_factory=dict)


def _expand_provider_keys(
    p: Provider, model_id: str, member_weight: int = 100
) -> list[RouteCandidate]:
    enabled_keys = [
        k
        for k in sorted(p.keys or [], key=lambda x: (x.position, str(x.id)))
        if k.enabled
    ]
    if not enabled_keys:
        return [
            RouteCandidate(
                provider_id=p.id,
                provider_slug=p.slug,
                provider_name=p.name,
                protocol=p.protocol,
                base_url=p.base_url,
                api_key_encrypted=p.api_key_encrypted,
                timeout_seconds=p.timeout_seconds,
                extra_config=p.extra_config or {},
                model_id=model_id,
                weight=member_weight,
                vendor=p.vendor or "",
            )
        ]

    mode = (p.key_routing or "order").lower()
    if mode == "rotate":
        offset = gateway_runtime_state.next_round_robin_offset(
            f"{p.tenant_id}:provider_key:{p.id}", len(enabled_keys)
        )
        ordered_keys = enabled_keys[offset:] + enabled_keys[:offset]
    elif mode == "least_used":
        ordered_keys = sorted(
            enabled_keys, key=lambda k: (k.request_count, k.position, str(k.id))
        )
    elif mode == "weighted":
        pool = list(enabled_keys)
        ordered_keys = []
        while pool:
            ws = [max(1, k.weight) for k in pool]
            chosen = random.choices(pool, weights=ws, k=1)[0]
            ordered_keys.append(chosen)
            pool.remove(chosen)
    else:
        ordered_keys = enabled_keys

    if p.sink_on_429 and mode != "rotate":
        ordered_keys = sorted(
            ordered_keys,
            key=lambda k: gateway_runtime_state.sink_rank(str(p.id), str(k.id)),
        )

    candidates = [
        RouteCandidate(
            provider_id=p.id,
            provider_slug=p.slug,
            provider_name=f"{p.name} ({k.label})" if k.label else p.name,
            protocol=p.protocol,
            base_url=p.base_url,
            api_key_encrypted=k.api_key_encrypted,
            timeout_seconds=p.timeout_seconds,
            extra_config=p.extra_config or {},
            model_id=model_id,
            weight=member_weight,
            vendor=p.vendor or "",
            key_id=k.id,
            key_label=k.label,
            request_headers=request_headers_dict(k.request_headers_encrypted),
        )
        for k in ordered_keys
    ]
    healthy = [
        c
        for c in candidates
        if not gateway_runtime_state.is_in_cooldown(
            str(c.provider_id),
            c.model_id,
            key_id=str(c.key_id) if c.key_id else None,
        )
    ]
    cooling = [
        c
        for c in candidates
        if gateway_runtime_state.is_in_cooldown(
            str(c.provider_id),
            c.model_id,
            key_id=str(c.key_id) if c.key_id else None,
        )
    ]
    return healthy + cooling


def resolve_candidates(
    db: Session,
    tenant_id: uuid.UUID,
    requested_model: str,
    api_key: ApiKey | None = None,
) -> tuple[str | None, list[RouteCandidate], bool]:
    """Resolve requested model into (resolved_group_slug, ordered_candidates, group_semantic_pii)."""
    allowed_groups = set(api_key.allowed_groups or []) if api_key else set()

    group = (
        db.query(RouteGroup)
        .options(
            selectinload(RouteGroup.members)
            .selectinload(RouteGroupMember.provider)
            .selectinload(Provider.keys)
        )
        .filter(
            RouteGroup.tenant_id == tenant_id,
            RouteGroup.slug == requested_model,
            RouteGroup.enabled.is_(True),
        )
        .first()
    )
    if group is not None:
        if allowed_groups and group.slug not in allowed_groups:
            raise GatewayHttpError(
                403,
                f"API key '{api_key.name if api_key else ''}' is not permitted to access route group '{group.slug}'",
                "permission_denied",
            )
        enabled_members = [
            m
            for m in sorted(group.members, key=lambda m: m.position)
            if m.enabled and m.provider and m.provider.enabled
        ]
        if not enabled_members:
            raise GatewayHttpError(
                503,
                f"Route group '{group.slug}' has no enabled upstream candidates",
                "no_candidates",
            )

        if group.strategy == "weighted":
            pool = list(enabled_members)
            ordered_members = []
            while pool:
                ws = [max(1, m.weight) for m in pool]
                chosen = random.choices(pool, weights=ws, k=1)[0]
                ordered_members.append(chosen)
                pool.remove(chosen)
        elif group.strategy == "round_robin":
            offset = gateway_runtime_state.next_round_robin_offset(
                f"{tenant_id}:group:{group.slug}", len(enabled_members)
            )
            ordered_members = enabled_members[offset:] + enabled_members[:offset]
        else:
            ordered_members = enabled_members

        expanded: list[RouteCandidate] = []
        for m in ordered_members:
            expanded.extend(_expand_provider_keys(m.provider, m.model_id, m.weight))

        healthy = [
            c
            for c in expanded
            if not gateway_runtime_state.is_in_cooldown(
                str(c.provider_id),
                c.model_id,
                key_id=str(c.key_id) if c.key_id else None,
            )
        ]
        cooling = [
            c
            for c in expanded
            if gateway_runtime_state.is_in_cooldown(
                str(c.provider_id),
                c.model_id,
                key_id=str(c.key_id) if c.key_id else None,
            )
        ]
        return group.slug, healthy + cooling, bool(group.semantic_pii_enabled)

    if "/" in requested_model:
        slug, model_id = requested_model.split("/", 1)
        if (
            allowed_groups
            and slug not in allowed_groups
            and requested_model not in allowed_groups
        ):
            raise GatewayHttpError(
                403,
                f"API key is restricted to groups {sorted(allowed_groups)}; direct access to '{requested_model}' is denied",
                "permission_denied",
            )
        p = (
            db.query(Provider)
            .options(selectinload(Provider.keys))
            .filter(
                Provider.tenant_id == tenant_id,
                Provider.slug == slug,
                Provider.enabled.is_(True),
            )
            .first()
        )
        if p is None:
            raise GatewayHttpError(
                404, f"Provider '{slug}' not found or disabled", "model_not_found"
            )
        return None, _expand_provider_keys(p, model_id), False

    if allowed_groups:
        raise GatewayHttpError(
            403,
            f"API key is restricted to route groups {sorted(allowed_groups)}",
            "permission_denied",
        )
    providers = (
        db.query(Provider)
        .options(selectinload(Provider.keys))
        .filter(Provider.tenant_id == tenant_id, Provider.enabled.is_(True))
        .all()
    )
    matches: list[RouteCandidate] = []
    for p in providers:
        if requested_model in (p.models or []):
            matches.extend(_expand_provider_keys(p, requested_model))
    if not matches:
        raise GatewayHttpError(
            404,
            f"Model or route group '{requested_model}' not found",
            "model_not_found",
        )
    return None, matches, False


def build_redaction_engine(
    db: Session, tenant_id: uuid.UUID
) -> tuple[bool, RedactionEngine | None]:
    cfg = (
        db.query(RedactionConfig).filter(RedactionConfig.tenant_id == tenant_id).first()
    )
    if cfg is None:
        from app.modules.gateway.infrastructure.seed import (
            ensure_tenant_gateway_defaults,
        )

        ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=False)
        cfg = (
            db.query(RedactionConfig)
            .filter(RedactionConfig.tenant_id == tenant_id)
            .first()
        )
    if not cfg or not cfg.enabled:
        return False, None
    rules = (
        db.query(RedactionRule)
        .filter(
            RedactionRule.tenant_id == tenant_id,
            RedactionRule.enabled.is_(True),
        )
        .all()
    )
    rule_dicts = [
        {
            "name": r.name,
            "category": r.category,
            "pattern": r.pattern,
            "placeholder_prefix": r.placeholder_prefix,
            "validator": r.validator or "",
            "enabled": r.enabled,
        }
        for r in rules
    ]
    engine = RedactionEngine(
        rules=rule_dicts,
        hmac_salt=cfg.hmac_salt,
        vault=gateway_runtime_state,
        ttl_seconds=cfg.ttl_seconds,
        fail_closed=cfg.fail_closed,
        semantic_pii_url=cfg.semantic_pii_url or "",
    )
    return True, engine


def _extract_last_user_text(messages: list[dict[str, Any]]) -> str:
    for msg in reversed(messages):
        if msg.get("role") == "user":
            content = msg.get("content", "")
            if isinstance(content, str):
                return content
            if isinstance(content, list):
                return " ".join(
                    p.get("text", "")
                    for p in content
                    if isinstance(p, dict) and p.get("type") == "text"
                )
    return ""


async def _call_mock_non_stream(
    candidate: RouteCandidate, payload: dict[str, Any]
) -> dict[str, Any]:
    extra = candidate.extra_config or {}
    delay_ms = int(extra.get("latency_ms", 45))
    await asyncio.sleep(delay_ms / 1000.0)

    sim_err = extra.get("simulate_error")
    if sim_err:
        code = int(sim_err)
        retryable = code in (401, 403, 408, 429, 500, 502, 503, 504)
        raise UpstreamError(
            status_code=code,
            message=f"Simulated upstream HTTP {code} from {candidate.provider_name}",
            error_type="rate_limit_error" if code == 429 else "upstream_error",
            retryable=retryable,
        )

    messages = payload.get("messages", [])
    user_text = _extract_last_user_text(messages)
    placeholders = PLACEHOLDER_RE.findall(user_text)

    if placeholders:
        ph_summary = ", ".join(dict.fromkeys(placeholders))
        reply = (
            f"[{candidate.provider_name} · {candidate.model_id}] "
            f"Received your request safely. Referenced protected values: {ph_summary}. "
            f"Prompt echo: {user_text}"
        )
    else:
        reply = (
            f"[{candidate.provider_name} · {candidate.model_id}] "
            f'Handled via Synapse Gateway. You said: "{user_text[:240]}"'
        )

    prompt_tokens = max(8, len(user_text.split()) * 2 + 12)
    completion_tokens = max(12, len(reply.split()) * 2)

    choice: dict[str, Any] = {
        "index": 0,
        "message": {"role": "assistant", "content": reply},
        "finish_reason": "stop",
    }

    tools = payload.get("tools")
    if isinstance(tools, list) and tools and payload.get("tool_choice") != "none":
        first_tool = tools[0].get("function", {})
        tool_name = first_tool.get("name", "lookup")
        arg_val = placeholders[0] if placeholders else user_text[:60]
        choice = {
            "index": 0,
            "message": {
                "role": "assistant",
                "content": None,
                "tool_calls": [
                    {
                        "id": f"call_{uuid.uuid4().hex[:12]}",
                        "type": "function",
                        "function": {
                            "name": tool_name,
                            "arguments": json.dumps(
                                {"query": arg_val}, ensure_ascii=False
                            ),
                        },
                    }
                ],
            },
            "finish_reason": "tool_calls",
        }

    return {
        "id": f"chatcmpl-{uuid.uuid4().hex[:16]}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": candidate.model_id,
        "choices": [choice],
        "usage": {
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": prompt_tokens + completion_tokens,
        },
    }


async def _call_mock_stream(
    candidate: RouteCandidate, payload: dict[str, Any]
) -> AsyncIterator[dict[str, Any]]:
    extra = candidate.extra_config or {}
    delay_ms = int(extra.get("latency_ms", 35))
    await asyncio.sleep(delay_ms / 1000.0)

    sim_err = extra.get("simulate_error")
    if sim_err:
        code = int(sim_err)
        retryable = code in (401, 403, 408, 429, 500, 502, 503, 504)
        raise UpstreamError(
            status_code=code,
            message=f"Simulated upstream HTTP {code} from {candidate.provider_name}",
            error_type="rate_limit_error" if code == 429 else "upstream_error",
            retryable=retryable,
        )

    messages = payload.get("messages", [])
    user_text = _extract_last_user_text(messages)
    placeholders = PLACEHOLDER_RE.findall(user_text)
    if placeholders:
        ph_summary = ", ".join(dict.fromkeys(placeholders))
        full_text = (
            f"[{candidate.provider_name} · {candidate.model_id}] "
            f"Streamed safely with restored values: {ph_summary}."
        )
    else:
        full_text = (
            f"[{candidate.provider_name} · {candidate.model_id}] "
            f'Streamed response via Synapse Gateway for: "{user_text[:200]}"'
        )

    chunk_size = 9
    pieces = [
        full_text[i : i + chunk_size] for i in range(0, len(full_text), chunk_size)
    ]
    cmpl_id = f"chatcmpl-{uuid.uuid4().hex[:16]}"
    created = int(time.time())

    for idx, piece in enumerate(pieces):
        if extra.get("simulate_mid_stream_error") and idx == 2:
            raise UpstreamError(
                status_code=502,
                message="Simulated mid-stream disconnect after first token",
                error_type="mid_stream_error",
                retryable=False,
            )
        yield {
            "id": cmpl_id,
            "object": "chat.completion.chunk",
            "created": created,
            "model": candidate.model_id,
            "choices": [
                {"index": 0, "delta": {"content": piece}, "finish_reason": None}
            ],
        }
        await asyncio.sleep(0.015)

    prompt_tokens = max(8, len(user_text.split()) * 2 + 12)
    completion_tokens = max(12, len(full_text.split()) * 2)
    yield {
        "id": cmpl_id,
        "object": "chat.completion.chunk",
        "created": created,
        "model": candidate.model_id,
        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
        "usage": {
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": prompt_tokens + completion_tokens,
        },
    }


_LITELLM_VENDOR_PREFIXES = {
    "anthropic": "anthropic",
    "gemini": "gemini",
    "deepseek": "deepseek",
    "groq": "groq",
    "mistral": "mistral",
    "xai": "xai",
    "cohere": "cohere_chat",
    "perplexity": "perplexity",
    "azure": "azure",
    "bedrock": "bedrock",
    "vertex": "vertex_ai",
    "openrouter": "openrouter",
    "together": "together_ai",
    "fireworks": "fireworks_ai",
    "ollama": "ollama",
}


def _litellm_model_name(candidate: RouteCandidate) -> str:
    if candidate.protocol == "anthropic":
        return (
            candidate.model_id
            if candidate.model_id.startswith("anthropic/")
            else f"anthropic/{candidate.model_id}"
        )
    if candidate.protocol == "gemini":
        return (
            candidate.model_id
            if candidate.model_id.startswith("gemini/")
            else f"gemini/{candidate.model_id}"
        )
    if candidate.protocol == "litellm_native":
        prefix = _LITELLM_VENDOR_PREFIXES.get(candidate.vendor.lower())
        if prefix and not candidate.model_id.startswith(f"{prefix}/"):
            return f"{prefix}/{candidate.model_id}"
        return candidate.model_id
    if "/" in candidate.model_id and not candidate.base_url:
        return candidate.model_id
    return f"openai/{candidate.model_id}"


def _classify_litellm_error(exc: Exception) -> UpstreamError:
    status_code = getattr(exc, "status_code", None)
    if not isinstance(status_code, int):
        status_code = 502
    retryable = status_code in (401, 403, 408, 429, 500, 502, 503, 504)
    return UpstreamError(
        status_code=status_code,
        message=str(exc)[:400],
        error_type=type(exc).__name__,
        retryable=retryable,
    )


async def call_upstream_non_stream(
    candidate: RouteCandidate, payload: dict[str, Any]
) -> dict[str, Any]:
    if candidate.protocol == "mock":
        return await _call_mock_non_stream(candidate, payload)

    api_key = decrypt_secret(candidate.api_key_encrypted)
    kwargs: dict[str, Any] = {
        "model": _litellm_model_name(candidate),
        "messages": payload.get("messages", []),
        "api_key": api_key or "dummy",
        "timeout": candidate.timeout_seconds,
        "stream": False,
    }
    if candidate.base_url:
        kwargs["api_base"] = candidate.base_url
    if candidate.request_headers:
        kwargs["extra_headers"] = dict(candidate.request_headers)
    for opt in (
        "temperature",
        "max_tokens",
        "top_p",
        "tools",
        "tool_choice",
        "response_format",
        "stop",
    ):
        if opt in payload and payload[opt] is not None:
            kwargs[opt] = payload[opt]

    try:
        resp = await litellm.acompletion(**kwargs)
        return resp.model_dump() if hasattr(resp, "model_dump") else dict(resp)
    except Exception as exc:
        raise _classify_litellm_error(exc) from exc


def _mock_embedding_vector(text: str, dims: int = 16) -> list[float]:
    digest = hashlib.sha256(text.encode("utf-8")).digest()
    raw = [
        round(((digest[i % len(digest)] / 127.5) - 1.0), 6)
        for i in range(dims)
    ]
    norm = math.sqrt(sum(v * v for v in raw)) or 1.0
    return [round(v / norm, 6) for v in raw]


async def execute_embeddings(
    db: Session,
    tenant_id: uuid.UUID,
    payload: dict[str, Any],
    api_key: ApiKey | None,
) -> dict[str, Any]:
    """Generate OpenAI-compatible embeddings routed through Gateway providers."""
    requested_model = str(payload.get("model") or "").strip()
    if not requested_model:
        raise GatewayHttpError(400, "Field 'model' is required", "invalid_request_error")
    raw_input = payload.get("input")
    if isinstance(raw_input, str):
        inputs = [raw_input]
    elif isinstance(raw_input, list) and raw_input and all(
        isinstance(item, str) for item in raw_input
    ):
        inputs = list(raw_input)
    else:
        raise GatewayHttpError(
            400,
            "Field 'input' must be a non-empty string or array of strings",
            "invalid_request_error",
        )

    _group, candidates, _pii = resolve_candidates(
        db, tenant_id, requested_model, api_key
    )
    last_error: UpstreamError | None = None
    for cand in candidates:
        if cand.protocol == "mock":
            total_tokens = sum(max(1, len(item.split())) for item in inputs)
            return {
                "object": "list",
                "data": [
                    {
                        "object": "embedding",
                        "index": idx,
                        "embedding": _mock_embedding_vector(item),
                    }
                    for idx, item in enumerate(inputs)
                ],
                "model": cand.model_id,
                "usage": {
                    "prompt_tokens": total_tokens,
                    "total_tokens": total_tokens,
                },
                "_provider_slug": cand.provider_slug,
                "_model_id": cand.model_id,
            }

        upstream_key = decrypt_secret(cand.api_key_encrypted)
        kwargs: dict[str, Any] = {
            "model": _litellm_model_name(cand),
            "input": inputs,
            "api_key": upstream_key or "dummy",
            "timeout": cand.timeout_seconds,
        }
        if cand.base_url:
            kwargs["api_base"] = cand.base_url
        if cand.request_headers:
            kwargs["extra_headers"] = dict(cand.request_headers)
        try:
            resp = await litellm.aembedding(**kwargs)
            dumped = resp.model_dump() if hasattr(resp, "model_dump") else dict(resp)
            dumped["_provider_slug"] = cand.provider_slug
            dumped["_model_id"] = cand.model_id
            return dumped
        except Exception as exc:
            last_error = _classify_litellm_error(exc)
            continue

    if last_error is not None:
        raise GatewayHttpError(
            last_error.status_code,
            last_error.message,
            last_error.error_type,
        )
    raise GatewayHttpError(503, "No available embedding provider candidates", "no_candidates")


_RERANK_LITELLM_VENDOR_PREFIXES = {
    "cohere": "cohere",
    "qwen": "dashscope",
    "dashscope": "dashscope",
    "together": "together_ai",
    "fireworks": "fireworks_ai",
    "vertex": "vertex_ai",
    "azure": "azure_ai",
    "jina": "jina_ai",
    "voyage": "voyage",
    "deepinfra": "deepinfra",
    "huggingface": "huggingface",
    "vllm": "hosted_vllm",
}

_RERANK_TOKEN_RE = re.compile(r"[a-z0-9]+|[\u4e00-\u9fff]")


def _rerank_doc_text(item: Any) -> str:
    if isinstance(item, str):
        return item
    if isinstance(item, dict):
        text = item.get("text")
        if isinstance(text, str):
            return text
        return json.dumps(item, ensure_ascii=False, sort_keys=True)
    return str(item)


def _mock_rerank_score(query: str, document: str) -> float:
    q_norm = query.strip().lower()
    d_norm = document.strip().lower()
    if not q_norm or not d_norm:
        return 0.0
    q_tokens = set(_RERANK_TOKEN_RE.findall(q_norm))
    d_tokens = set(_RERANK_TOKEN_RE.findall(d_norm))
    overlap = (len(q_tokens & d_tokens) / len(q_tokens)) if q_tokens else 0.0
    exact_bonus = 0.25 if q_norm in d_norm else 0.0
    digest = hashlib.sha256(f"{q_norm}\x00{d_norm}".encode()).digest()
    tie_breaker = (digest[0] / 255.0) * 0.01
    score = min(0.9999, 0.05 + overlap * 0.70 + exact_bonus + tie_breaker)
    return round(score, 6)


def _litellm_rerank_model_name(candidate: RouteCandidate) -> str:
    prefix = _RERANK_LITELLM_VENDOR_PREFIXES.get(candidate.vendor.lower())
    if prefix and not candidate.model_id.startswith(f"{prefix}/"):
        return f"{prefix}/{candidate.model_id}"
    return candidate.model_id


def _normalize_rerank_response(
    raw: dict[str, Any],
    *,
    documents: list[Any],
    model_id: str,
    provider_slug: str,
    top_n: int | None,
    return_documents: bool,
) -> dict[str, Any]:
    raw_results = raw.get("results")
    if raw_results is None and isinstance(raw.get("output"), dict):
        raw_results = raw["output"].get("results")
    if raw_results is None:
        raw_results = raw.get("data")
    if not isinstance(raw_results, list):
        raise ValueError("Upstream rerank response missing 'results' list")

    doc_count = len(documents)
    normalized: list[dict[str, Any]] = []
    seen_indices: set[int] = set()
    for entry in raw_results:
        if hasattr(entry, "model_dump"):
            entry = entry.model_dump()
        if not isinstance(entry, dict):
            continue
        idx = entry.get("index")
        if isinstance(idx, bool) or not isinstance(idx, int) or not 0 <= idx < doc_count:
            continue
        if idx in seen_indices:
            continue
        raw_score = entry.get("relevance_score")
        if raw_score is None:
            raw_score = entry.get("score")
        if isinstance(raw_score, bool) or not isinstance(raw_score, (int, float)):
            continue
        score = float(raw_score)
        if not math.isfinite(score):
            continue
        seen_indices.add(idx)
        item: dict[str, Any] = {"index": idx, "relevance_score": score}
        if return_documents:
            doc_val = entry.get("document")
            if isinstance(doc_val, dict):
                item["document"] = doc_val
            elif isinstance(doc_val, str):
                item["document"] = {"text": doc_val}
            else:
                item["document"] = {"text": _rerank_doc_text(documents[idx])}
        normalized.append(item)

    if documents and not normalized:
        raise ValueError("Upstream rerank response contained no valid ranked items")

    normalized.sort(key=lambda item: item["relevance_score"], reverse=True)
    if top_n is not None:
        normalized = normalized[:top_n]

    result: dict[str, Any] = {
        "id": str(raw.get("id") or f"rerank_{uuid.uuid4().hex[:16]}"),
        "model": str(raw.get("model") or model_id),
        "results": normalized,
        "_provider_slug": provider_slug,
        "_model_id": model_id,
    }
    if isinstance(raw.get("usage"), dict):
        result["usage"] = raw["usage"]
    elif isinstance(raw.get("meta"), dict):
        result["meta"] = raw["meta"]
    return result


async def execute_rerank(
    db: Session,
    tenant_id: uuid.UUID,
    payload: dict[str, Any],
    api_key: ApiKey | None,
) -> dict[str, Any]:
    """Rerank candidate documents routed through Gateway providers."""
    requested_model = str(payload.get("model") or "").strip()
    if not requested_model:
        raise GatewayHttpError(400, "Field 'model' is required", "invalid_request_error")
    raw_query = payload.get("query")
    if not isinstance(raw_query, str) or not raw_query.strip():
        raise GatewayHttpError(
            400, "Field 'query' must be a non-empty string", "invalid_request_error"
        )
    raw_documents = payload.get("documents")
    if (
        not isinstance(raw_documents, list)
        or not raw_documents
        or len(raw_documents) > 500
        or not all(isinstance(item, (str, dict)) for item in raw_documents)
    ):
        raise GatewayHttpError(
            400,
            "Field 'documents' must be a non-empty array of strings or objects (max 500)",
            "invalid_request_error",
        )
    raw_top_n = payload.get("top_n")
    top_n: int | None = None
    if raw_top_n is not None:
        if isinstance(raw_top_n, bool) or not isinstance(raw_top_n, int) or raw_top_n < 1:
            raise GatewayHttpError(
                400, "Field 'top_n' must be a positive integer", "invalid_request_error"
            )
        top_n = min(raw_top_n, len(raw_documents))
    return_documents = bool(payload.get("return_documents", False))

    _group, candidates, _pii = resolve_candidates(
        db, tenant_id, requested_model, api_key
    )
    last_error: UpstreamError | None = None
    for cand in candidates:
        if cand.protocol == "mock":
            extra = cand.extra_config or {}
            sim_err = extra.get("simulate_error")
            if sim_err:
                code = int(sim_err)
                last_error = UpstreamError(
                    status_code=code,
                    message=f"Simulated upstream HTTP {code} from {cand.provider_name}",
                    error_type="rate_limit_error" if code == 429 else "upstream_error",
                    retryable=code in (401, 403, 408, 429, 500, 502, 503, 504),
                )
                continue
            scored = [
                {
                    "index": idx,
                    "relevance_score": _mock_rerank_score(
                        raw_query, _rerank_doc_text(doc)
                    ),
                }
                for idx, doc in enumerate(raw_documents)
            ]
            total_tokens = max(
                1,
                len(raw_query.split())
                + sum(len(_rerank_doc_text(doc).split()) for doc in raw_documents),
            )
            return _normalize_rerank_response(
                {
                    "id": f"rerank_{uuid.uuid4().hex[:16]}",
                    "model": cand.model_id,
                    "results": scored,
                    "usage": {"total_tokens": total_tokens},
                },
                documents=raw_documents,
                model_id=cand.model_id,
                provider_slug=cand.provider_slug,
                top_n=top_n,
                return_documents=return_documents,
            )

        upstream_key = decrypt_secret(cand.api_key_encrypted)
        if cand.protocol in {"openai_compatible", "openai"} and cand.base_url:
            base = cand.base_url.rstrip("/")
            if not base.startswith(("http://", "https://")):
                last_error = UpstreamError(
                    status_code=502,
                    message=f"Invalid upstream base URL for provider '{cand.provider_slug}'",
                    error_type="upstream_error",
                    retryable=False,
                )
                continue
            headers = dict(cand.request_headers)
            if upstream_key:
                headers["Authorization"] = f"Bearer {upstream_key}"
            body: dict[str, Any] = {
                "model": cand.model_id,
                "query": raw_query,
                "documents": raw_documents,
                "return_documents": return_documents,
            }
            if top_n is not None:
                body["top_n"] = top_n
            try:
                async with httpx.AsyncClient(
                    timeout=min(max(cand.timeout_seconds, 1.0), 60.0),
                    follow_redirects=False,
                    trust_env=False,
                ) as client:
                    resp = await client.post(
                        f"{base}/rerank",
                        headers=headers,
                        json=body,
                    )
                if resp.is_error:
                    retryable = resp.status_code in (
                        401,
                        403,
                        408,
                        429,
                        500,
                        502,
                        503,
                        504,
                    )
                    last_error = UpstreamError(
                        status_code=resp.status_code,
                        message=f"Upstream rerank HTTP {resp.status_code}: {resp.text[:300]}",
                        error_type="upstream_error",
                        retryable=retryable,
                    )
                    continue
                parsed = resp.json()
                if not isinstance(parsed, dict):
                    raise ValueError("Upstream rerank response must be a JSON object")
                return _normalize_rerank_response(
                    parsed,
                    documents=raw_documents,
                    model_id=cand.model_id,
                    provider_slug=cand.provider_slug,
                    top_n=top_n,
                    return_documents=return_documents,
                )
            except (httpx.HTTPError, ValueError, TypeError) as exc:
                last_error = UpstreamError(
                    status_code=502,
                    message=str(exc)[:400],
                    error_type=type(exc).__name__,
                    retryable=True,
                )
                continue

        kwargs: dict[str, Any] = {
            "model": _litellm_rerank_model_name(cand),
            "query": raw_query,
            "documents": raw_documents,
            "api_key": upstream_key or "dummy",
            "timeout": cand.timeout_seconds,
            "return_documents": return_documents,
        }
        if top_n is not None:
            kwargs["top_n"] = top_n
        if cand.base_url:
            kwargs["api_base"] = cand.base_url
        if cand.request_headers:
            kwargs["extra_headers"] = dict(cand.request_headers)
        try:
            resp = await litellm.arerank(**kwargs)
            dumped = resp.model_dump() if hasattr(resp, "model_dump") else dict(resp)
            return _normalize_rerank_response(
                dumped,
                documents=raw_documents,
                model_id=cand.model_id,
                provider_slug=cand.provider_slug,
                top_n=top_n,
                return_documents=return_documents,
            )
        except Exception as exc:
            last_error = _classify_litellm_error(exc)
            continue

    if last_error is not None:
        raise GatewayHttpError(
            last_error.status_code,
            last_error.message,
            last_error.error_type,
        )
    raise GatewayHttpError(503, "No available rerank provider candidates", "no_candidates")


async def call_upstream_stream(
    candidate: RouteCandidate, payload: dict[str, Any]
) -> AsyncIterator[dict[str, Any]]:
    if candidate.protocol == "mock":
        async for chunk in _call_mock_stream(candidate, payload):
            yield chunk
        return

    api_key = decrypt_secret(candidate.api_key_encrypted)
    kwargs: dict[str, Any] = {
        "model": _litellm_model_name(candidate),
        "messages": payload.get("messages", []),
        "api_key": api_key or "dummy",
        "timeout": candidate.timeout_seconds,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    if candidate.base_url:
        kwargs["api_base"] = candidate.base_url
    if candidate.request_headers:
        kwargs["extra_headers"] = dict(candidate.request_headers)
    for opt in ("temperature", "max_tokens", "top_p", "tools", "tool_choice", "stop"):
        if opt in payload and payload[opt] is not None:
            kwargs[opt] = payload[opt]

    try:
        stream = await litellm.acompletion(**kwargs)
        async for chunk in stream:
            yield chunk.model_dump() if hasattr(chunk, "model_dump") else dict(chunk)
    except Exception as exc:
        raise _classify_litellm_error(exc) from exc


async def execute_non_stream_chat(
    db: Session,
    tenant_id: uuid.UUID,
    payload: dict[str, Any],
    api_key: ApiKey | None,
    session_id: str,
    agent_name: str = "",
    workspace_id: uuid.UUID | None = None,
    upstream_loop: asyncio.AbstractEventLoop | None = None,
    trace_id: str | None = None,
    span_id: str | None = None,
    parent_span_id: str | None = None,
    reply_id: str | None = None,
) -> dict[str, Any]:
    req_id = f"req_{uuid.uuid4().hex[:16]}"
    requested_model = str(payload.get("model", ""))
    started = time.perf_counter()
    eff_workspace_id = workspace_id or (api_key.workspace_id if api_key else None)

    scope = (
        f"t:{tenant_id}:key:{api_key.id if api_key else 'playground'}:sess:{session_id}"
    )
    masking_enabled, engine = build_redaction_engine(db, tenant_id)

    gw_req = GatewayRequest(
        id=req_id,
        tenant_id=tenant_id,
        workspace_id=eff_workspace_id,
        api_key_id=api_key.id if api_key else None,
        api_key_name=api_key.name if api_key else "playground",
        session_id=session_id or "default",
        agent_name=(agent_name or (api_key.name if api_key else "playground"))[:80],
        trace_id=trace_id,
        span_id=span_id,
        parent_span_id=parent_span_id,
        reply_id=reply_id,
        requested_model=requested_model,
        context_window=lookup_context_window(requested_model),
        stream=False,
        status="pending",
        http_status=200,
    )
    db.add(gw_req)
    commit_and_rebind(db, tenant_id)

    try:
        resolved_group, candidates, group_semantic_pii = resolve_candidates(
            db, tenant_id, requested_model, api_key
        )
    except GatewayHttpError as exc:
        exc.before_dispatch = True
        gw_req.status = "failed"
        gw_req.http_status = exc.status_code
        gw_req.error_message = exc.message
        gw_req.latency_ms = int((time.perf_counter() - started) * 1000)
        commit_and_rebind(db, tenant_id)
        raise

    gw_req.resolved_group = resolved_group
    commit_and_rebind(db, tenant_id)

    use_semantic_pii = group_semantic_pii or bool(
        api_key and api_key.semantic_pii_enabled
    )
    redacted_payload = payload
    redaction_matches = []
    redaction_cache_hits = 0
    redaction_cache_misses = 0
    if masking_enabled and engine is not None:
        try:
            res = await asyncio.to_thread(
                engine.redact_chat_payload, payload, scope, use_semantic_pii
            )
            redacted_payload = res.payload
            redaction_matches = res.matches
            redaction_cache_hits = res.cache_hits
            redaction_cache_misses = res.cache_misses
            gw_req.redaction_count = res.count
            commit_and_rebind(db, tenant_id)
        except RedactionFailedError as exc:
            gw_req.status = "blocked"
            gw_req.http_status = 422
            gw_req.error_message = str(exc)
            gw_req.latency_ms = int((time.perf_counter() - started) * 1000)
            commit_and_rebind(db, tenant_id)
            raise GatewayHttpError(
                422,
                f"Privacy masking blocked request (fail-closed): {exc}",
                "redaction_error",
            ) from exc

    initial_breakdown = analyze_prompt_context(redacted_payload, requested_model)
    gw_req.prompt_breakdown = initial_breakdown
    gw_req.turn_summary = extract_turn_summary(redacted_payload)
    gw_req.context_window = int(
        initial_breakdown.get("window") or gw_req.context_window
    )
    commit_and_rebind(db, tenant_id)

    attempts_trace: list[dict[str, Any]] = []
    last_error: UpstreamError | None = None

    for idx, cand in enumerate(candidates, start=1):
        att_start = time.perf_counter()
        try:
            if upstream_loop is None:
                upstream_resp = await call_upstream_non_stream(cand, redacted_payload)
            else:
                upstream_resp = await asyncio.wrap_future(
                    asyncio.run_coroutine_threadsafe(
                        call_upstream_non_stream(cand, redacted_payload),
                        upstream_loop,
                    )
                )
            att_ms = int((time.perf_counter() - att_start) * 1000)

            db.add(
                RequestAttempt(
                    tenant_id=tenant_id,
                    request_id=req_id,
                    attempt_index=idx,
                    provider_slug=cand.provider_slug,
                    provider_name=cand.provider_name,
                    model_id=cand.model_id,
                    status="succeeded",
                    http_status=200,
                    latency_ms=att_ms,
                )
            )
            attempts_trace.append(
                {
                    "attempt_index": idx,
                    "provider_slug": cand.provider_slug,
                    "provider_name": cand.provider_name,
                    "model_id": cand.model_id,
                    "status": "succeeded",
                    "http_status": 200,
                    "latency_ms": att_ms,
                    "error_message": None,
                }
            )

            # CRITICAL: Compute turn_summary from redacted payload & redacted upstream
            # response BEFORE unredact_chat_response so raw PII is never persisted.
            redacted_choice = (
                upstream_resp["choices"][0]
                if isinstance(upstream_resp.get("choices"), list)
                and upstream_resp["choices"]
                and isinstance(upstream_resp["choices"][0], dict)
                else {}
            )
            redacted_msg = (
                redacted_choice.get("message")
                if isinstance(redacted_choice.get("message"), dict)
                else {}
            )
            redacted_content = redacted_msg.get("content")
            if isinstance(redacted_content, str):
                redacted_out_text = redacted_content
            elif isinstance(redacted_content, list):
                redacted_out_text = "\n".join(
                    p.get("text", "")
                    for p in redacted_content
                    if isinstance(p, dict) and p.get("type") == "text"
                )
            else:
                redacted_out_text = ""
            redacted_reasoning = redacted_msg.get("reasoning_content")
            if not isinstance(redacted_reasoning, str):
                redacted_reasoning = (
                    redacted_msg.get("reasoning")
                    if isinstance(redacted_msg.get("reasoning"), str)
                    else None
                )
            redacted_tool_calls = (
                redacted_msg.get("tool_calls")
                if isinstance(redacted_msg.get("tool_calls"), list)
                else None
            )
            redacted_finish = (
                redacted_choice.get("finish_reason")
                if isinstance(redacted_choice.get("finish_reason"), str)
                else None
            )
            turn_summary = extract_turn_summary(
                redacted_payload,
                output_text=redacted_out_text,
                reasoning_text=redacted_reasoning,
                tool_calls=redacted_tool_calls,
                finish_reason=redacted_finish,
            )

            final_resp = (
                engine.unredact_chat_response(upstream_resp, scope)
                if (masking_enabled and engine is not None)
                else upstream_resp
            )

            usage = final_resp.get("usage") or {}
            prompt_t = int(usage.get("prompt_tokens") or 0)
            comp_t = int(usage.get("completion_tokens") or 0)
            total_t = int(usage.get("total_tokens") or (prompt_t + comp_t))
            cache_read, cache_write = extract_cache_tokens(usage)
            latency_ms = int((time.perf_counter() - started) * 1000)
            tps = (
                round(comp_t / (latency_ms / 1000.0), 1)
                if (comp_t > 0 and latency_ms > 0)
                else None
            )

            final_breakdown = analyze_prompt_context(
                redacted_payload,
                cand.model_id,
                actual_prompt_tokens=prompt_t if prompt_t > 0 else None,
            )

            gw_req.status = "succeeded"
            gw_req.http_status = 200
            gw_req.final_provider_slug = cand.provider_slug
            gw_req.final_model = cand.model_id
            gw_req.prompt_tokens = prompt_t or int(final_breakdown.get("tokens") or 0)
            gw_req.completion_tokens = comp_t
            gw_req.total_tokens = total_t or (gw_req.prompt_tokens + comp_t)
            gw_req.cache_read_tokens = cache_read
            gw_req.cache_write_tokens = cache_write
            gw_req.context_window = int(
                final_breakdown.get("window") or lookup_context_window(cand.model_id)
            )
            gw_req.prompt_breakdown = final_breakdown
            gw_req.turn_summary = turn_summary
            gw_req.latency_ms = latency_ms
            gw_req.tps = tps

            if api_key is not None:
                db.execute(
                    update(ApiKey)
                    .where(ApiKey.tenant_id == tenant_id, ApiKey.id == api_key.id)
                    .values(
                        total_requests=ApiKey.total_requests + 1,
                        total_tokens=ApiKey.total_tokens + gw_req.total_tokens,
                        last_used_at=datetime.now(UTC),
                    )
                    .execution_options(synchronize_session=False)
                )

            if cand.key_id is not None:
                db.execute(
                    update(ProviderKey)
                    .where(
                        ProviderKey.tenant_id == tenant_id,
                        ProviderKey.id == cand.key_id,
                    )
                    .values(request_count=ProviderKey.request_count + 1)
                    .execution_options(synchronize_session=False)
                )

            commit_and_rebind(db, tenant_id)

            if idx > 1 and attempts_trace:
                first_fail = attempts_trace[0]
                alert_service.emit_failover(
                    tenant_id=tenant_id,
                    route_name=resolved_group or requested_model,
                    failed_provider=str(first_fail["provider_name"]),
                    failed_model=str(first_fail["model_id"]),
                    http_status=int(first_fail["http_status"]),
                    error_msg=str(first_fail.get("error_message") or ""),
                    fallback_provider=cand.provider_name,
                    fallback_model=cand.model_id,
                    request_id=req_id,
                )

            return {
                "request_id": req_id,
                "provider_slug": cand.provider_slug,
                "model_id": cand.model_id,
                "resolved_group": resolved_group,
                "redaction_count": gw_req.redaction_count,
                "redaction_cache_hits": redaction_cache_hits,
                "redaction_cache_misses": redaction_cache_misses,
                "semantic_pii_used": use_semantic_pii,
                "redacted_messages": redacted_payload.get("messages", []),
                "redaction_matches": [
                    {
                        "rule_name": m.rule_name,
                        "category": m.category,
                        "placeholder": m.placeholder,
                        "original_preview": m.original_preview,
                        "layer": m.layer,
                    }
                    for m in redaction_matches
                ],
                "attempts": attempts_trace,
                "response": final_resp,
                "latency_ms": gw_req.latency_ms,
            }

        except UpstreamError as err:
            att_ms = int((time.perf_counter() - att_start) * 1000)
            last_error = err
            if err.status_code in (401, 402, 429, 500, 502, 503, 504):
                p_row = (
                    db.query(Provider)
                    .filter(
                        Provider.tenant_id == tenant_id,
                        Provider.id == cand.provider_id,
                    )
                    .first()
                )
                gateway_runtime_state.mark_cooldown(
                    str(cand.provider_id),
                    cand.model_id,
                    key_id=str(cand.key_id) if cand.key_id else None,
                    status_code=err.status_code,
                    sink_on_429=bool(p_row.sink_on_429) if p_row else False,
                )

            db.add(
                RequestAttempt(
                    tenant_id=tenant_id,
                    request_id=req_id,
                    attempt_index=idx,
                    provider_slug=cand.provider_slug,
                    provider_name=cand.provider_name,
                    model_id=cand.model_id,
                    status="failed",
                    http_status=err.status_code,
                    latency_ms=att_ms,
                    error_type=err.error_type,
                    error_message=err.message,
                )
            )
            commit_and_rebind(db, tenant_id)

            attempts_trace.append(
                {
                    "attempt_index": idx,
                    "provider_slug": cand.provider_slug,
                    "provider_name": cand.provider_name,
                    "model_id": cand.model_id,
                    "status": "failed",
                    "http_status": err.status_code,
                    "latency_ms": att_ms,
                    "error_message": err.message,
                }
            )
            if not err.retryable:
                break

    gw_req.status = "failed"
    gw_req.http_status = last_error.status_code if last_error else 502
    gw_req.error_message = (
        last_error.message if last_error else "All upstream candidates failed"
    )
    if isinstance(gw_req.turn_summary, dict):
        gw_req.turn_summary = {**gw_req.turn_summary, "finish_reason": "error"}
    gw_req.latency_ms = int((time.perf_counter() - started) * 1000)
    commit_and_rebind(db, tenant_id)
    alert_service.emit_all_failed(
        tenant_id=tenant_id,
        route_name=resolved_group or requested_model,
        http_status=gw_req.http_status,
        error_msg=gw_req.error_message or "All upstream candidates failed",
        attempts_count=len(attempts_trace),
        request_id=req_id,
    )
    raise GatewayHttpError(
        gw_req.http_status,
        gw_req.error_message or "All upstream candidates failed",
        last_error.error_type if last_error else "upstream_failed",
    )


async def prepare_stream_chat(
    db: Session,
    tenant_id: uuid.UUID,
    payload: dict[str, Any],
    api_key: ApiKey | None,
    session_id: str,
    agent_name: str = "",
    workspace_id: uuid.UUID | None = None,
    trace_id: str | None = None,
    span_id: str | None = None,
    parent_span_id: str | None = None,
    reply_id: str | None = None,
) -> tuple[dict[str, str], AsyncIterator[str]]:
    """StreamGate SSE chat with pre-first-token failover and progressive StreamUnredactor."""
    req_id = f"req_{uuid.uuid4().hex[:16]}"
    requested_model = str(payload.get("model", ""))
    started = time.perf_counter()
    eff_workspace_id = workspace_id or (api_key.workspace_id if api_key else None)

    scope = (
        f"t:{tenant_id}:key:{api_key.id if api_key else 'playground'}:sess:{session_id}"
    )
    masking_enabled, engine = build_redaction_engine(db, tenant_id)

    gw_req = GatewayRequest(
        id=req_id,
        tenant_id=tenant_id,
        workspace_id=eff_workspace_id,
        api_key_id=api_key.id if api_key else None,
        api_key_name=api_key.name if api_key else "playground",
        session_id=session_id or "default",
        agent_name=(agent_name or (api_key.name if api_key else "playground"))[:80],
        trace_id=trace_id,
        span_id=span_id,
        parent_span_id=parent_span_id,
        reply_id=reply_id,
        requested_model=requested_model,
        context_window=lookup_context_window(requested_model),
        stream=True,
        status="pending",
        http_status=200,
    )
    db.add(gw_req)
    commit_and_rebind(db, tenant_id)

    try:
        resolved_group, candidates, group_semantic_pii = resolve_candidates(
            db, tenant_id, requested_model, api_key
        )
    except GatewayHttpError as exc:
        exc.before_dispatch = True
        gw_req.status = "failed"
        gw_req.http_status = exc.status_code
        gw_req.error_message = exc.message
        gw_req.latency_ms = int((time.perf_counter() - started) * 1000)
        commit_and_rebind(db, tenant_id)
        raise

    gw_req.resolved_group = resolved_group
    commit_and_rebind(db, tenant_id)

    use_semantic_pii = group_semantic_pii or bool(
        api_key and api_key.semantic_pii_enabled
    )
    redacted_payload = payload
    if masking_enabled and engine is not None:
        try:
            res = await asyncio.to_thread(
                engine.redact_chat_payload, payload, scope, use_semantic_pii
            )
            redacted_payload = res.payload
            gw_req.redaction_count = res.count
            commit_and_rebind(db, tenant_id)
        except RedactionFailedError as exc:
            gw_req.status = "blocked"
            gw_req.http_status = 422
            gw_req.error_message = str(exc)
            gw_req.latency_ms = int((time.perf_counter() - started) * 1000)
            commit_and_rebind(db, tenant_id)
            raise GatewayHttpError(
                422,
                f"Privacy masking blocked request (fail-closed): {exc}",
                "redaction_error",
            ) from exc

    initial_breakdown = analyze_prompt_context(redacted_payload, requested_model)
    gw_req.prompt_breakdown = initial_breakdown
    gw_req.turn_summary = extract_turn_summary(redacted_payload)
    gw_req.context_window = int(
        initial_breakdown.get("window") or gw_req.context_window
    )
    commit_and_rebind(db, tenant_id)

    chosen_cand: RouteCandidate | None = None
    chosen_iter: AsyncIterator[dict[str, Any]] | None = None
    first_chunk: dict[str, Any] | None = None
    chosen_attempt_idx = 0
    chosen_att_start = time.perf_counter()
    last_error: UpstreamError | None = None
    first_fail_info: dict[str, Any] | None = None

    for idx, cand in enumerate(candidates, start=1):
        att_start = time.perf_counter()
        stream_iter = call_upstream_stream(cand, redacted_payload)
        try:
            first_chunk = await stream_iter.__anext__()
            chosen_cand = cand
            chosen_iter = stream_iter
            chosen_attempt_idx = idx
            chosen_att_start = att_start
            break
        except StopAsyncIteration:
            last_error = UpstreamError(
                502, "Upstream returned empty stream", "empty_stream", True
            )
        except UpstreamError as err:
            last_error = err
            if first_fail_info is None:
                first_fail_info = {
                    "provider_name": cand.provider_name,
                    "model_id": cand.model_id,
                    "http_status": err.status_code,
                    "error_message": err.message,
                }
            if err.status_code in (401, 402, 429, 500, 502, 503, 504):
                p_row = (
                    db.query(Provider)
                    .filter(
                        Provider.tenant_id == tenant_id,
                        Provider.id == cand.provider_id,
                    )
                    .first()
                )
                gateway_runtime_state.mark_cooldown(
                    str(cand.provider_id),
                    cand.model_id,
                    key_id=str(cand.key_id) if cand.key_id else None,
                    status_code=err.status_code,
                    sink_on_429=bool(p_row.sink_on_429) if p_row else False,
                )
            db.add(
                RequestAttempt(
                    tenant_id=tenant_id,
                    request_id=req_id,
                    attempt_index=idx,
                    provider_slug=cand.provider_slug,
                    provider_name=cand.provider_name,
                    model_id=cand.model_id,
                    status="failed",
                    http_status=err.status_code,
                    latency_ms=int((time.perf_counter() - att_start) * 1000),
                    error_type=err.error_type,
                    error_message=err.message,
                )
            )
            commit_and_rebind(db, tenant_id)
            if not err.retryable:
                break

    if chosen_cand is None or chosen_iter is None or first_chunk is None:
        gw_req.status = "failed"
        gw_req.http_status = last_error.status_code if last_error else 502
        gw_req.error_message = (
            last_error.message if last_error else "All upstream candidates failed"
        )
        if isinstance(gw_req.turn_summary, dict):
            gw_req.turn_summary = {**gw_req.turn_summary, "finish_reason": "error"}
        gw_req.latency_ms = int((time.perf_counter() - started) * 1000)
        commit_and_rebind(db, tenant_id)
        alert_service.emit_all_failed(
            tenant_id=tenant_id,
            route_name=resolved_group or requested_model,
            http_status=gw_req.http_status,
            error_msg=gw_req.error_message or "All upstream candidates failed",
            attempts_count=len(candidates),
            request_id=req_id,
        )
        raise GatewayHttpError(
            gw_req.http_status,
            gw_req.error_message or "All upstream candidates failed",
            last_error.error_type if last_error else "upstream_failed",
        )

    if chosen_cand.key_id is not None:
        db.execute(
            update(ProviderKey)
            .where(
                ProviderKey.tenant_id == tenant_id,
                ProviderKey.id == chosen_cand.key_id,
            )
            .values(request_count=ProviderKey.request_count + 1)
            .execution_options(synchronize_session=False)
        )
        commit_and_rebind(db, tenant_id)

    if chosen_attempt_idx > 1 and first_fail_info is not None:
        alert_service.emit_failover(
            tenant_id=tenant_id,
            route_name=resolved_group or requested_model,
            failed_provider=str(first_fail_info["provider_name"]),
            failed_model=str(first_fail_info["model_id"]),
            http_status=int(first_fail_info["http_status"]),
            error_msg=str(first_fail_info["error_message"]),
            fallback_provider=chosen_cand.provider_name,
            fallback_model=chosen_cand.model_id,
            request_id=req_id,
        )

    ttft_ms = int((time.perf_counter() - started) * 1000)
    headers = {
        "X-Gateway-Request-Id": req_id,
        "X-Gateway-Provider": chosen_cand.provider_slug,
        "X-Gateway-Model": chosen_cand.model_id,
        "X-Gateway-Redactions": str(gw_req.redaction_count),
    }

    api_key_id = api_key.id if api_key else None
    cand_ref = chosen_cand
    redacted_payload_ref = redacted_payload
    engine_bind = db.get_bind()

    async def sse_generator() -> AsyncIterator[str]:
        unredactor = (
            StreamUnredactor(engine, scope)
            if (masking_enabled and engine is not None)
            else None
        )
        prompt_t = 0
        comp_t = 0
        total_t = 0
        cache_read = 0
        cache_write = 0
        stream_err: str | None = None
        raw_content_parts: list[str] = []
        raw_content_len = 0
        raw_reasoning_parts: list[str] = []
        raw_reasoning_len = 0
        raw_tool_calls: dict[int, dict[str, Any]] = {}
        finish_reason: str | None = None

        def _process_chunk(chunk: dict[str, Any]) -> str | None:
            nonlocal prompt_t, comp_t, total_t, cache_read, cache_write
            nonlocal raw_content_len, raw_reasoning_len, finish_reason
            usage = chunk.get("usage")
            if isinstance(usage, dict):
                prompt_t = int(usage.get("prompt_tokens") or prompt_t)
                comp_t = int(usage.get("completion_tokens") or comp_t)
                total_t = int(usage.get("total_tokens") or (prompt_t + comp_t))
                cr, cw = extract_cache_tokens(usage)
                cache_read = max(cache_read, cr)
                cache_write = max(cache_write, cw)

            # CRITICAL: Accumulate content, reasoning, tool_calls, and finish_reason
            # from the REDACTED upstream chunk BEFORE unredactor.feed(...) mutates it.
            choices = chunk.get("choices")
            if isinstance(choices, list) and choices and isinstance(choices[0], dict):
                choice0 = choices[0]
                fr = choice0.get("finish_reason")
                if isinstance(fr, str) and fr:
                    finish_reason = fr
                delta = choice0.get("delta")
                if isinstance(delta, dict):
                    raw_c = delta.get("content")
                    if isinstance(raw_c, str) and raw_c and raw_content_len < 2100:
                        raw_content_parts.append(raw_c)
                        raw_content_len += len(raw_c)
                    raw_r = delta.get("reasoning_content")
                    if not isinstance(raw_r, str):
                        raw_r = delta.get("reasoning")
                    if isinstance(raw_r, str) and raw_r and raw_reasoning_len < 1100:
                        raw_reasoning_parts.append(raw_r)
                        raw_reasoning_len += len(raw_r)
                    raw_tcs = delta.get("tool_calls")
                    if isinstance(raw_tcs, list):
                        for tc in raw_tcs:
                            if not isinstance(tc, dict):
                                continue
                            tc_idx = tc.get("index")
                            if not isinstance(tc_idx, int):
                                tc_idx = len(raw_tool_calls)
                            entry = raw_tool_calls.setdefault(
                                tc_idx, {"id": "", "name": "", "arguments": ""}
                            )
                            if isinstance(tc.get("id"), str) and tc["id"]:
                                entry["id"] = tc["id"]
                            fn_obj = tc.get("function")
                            if isinstance(fn_obj, dict):
                                if isinstance(fn_obj.get("name"), str) and fn_obj["name"]:
                                    entry["name"] += fn_obj["name"]
                                if (
                                    isinstance(fn_obj.get("arguments"), str)
                                    and len(entry["arguments"]) < 600
                                ):
                                    entry["arguments"] += fn_obj["arguments"]
                            else:
                                if isinstance(tc.get("name"), str) and tc["name"]:
                                    entry["name"] += tc["name"]
                                if (
                                    isinstance(tc.get("arguments"), str)
                                    and len(entry["arguments"]) < 600
                                ):
                                    entry["arguments"] += tc["arguments"]
                    if unredactor is not None and isinstance(delta.get("content"), str):
                        emitted = unredactor.feed(delta["content"])
                        delta["content"] = emitted
            return f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n"

        try:
            out = _process_chunk(first_chunk)
            if out:
                yield out

            async for chunk in chosen_iter:
                out = _process_chunk(chunk)
                if out:
                    yield out

            if unredactor is not None:
                tail = unredactor.flush()
                if tail:
                    flush_chunk = {
                        "id": first_chunk.get("id", f"chatcmpl-{req_id}"),
                        "object": "chat.completion.chunk",
                        "created": int(time.time()),
                        "model": cand_ref.model_id,
                        "choices": [
                            {
                                "index": 0,
                                "delta": {"content": tail},
                                "finish_reason": None,
                            }
                        ],
                    }
                    yield f"data: {json.dumps(flush_chunk, ensure_ascii=False)}\n\n"

            yield "data: [DONE]\n\n"
        except Exception as exc:
            stream_err = str(exc)
            err_payload = {"error": {"message": stream_err, "type": "mid_stream_error"}}
            yield f"data: {json.dumps(err_payload, ensure_ascii=False)}\n\n"
            yield "data: [DONE]\n\n"
        finally:
            total_ms = int((time.perf_counter() - started) * 1000)
            att_ms = int((time.perf_counter() - chosen_att_start) * 1000)
            gen_ms = max(1, total_ms - ttft_ms)
            tps = round(comp_t / (gen_ms / 1000.0), 1) if comp_t > 0 else None
            final_breakdown = analyze_prompt_context(
                redacted_payload_ref,
                cand_ref.model_id,
                actual_prompt_tokens=prompt_t if prompt_t > 0 else None,
            )
            eff_prompt = prompt_t or int(final_breakdown.get("tokens") or 0)
            eff_total = total_t or (eff_prompt + comp_t)
            merged_tool_calls = [
                raw_tool_calls[i] for i in sorted(raw_tool_calls.keys())
            ] or None
            turn_summary = extract_turn_summary(
                redacted_payload_ref,
                output_text="".join(raw_content_parts),
                reasoning_text="".join(raw_reasoning_parts) or None,
                tool_calls=merged_tool_calls,
                finish_reason="error" if stream_err else finish_reason,
            )

            def _finalize() -> None:
                with gateway_tenant_session(
                    tenant_id, engine_override=engine_bind.engine
                ) as sdb:
                    req_row = (
                        sdb.query(GatewayRequest)
                        .filter(
                            GatewayRequest.tenant_id == tenant_id,
                            GatewayRequest.id == req_id,
                        )
                        .first()
                    )
                    if req_row:
                        req_row.final_provider_slug = cand_ref.provider_slug
                        req_row.final_model = cand_ref.model_id
                        req_row.prompt_tokens = eff_prompt
                        req_row.completion_tokens = comp_t
                        req_row.total_tokens = eff_total
                        req_row.cache_read_tokens = cache_read
                        req_row.cache_write_tokens = cache_write
                        req_row.context_window = int(
                            final_breakdown.get("window")
                            or lookup_context_window(cand_ref.model_id)
                        )
                        req_row.prompt_breakdown = final_breakdown
                        req_row.turn_summary = turn_summary
                        req_row.latency_ms = total_ms
                        req_row.ttft_ms = ttft_ms
                        req_row.tps = tps
                        if stream_err:
                            req_row.status = "failed"
                            req_row.http_status = 502
                            req_row.error_message = stream_err
                        else:
                            req_row.status = "succeeded"
                            req_row.http_status = 200

                    sdb.add(
                        RequestAttempt(
                            tenant_id=tenant_id,
                            request_id=req_id,
                            attempt_index=chosen_attempt_idx,
                            provider_slug=cand_ref.provider_slug,
                            provider_name=cand_ref.provider_name,
                            model_id=cand_ref.model_id,
                            status="failed" if stream_err else "succeeded",
                            http_status=502 if stream_err else 200,
                            latency_ms=att_ms,
                            error_type="mid_stream_error" if stream_err else None,
                            error_message=stream_err,
                        )
                    )
                    if api_key_id and not stream_err:
                        sdb.execute(
                            update(ApiKey)
                            .where(
                                ApiKey.tenant_id == tenant_id,
                                ApiKey.id == api_key_id,
                            )
                            .values(
                                total_requests=ApiKey.total_requests + 1,
                                total_tokens=ApiKey.total_tokens + eff_total,
                                last_used_at=datetime.now(UTC),
                            )
                            .execution_options(synchronize_session=False)
                        )
                    sdb.commit()

            await asyncio.to_thread(_finalize)

    return headers, sse_generator()
