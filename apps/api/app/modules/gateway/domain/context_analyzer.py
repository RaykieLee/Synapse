from __future__ import annotations

import json
import math
import re
from typing import Any

# Ordered 8-part prompt anatomy
PART_KINDS = (
    "system",
    "tools",
    "skills",
    "memory",
    "files",
    "results",
    "chat",
    "upstream",
)

UPSTREAM_RATIO = 2.0
UPSTREAM_MIN = 1024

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
    r"(<skills?\b|<available_skills\b|<skills_instructions\b|SKILL\.md|Available skills?:|<preactivated_skills|The following skills are available for use with the Skill tool:)",
    re.IGNORECASE,
)
_MEMORY_RE = re.compile(
    r"(CLAUDE\.md|AGENTS\.md|GEMINI\.md|CURSOR\.md|<memory\b|<user_rules\b|<system-reminder|MEMORY\.md|Instructions from:|Contents of \S+ \()",
    re.IGNORECASE,
)
_FILE_BLOCK_RE = re.compile(
    r"(?:File Path:\s*`?([^\n`]+)`?|<file\s+path=[\"']([^\"']+)[\"']|```[\w.-]*\s+([\w./-]+\.[\w]+))",
    re.IGNORECASE,
)

_READ_TOOLS = frozenset(
    {
        "Read",
        "read",
        "read_file",
        "ReadFile",
        "view",
        "View",
        "NotebookRead",
        "readFile",
        "open_file",
        "cat",
    }
)
_PATH_KEYS = (
    "file_path",
    "path",
    "filePath",
    "target_file",
    "notebook_path",
    "file",
    "filename",
    "uri",
)
_READ_CMDS = frozenset({"cat", "head", "tail", "nl", "bat", "less", "more"})
_SHELL_META_CHARS = set("|;&><`$")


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


def effective_prompt_tokens(
    prompt_tokens: int, cache_read: int = 0, cache_write: int = 0
) -> int:
    """Normalize total prompt tokens across OpenAI/DeepSeek (inclusive) and Anthropic (additive) shapes."""
    p = max(0, int(prompt_tokens or 0))
    cr = max(0, int(cache_read or 0))
    cw = max(0, int(cache_write or 0))
    if p >= cr + cw:
        return p
    return max(p, cr + cw)


def is_compacted(prev_tokens: int, next_tokens: int) -> bool:
    """Detect context compaction: drop to <60% from at least 20K tokens."""
    return prev_tokens >= 20_000 and next_tokens < (prev_tokens * 6 // 10)


def _files_of_command(cmd: str) -> list[str]:
    """Extract file paths from a simple read-only shell command (cat/head/tail/nl/bat/sed -n)."""
    s = cmd.strip()
    for pre in ("bash -lc ", "bash -c ", "sh -c ", "zsh -lc "):
        if s.startswith(pre):
            s = s[len(pre) :].strip().strip("\"'")
            break
    if any(ch in _SHELL_META_CHARS for ch in s):
        if "&&" in s and s.startswith("cd "):
            after = s.split("&&", 1)[1]
            if not any(ch in _SHELL_META_CHARS for ch in after):
                s = after.strip()
            else:
                return []
        else:
            return []
    fields = s.split()
    if len(fields) < 2:
        return []
    is_sed = fields[0] == "sed" and "-n" in fields
    if fields[0] not in _READ_CMDS and not is_sed:
        return []
    files: list[str] = []
    i = 1
    while i < len(fields):
        arg = fields[i].strip("\"'")
        if arg.startswith("-"):
            if arg in ("-n", "-c") and not is_sed and i + 1 < len(fields):
                i += 2
                continue
            i += 1
            continue
        if (
            is_sed
            and arg.endswith("p")
            and any(ch in "0123456789," for ch in arg)
            and "/" not in arg
            and "." not in arg
        ):
            i += 1
            continue
        if arg.isdigit():
            i += 1
            continue
        files.append(arg)
        i += 1
    return files


def _call_of(name: str, raw_args: Any) -> tuple[str, list[str]]:
    """Inspect a tool call's name and arguments to determine if it reads files."""
    args: dict[str, Any] | None = None
    if isinstance(raw_args, dict):
        args = raw_args
    elif isinstance(raw_args, str):
        trimmed = raw_args.strip()
        if trimmed.startswith("{"):
            try:
                parsed = json.loads(trimmed)
                if isinstance(parsed, dict):
                    args = parsed
            except (ValueError, TypeError):
                args = None
    if not args:
        return name, []

    if name in _READ_TOOLS:
        for pk in _PATH_KEYS:
            val = args.get(pk)
            if isinstance(val, str) and val.strip():
                return name, [val.strip()]

    cmd = ""
    cmd_val = args.get("command") or args.get("cmd")
    if isinstance(cmd_val, str):
        cmd = cmd_val
    elif isinstance(cmd_val, list) and all(isinstance(x, str) for x in cmd_val):
        cmd = " ".join(cmd_val)
    if cmd:
        return name, _files_of_command(cmd)
    return name, []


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
                        "tag": "image",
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
    """Break down a redacted OpenAI chat payload into 8-part prompt anatomy."""
    buckets: dict[str, list[dict[str, Any]]] = {k: [] for k in PART_KINDS}

    raw_tools = payload.get("tools") or payload.get("functions") or []
    mcp_agg: dict[str, dict[str, Any]] = {}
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
            if tname.startswith("mcp__"):
                rest = tname[5:]
                server = rest.split("__", 1)[0] if "__" in rest else rest
                if server in mcp_agg:
                    mcp_agg[server]["tokens"] += toks
                    mcp_agg[server]["n"] += 1
                else:
                    mcp_agg[server] = {
                        "name": server,
                        "tag": "mcp",
                        "tokens": toks,
                        "n": 1,
                        "preview": _snippet(desc or serialized, 200),
                    }
            else:
                buckets["tools"].append(
                    {
                        "name": tname,
                        "tag": "",
                        "tokens": toks,
                        "n": 1,
                        "preview": _snippet(desc or serialized, 200),
                    }
                )
    if mcp_agg:
        buckets["tools"].extend(mcp_agg.values())

    messages = payload.get("messages") or []
    turns = 0
    tool_result_agg: dict[str, dict[str, Any]] = {}
    file_read_agg: dict[tuple[str, str], dict[str, Any]] = {}
    call_map: dict[str, tuple[str, list[str]]] = {}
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
                for tc in tool_calls:
                    if not isinstance(tc, dict):
                        continue
                    tc_id = str(tc.get("id") or "")
                    fn_obj = tc.get("function")
                    if isinstance(fn_obj, dict):
                        tc_name = str(fn_obj.get("name") or "tool")
                        tc_args = fn_obj.get("arguments")
                    else:
                        tc_name = str(tc.get("name") or "tool")
                        tc_args = tc.get("arguments") or tc.get("input")
                    if tc_id:
                        call_map[tc_id] = _call_of(tc_name, tc_args)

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
                            "tag": "skills",
                            "tokens": toks,
                            "n": 1,
                            "preview": _snippet(text),
                        }
                    )
                elif _MEMORY_RE.search(text):
                    buckets["memory"].append(
                        {
                            "name": "Memory & rules",
                            "tag": "memory",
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
                            "tag": "",
                            "tokens": toks,
                            "n": 1,
                            "preview": _snippet(text),
                        }
                    )
            elif role in ("tool", "function"):
                tc_id = str(msg.get("tool_call_id") or "")
                mapped = call_map.get(tc_id)
                if mapped and mapped[1]:
                    tc_name, files = mapped
                    tag = "read" if tc_name in _READ_TOOLS else "shell"
                    each = toks // len(files)
                    for fi, fname in enumerate(files):
                        share = each + (toks - each * len(files) if fi == 0 else 0)
                        if share <= 0:
                            continue
                        fkey = (fname, tag)
                        if fkey in file_read_agg:
                            file_read_agg[fkey]["tokens"] += share
                            file_read_agg[fkey]["n"] += 1
                        else:
                            file_read_agg[fkey] = {
                                "name": fname,
                                "tag": tag,
                                "tokens": share,
                                "n": 1,
                                "preview": _snippet(text),
                            }
                else:
                    tname = (
                        mapped[0]
                        if mapped
                        else str(
                            msg.get("name") or msg.get("tool_call_id") or "tool_result"
                        )
                    )
                    if tname in tool_result_agg:
                        tool_result_agg[tname]["tokens"] += toks
                        tool_result_agg[tname]["n"] += 1
                    else:
                        tool_result_agg[tname] = {
                            "name": tname,
                            "tag": "result",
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
                            "tag": "skills",
                            "tokens": toks,
                            "n": 1,
                            "preview": _snippet(text),
                        }
                    )
                elif role == "user" and _MEMORY_RE.search(text) and len(text) > 200:
                    buckets["memory"].append(
                        {
                            "name": f"Memory block #{msg_index}",
                            "tag": "memory",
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
                            "tag": "read",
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
                            "tag": "turn",
                            "tokens": toks,
                            "n": 1,
                            "preview": _snippet(text or tool_calls_text),
                        }
                    )

    if file_read_agg:
        buckets["files"].extend(file_read_agg.values())
    if tool_result_agg:
        buckets["results"].extend(tool_result_agg.values())

    est_total = sum(item["tokens"] for items in buckets.values() for item in items)
    counted = bool(actual_prompt_tokens and actual_prompt_tokens > 0)
    target_total = actual_prompt_tokens if counted else est_total

    if (
        counted
        and est_total > 0
        and target_total >= UPSTREAM_RATIO * est_total
        and (target_total - est_total) >= UPSTREAM_MIN
    ):
        buckets["upstream"].append(
            {
                "name": "Added upstream",
                "tag": "upstream",
                "tokens": target_total - est_total,
                "n": 1,
                "preview": "",
            }
        )
    elif est_total > 0 and target_total != est_total:
        scale = target_total / est_total
        for items in buckets.values():
            for it in items:
                it["tokens"] = max(1, int(round(it["tokens"] * scale)))
        scaled_sum = sum(
            item["tokens"] for items in buckets.values() for item in items
        )
        diff = target_total - scaled_sum
        if diff != 0:
            largest_item = max(
                (it for items in buckets.values() for it in items),
                key=lambda x: x["tokens"],
                default=None,
            )
            if largest_item is not None and largest_item["tokens"] + diff > 0:
                largest_item["tokens"] += diff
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
                    "items": [] if kind == "upstream" else items[:30],
                }
            )

    window = lookup_context_window(model_id or str(payload.get("model") or ""))
    return {
        "tokens": target_total,
        "window": window,
        "counted": counted,
        "turns": max(turns, 1 if messages else 0),
        "parts": parts_out,
    }


def compute_health(fill_ratio: float) -> str:
    """Classify context window health: <75% healthy, 75-90% filling, >=90% near_full."""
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


def _truncate_text(text: str | None, limit: int) -> str:
    if not text:
        return ""
    cleaned = text.strip()
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[: limit - 1] + "…"


def _normalize_tool_call_summary(tc: dict[str, Any]) -> dict[str, Any]:
    tc_id = str(tc.get("id") or "")
    fn_obj = tc.get("function")
    if isinstance(fn_obj, dict):
        tc_name = str(fn_obj.get("name") or "tool")
        raw_args = fn_obj.get("arguments")
    else:
        tc_name = str(tc.get("name") or "tool")
        raw_args = (
            tc.get("arguments_preview")
            if tc.get("arguments_preview") is not None
            else (
                tc.get("arguments")
                if tc.get("arguments") is not None
                else tc.get("input")
            )
        )
    if isinstance(raw_args, str):
        args_text = raw_args
    elif raw_args is None:
        args_text = ""
    else:
        args_text = json.dumps(raw_args, ensure_ascii=False)
    return {
        "id": tc_id,
        "name": tc_name,
        "arguments_preview": _truncate_text(args_text, 500),
    }


def extract_turn_summary(
    redacted_payload: dict[str, Any],
    *,
    output_text: str = "",
    reasoning_text: str | None = None,
    tool_calls: list[dict[str, Any]] | None = None,
    finish_reason: str | None = None,
) -> dict[str, Any]:
    """Extract a redacted turn summary from a redacted chat request and redacted response fields."""
    payload = redacted_payload if isinstance(redacted_payload, dict) else {}
    raw_messages = payload.get("messages")
    valid_messages = (
        [m for m in raw_messages if isinstance(m, dict)]
        if isinstance(raw_messages, list)
        else []
    )
    raw_tools = payload.get("tools") or payload.get("functions")
    tool_definition_count = len(raw_tools) if isinstance(raw_tools, list) else 0

    last_asst_idx: int | None = None
    for idx, msg in enumerate(valid_messages):
        if str(msg.get("role") or "").lower() == "assistant":
            last_asst_idx = idx

    if last_asst_idx is not None:
        delta_msgs = valid_messages[last_asst_idx + 1 :]
    else:
        non_sys = [
            m
            for m in valid_messages
            if str(m.get("role") or "").lower() not in ("system", "developer")
        ]
        delta_msgs = non_sys[-1:] if non_sys else []

    input_delta: list[dict[str, Any]] = []
    for msg in delta_msgs[-8:]:
        raw_role = str(msg.get("role") or "user").lower()
        if raw_role in ("system", "developer"):
            continue
        role = "tool" if raw_role == "function" else raw_role
        text, img_tokens, img_items = _stringify_content(msg.get("content"))
        if not text and msg.get("tool_calls"):
            text = json.dumps(msg.get("tool_calls"), ensure_ascii=False)
        elif not text and img_items:
            text = "[image attachment]"
        raw_name = msg.get("name")
        raw_tc_id = msg.get("tool_call_id")
        input_delta.append(
            {
                "role": role,
                "name": str(raw_name).strip() if raw_name else None,
                "tool_call_id": str(raw_tc_id).strip() if raw_tc_id else None,
                "preview": _truncate_text(text, 1000),
                "tokens": estimate_tokens(text) + img_tokens,
            }
        )

    normalized_tool_calls = [
        _normalize_tool_call_summary(tc)
        for tc in (tool_calls or [])
        if isinstance(tc, dict)
    ]
    reasoning_clean = _truncate_text(reasoning_text, 1000)

    return {
        "input_delta": input_delta,
        "output_preview": _truncate_text(output_text, 2000),
        "reasoning_preview": reasoning_clean or None,
        "tool_calls": normalized_tool_calls,
        "finish_reason": str(finish_reason).strip() if finish_reason else None,
        "message_count": len(valid_messages),
        "tool_definition_count": tool_definition_count,
    }
