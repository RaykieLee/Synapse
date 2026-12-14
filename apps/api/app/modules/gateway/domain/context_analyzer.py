from __future__ import annotations

import json
import math
import re
from typing import Any

# Ordered 7-part prompt anatomy matching Magpie's context.js PARTS
PART_KINDS = ("system", "tools", "skills", "memory", "files", "results", "chat")

_MODEL_WINDOWS: list[tuple[str, int]] = [
    ("mock-", 32_768),
    ("gemini-4", 1_048_576),
    ("gemini-3", 1_048_576),
    ("gemini-2.5", 1_048_576),
    ("gemini-2.0", 1_048_576),
    ("gemini-1.5-pro", 2_097_152),
    ("gemini-1.5", 1_048_576),
    ("gpt-6", 922_000),
    ("gpt-5", 400_000),
    ("gpt-4.1", 1_047_576),
    ("o3", 200_000),
    ("o4-mini", 200_000),
    ("o1", 200_000),
    ("gpt-4o", 128_000),
    ("gpt-4-turbo", 128_000),
    ("gpt-4", 8_192),
    ("gpt-3.5", 16_385),
    ("claude-opus-5", 1_000_000),
    ("claude-sonnet-5", 1_000_000),
    ("claude-opus-4", 200_000),
    ("claude-sonnet-4", 200_000),
    ("claude-haiku-4", 200_000),
    ("claude-3-7", 200_000),
    ("claude-3-5", 200_000),
    ("claude-3", 200_000),
    ("deepseek-v4", 1_000_000),
    ("deepseek-reasoner", 128_000),
    ("deepseek-chat", 128_000),
    ("deepseek-r1", 128_000),
    ("deepseek-v3", 128_000),
    ("deepseek", 64_000),
    ("qwen4", 1_000_000),
    ("qwen3", 131_072),
    ("qwen-max", 131_072),
    ("qwen-plus", 131_072),
    ("qwen-turbo", 1_000_000),
    ("qwen2.5", 131_072),
    ("qwen", 131_072),
    ("kimi-k3", 1_048_576),
    ("kimi-k2", 256_000),
    ("moonshot-v1-128k", 128_000),
    ("moonshot-v1-32k", 32_768),
    ("moonshot-v1-8k", 8_192),
    ("glm-5", 1_000_000),
    ("glm-4.5", 128_000),
    ("glm-4", 128_000),
    ("doubao-seed-2", 1_024_000),
    ("doubao", 128_000),
    ("minimax-m3", 1_000_000),
    ("minimax", 200_000),
    ("longcat", 1_048_576),
    ("mimo", 131_072),
    ("step-", 131_072),
    ("grok-4", 256_000),
    ("grok-3", 131_072),
    ("grok-2", 131_072),
    ("llama-3.3", 131_072),
    ("llama-3.1", 131_072),
    ("mistral-large", 128_000),
    ("codestral", 256_000),
]

_CJK_RE = re.compile(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]")
_SKILL_RE = re.compile(
    r"(<skills?\b|SKILL\.md|Available skills?:|<preactivated_skills)", re.IGNORECASE
)
_MEMORY_RE = re.compile(
    r"(CLAUDE\.md|AGENTS\.md|GEMINI\.md|CURSOR\.md|<memory\b|<user_rules\b|<system-reminder|MEMORY\.md)",
    re.IGNORECASE,
)
_FILE_BLOCK_RE = re.compile(
    r"(?:File Path:\s*`?([^\n`]+)`?|<file\s+path=[\"']([^\"']+)[\"']|```[\w.-]*\s+([\w./-]+\.[\w]+))",
    re.IGNORECASE,
)


def lookup_context_window(model_id: str | None) -> int:
    """Return context window size in tokens for a given model ID."""
    if not model_id:
        return 128_000
    low = model_id.lower()
    if low.startswith("mock-"):
        return 32_768
    from app.modules.gateway.domain.model_catalog import lookup_litellm_model_limits

    ll_ctx, _ = lookup_litellm_model_limits(model_id)
    if ll_ctx is not None and ll_ctx > 0:
        return ll_ctx
    if "/" in low:
        low = low.split("/", 1)[1]
    for prefix, win in _MODEL_WINDOWS:
        if prefix in low:
            return win
    return 128_000


def estimate_tokens(text: str) -> int:
    """Fast CJK-aware token estimator without requiring external downloads."""
    if not text:
        return 0
    cjk_count = len(_CJK_RE.findall(text))
    other_count = max(0, len(text) - cjk_count)
    est = math.ceil(cjk_count / 1.5 + other_count / 4.0)
    return max(1, est)


def _stringify_content(content: Any) -> tuple[str, int, list[dict[str, Any]]]:
    if isinstance(content, str):
        return content, 0, []
    if isinstance(content, list):
        texts: list[str] = []
        img_tokens = 0
        img_items: list[dict[str, Any]] = []
        for idx, part in enumerate(content, start=1):
            if not isinstance(part, dict):
                texts.append(str(part))
                continue
            ptype = part.get("type")
            if ptype == "text" and isinstance(part.get("text"), str):
                texts.append(part["text"])
            elif ptype in ("image_url", "image"):
                img_tokens += 765
                img_items.append(
                    {
                        "name": f"Image #{idx}",
                        "tokens": 765,
                        "n": 1,
                        "preview": "[image attachment]",
                    }
                )
            else:
                texts.append(json.dumps(part, ensure_ascii=False))
        return "\n".join(texts), img_tokens, img_items
    if content is None:
        return "", 0, []
    return json.dumps(content, ensure_ascii=False), 0, []


def _snippet(text: str, limit: int = 240) -> str:
    clean = " ".join(text.strip().split())
    if len(clean) <= limit:
        return clean
    return clean[: limit - 1] + "…"


def extract_cache_tokens(usage: dict[str, Any] | None) -> tuple[int, int]:
    """Extract (cache_read_tokens, cache_write_tokens) from vendor usage payloads."""
    if not isinstance(usage, dict):
        return 0, 0
    cache_read = 0
    cache_write = 0

    details = usage.get("prompt_tokens_details")
    if isinstance(details, dict):
        cache_read = max(cache_read, int(details.get("cached_tokens") or 0))
        cache_write = max(cache_write, int(details.get("cache_creation_tokens") or 0))

    cache_read = max(
        cache_read,
        int(usage.get("cache_read_input_tokens") or 0),
        int(usage.get("prompt_cache_hit_tokens") or 0),
        int(usage.get("cached_content_token_count") or 0),
    )
    cache_write = max(
        cache_write,
        int(usage.get("cache_creation_input_tokens") or 0),
    )
    return cache_read, cache_write


def analyze_prompt_context(
    payload: dict[str, Any],
    model_id: str | None = None,
    actual_prompt_tokens: int | None = None,
) -> dict[str, Any]:
    """Break down a redacted OpenAI chat payload into 7-part prompt anatomy."""
    buckets: dict[str, list[dict[str, Any]]] = {k: [] for k in PART_KINDS}

    raw_tools = payload.get("tools") or payload.get("functions") or []
    if isinstance(raw_tools, list):
        for idx, tool in enumerate(raw_tools, start=1):
            if not isinstance(tool, dict):
                continue
            fn_raw = tool.get("function")
            fn: dict[str, Any] = fn_raw if isinstance(fn_raw, dict) else tool
            tname = str(fn.get("name") or f"tool_{idx}")
            serialized = json.dumps(tool, ensure_ascii=False)
            toks = estimate_tokens(serialized)
            desc = str(fn.get("description") or "")
            buckets["tools"].append(
                {
                    "name": tname,
                    "tokens": toks,
                    "n": 1,
                    "preview": _snippet(desc or serialized, 200),
                }
            )

    messages = payload.get("messages") or []
    turns = 0
    tool_result_agg: dict[str, dict[str, Any]] = {}
    msg_index = 0

    if isinstance(messages, list):
        for msg in messages:
            if not isinstance(msg, dict):
                continue
            msg_index += 1
            role = str(msg.get("role") or "user").lower()
            text, img_tokens, img_items = _stringify_content(msg.get("content"))

            if img_items:
                buckets["files"].extend(img_items)

            tool_calls = msg.get("tool_calls")
            tool_calls_text = ""
            if isinstance(tool_calls, list) and tool_calls:
                tool_calls_text = json.dumps(tool_calls, ensure_ascii=False)

            toks = estimate_tokens(text) + (
                estimate_tokens(tool_calls_text) if tool_calls_text else 0
            )
            if toks <= 0 and not img_tokens:
                continue

            if role in ("system", "developer"):
                if _SKILL_RE.search(text):
                    buckets["skills"].append(
                        {
                            "name": "Loaded skills",
                            "tokens": toks,
                            "n": 1,
                            "preview": _snippet(text),
                        }
                    )
                elif _MEMORY_RE.search(text):
                    buckets["memory"].append(
                        {
                            "name": "Memory & rules",
                            "tokens": toks,
                            "n": 1,
                            "preview": _snippet(text),
                        }
                    )
                else:
                    buckets["system"].append(
                        {
                            "name": (
                                f"System prompt #{len(buckets['system']) + 1}"
                                if buckets["system"]
                                else "System prompt"
                            ),
                            "tokens": toks,
                            "n": 1,
                            "preview": _snippet(text),
                        }
                    )
            elif role in ("tool", "function"):
                tname = str(msg.get("name") or msg.get("tool_call_id") or "tool_result")
                if tname in tool_result_agg:
                    tool_result_agg[tname]["tokens"] += toks
                    tool_result_agg[tname]["n"] += 1
                else:
                    tool_result_agg[tname] = {
                        "name": tname,
                        "tokens": toks,
                        "n": 1,
                        "preview": _snippet(text),
                    }
            else:
                if role == "user":
                    turns += 1

                file_match = _FILE_BLOCK_RE.search(text) if role == "user" else None
                if role == "user" and _SKILL_RE.search(text) and len(text) > 300:
                    buckets["skills"].append(
                        {
                            "name": f"Skill context #{msg_index}",
                            "tokens": toks,
                            "n": 1,
                            "preview": _snippet(text),
                        }
                    )
                elif role == "user" and _MEMORY_RE.search(text) and len(text) > 200:
                    buckets["memory"].append(
                        {
                            "name": f"Memory block #{msg_index}",
                            "tokens": toks,
                            "n": 1,
                            "preview": _snippet(text),
                        }
                    )
                elif file_match and len(text) > 240:
                    fname = next(
                        (g for g in file_match.groups() if g), f"file_{msg_index}"
                    )
                    buckets["files"].append(
                        {
                            "name": fname.strip(),
                            "tokens": toks,
                            "n": 1,
                            "preview": _snippet(text),
                        }
                    )
                else:
                    label = f"{'User' if role == 'user' else 'Assistant'} #{msg_index}"
                    if tool_calls_text and not text.strip():
                        label = f"Assistant tool calls #{msg_index}"
                    buckets["chat"].append(
                        {
                            "name": label,
                            "role": role,
                            "tokens": toks,
                            "n": 1,
                            "preview": _snippet(text or tool_calls_text),
                        }
                    )

    if tool_result_agg:
        buckets["results"].extend(tool_result_agg.values())

    est_total = sum(item["tokens"] for items in buckets.values() for item in items)
    target_total = (
        actual_prompt_tokens
        if (actual_prompt_tokens and actual_prompt_tokens > 0)
        else est_total
    )
    if est_total > 0 and target_total != est_total:
        scale = target_total / est_total
        for items in buckets.values():
            for it in items:
                it["tokens"] = max(1, int(round(it["tokens"] * scale)))
        target_total = sum(
            item["tokens"] for items in buckets.values() for item in items
        )

    parts_out: list[dict[str, Any]] = []
    for kind in PART_KINDS:
        items = sorted(buckets[kind], key=lambda x: x["tokens"], reverse=True)
        part_tokens = sum(it["tokens"] for it in items)
        if part_tokens > 0:
            parts_out.append(
                {
                    "kind": kind,
                    "tokens": part_tokens,
                    "items": items[:30],
                }
            )

    window = lookup_context_window(model_id or str(payload.get("model") or ""))
    return {
        "tokens": target_total,
        "window": window,
        "turns": max(turns, 1 if messages else 0),
        "parts": parts_out,
    }


def compute_health(fill_ratio: float) -> str:
    """Match Magpie health thresholds: <75% healthy, 75-90% filling, >=90% near_full."""
    if fill_ratio >= 0.90:
        return "near_full"
    if fill_ratio >= 0.75:
        return "filling"
    return "healthy"


def estimate_headroom_turns(series_tokens: list[int], free_tokens: int) -> int | None:
    if free_tokens <= 0:
        return 0
    if len(series_tokens) < 2:
        return None
    steps = [
        series_tokens[i] - series_tokens[i - 1]
        for i in range(1, len(series_tokens))
        if series_tokens[i] > series_tokens[i - 1]
    ]
    if not steps:
        return 999
    steps.sort()
    median_step = steps[len(steps) // 2]
    if median_step <= 0:
        return 999
    return min(999, max(0, int(free_tokens // median_step)))
