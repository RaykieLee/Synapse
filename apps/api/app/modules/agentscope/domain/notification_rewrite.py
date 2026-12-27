"""通用通知查询、提示词、文案校验与卡片输出原语。"""

from __future__ import annotations

import copy
import re
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

_BLOCKED_KEY_PARTS = (
    "api_key",
    "apikey",
    "authorization",
    "bucket",
    "channel_bot",
    "db_id",
    "idempotency",
    "internal_",
    "message_id",
    "object_key",
    "password",
    "raw_",
    "recipient_ids",
    "record_id",
    "secret",
    "tenant_id",
    "token",
    "user_id",
)
_PLACEHOLDER = re.compile(r"^\{\s*(facts|latest)\.([A-Za-z0-9_]+)\s*\}$")
_PUNCTUATION = re.compile(
    r"[\s,.;:!?，。；：、！？（）()【】\[\]<>《》「」“”\"'—\-_/\\]+"
)
_DATE_TIME = re.compile(
    r"\d{4}[-/年]\d{1,2}[-/月]\d{1,2}(?:日)?"
    r"(?:[ T]\d{1,2}[:：]\d{2})?"
)
_TIME = re.compile(r"(?<!\d)\d{1,2}[:：]\d{2}(?!\d)")
_NUMBER = re.compile(r"\d+(?:\.\d+)?")
_CODE = re.compile(
    r"(?<![A-Za-z0-9])"
    r"(?:[A-Za-z]+[-_/]?\d+[A-Za-z0-9-]*|\d+[A-Za-z]+[A-Za-z0-9-]*)"
    r"(?![A-Za-z0-9])"
)


class NotificationRewriteError(RuntimeError):
    """改写链路的可预期失败，调用方据此回退原模板。"""


@dataclass(frozen=True)
class ValidationResult:
    """改写文案的确定性校验结果。"""

    ok: bool
    text: str
    problems: tuple[str, ...] = ()
    required_total: int = 0
    required_covered: int = 0
    unsupported_tokens: tuple[str, ...] = ()
    leaks: tuple[str, ...] = ()


@dataclass(frozen=True)
class ModelResult:
    """一次文案模型调用的聚合输出。"""

    text: str
    input_tokens: int = 0
    output_tokens: int = 0
    model_name: str = ""


def _is_blocked_key(key: str) -> bool:
    clean = str(key or "").strip().lower()
    return clean.startswith("_") or any(part in clean for part in _BLOCKED_KEY_PARTS)


def _present(value: Any) -> bool:
    return value not in (None, "", [], {})


def _display_value(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (list, tuple)):
        return "、".join(
            part for part in (_display_value(item) for item in value) if part
        )
    if isinstance(value, Mapping):
        for key in (
            "title",
            "name",
            "display_name",
            "displayName",
            "full_name",
            "fullName",
            "label",
        ):
            text = str(value.get(key) or "").strip()
            if text:
                return text
        # 未声明的对象不能把内部账号、记录编号等直接展开给用户。
        return ""
    return str(value).strip()


def _safe_event_for_model(event: Mapping[str, Any]) -> dict[str, Any]:
    return {
        key: copy.deepcopy(value)
        for key, value in event.items()
        if key
        in {
            "schema_version",
            "event_type",
            "occurred_at",
            "source",
            "severity",
            "entities",
            "change",
            "facts",
            "missing_facts",
        }
        and not _is_blocked_key(str(key))
    }


def _safe_latest_for_model(
    latest: Mapping[str, Any] | None,
) -> dict[str, Any] | None:
    if not isinstance(latest, Mapping):
        return None
    return {
        key: copy.deepcopy(value)
        for key, value in latest.items()
        if key in {"observed_at", "data_version", "facts", "source_tools"}
    }


def replace_real_name_salutation(
    text: str,
    real_name: str,
    preferred_address: str,
) -> str:
    """把文案中直接称呼的真实姓名替换为专属称呼。"""
    clean = str(text or "")
    real = str(real_name or "").strip()
    preferred = str(preferred_address or "").strip()
    if not clean or not real or not preferred or real == preferred:
        return clean
    escaped = re.escape(real)
    direct = re.compile(
        rf"(^|[，,。；;！？!?:\s]){escaped}"
        r"(?=[，,：:。；;！？!?]|您好|你好|请|麻烦|帮)"
    )
    clean = direct.sub(
        lambda match: f"{match.group(1)}{preferred}",
        clean,
    )
    clean = re.sub(
        rf"(请|麻烦|帮){escaped}",
        lambda match: f"{match.group(1)}{preferred}",
        clean,
    )
    return clean.replace(
        f"尊敬的{real}",
        f"尊敬的{preferred}",
    )


def ensure_recipient_salutation(
    text: str,
    salutation: str,
) -> str:
    """确保文案开头带有收件人称呼。"""
    clean = str(text or "").strip()
    clean_salutation = str(salutation or "").strip()
    if not clean or not clean_salutation:
        return clean
    if clean.startswith((clean_salutation, f"尊敬的{clean_salutation}")):
        return clean
    return f"{clean_salutation}，{clean}"


def resolve_fields(
    event: Mapping[str, Any],
    latest: Mapping[str, Any] | None,
    rule: Mapping[str, Any],
) -> list[dict[str, Any]]:
    """按规则声明与事实权威解析展示字段。"""
    event_facts = event.get("facts")
    event_facts = event_facts if isinstance(event_facts, Mapping) else {}
    latest_facts = latest.get("facts") if isinstance(latest, Mapping) else {}
    latest_facts = latest_facts if isinstance(latest_facts, Mapping) else {}
    specs: list[Mapping[str, Any]] = [
        *list(rule.get("fields") or []),
        *list(rule.get("optional_fields") or []),
    ]
    resolved: list[dict[str, Any]] = []
    for raw_spec in specs:
        if not isinstance(raw_spec, Mapping):
            continue
        spec = dict(raw_spec)
        key = str(spec.get("key") or "")
        if not key or _is_blocked_key(key):
            continue
        authority = str(spec.get("authority") or "latest_if_present")
        event_value = event_facts.get(key)
        latest_value = latest_facts.get(key)
        source = "missing"
        value = ""
        if authority == "event":
            if _present(event_value):
                value, source = _display_value(event_value), "event"
        elif authority == "latest":
            if _present(latest_value):
                value, source = _display_value(latest_value), "latest"
        elif authority == "event_if_present":
            if _present(event_value):
                value, source = _display_value(event_value), "event"
            elif _present(latest_value):
                value, source = _display_value(latest_value), "latest"
        else:
            if _present(latest_value):
                value, source = _display_value(latest_value), "latest"
            elif _present(event_value):
                value, source = _display_value(event_value), "event"
        required = bool(spec.get("required"))
        if source == "missing" and not required:
            continue
        resolved.append(
            {
                "key": key,
                "label": str(spec.get("label") or key),
                "value": value,
                "source": source,
                "required": required,
            }
        )
    return resolved


def missing_required_fields(
    event: Mapping[str, Any],
    latest: Mapping[str, Any] | None,
    rule: Mapping[str, Any],
) -> list[str]:
    """返回规则要求但事件与最新查询都未提供的字段。"""
    return [
        str(item["key"])
        for item in resolve_fields(event, latest, rule)
        if item.get("required") and item.get("source") == "missing"
    ]


def latest_conflict_fields(
    latest: Mapping[str, Any] | None,
    rule: Mapping[str, Any],
) -> list[str]:
    """返回最新状态与事件动作明显冲突的字段。"""
    if not isinstance(latest, Mapping):
        return []
    facts = latest.get("facts")
    facts = facts if isinstance(facts, Mapping) else {}
    conflicts: list[str] = []
    for condition in rule.get("latest_fallback_rules") or []:
        if not isinstance(condition, Mapping):
            continue
        field = str(condition.get("field") or "")
        if not field:
            continue
        value = facts.get(field)
        in_values = condition.get("in")
        if isinstance(in_values, list) and value in in_values:
            conflicts.append(field)
            continue
        not_in_values = condition.get("not_in")
        if (
            isinstance(not_in_values, list)
            and value not in (None, "")
            and value not in not_in_values
        ):
            conflicts.append(field)
    return list(dict.fromkeys(conflicts))


def _resolve_placeholder(
    value: str,
    event: Mapping[str, Any],
    latest: Mapping[str, Any] | None,
) -> tuple[bool, Any]:
    match = _PLACEHOLDER.fullmatch(value.strip())
    if match is None:
        return True, value
    source, key = match.groups()
    source_data = event if source == "facts" else latest
    facts = source_data.get("facts") if isinstance(source_data, Mapping) else None
    if not isinstance(facts, Mapping) or not _present(facts.get(key)):
        return False, None
    return True, facts.get(key)


def _resolve_arguments(
    value: Any,
    event: Mapping[str, Any],
    latest: Mapping[str, Any] | None,
) -> tuple[bool, Any]:
    if isinstance(value, str):
        return _resolve_placeholder(value, event, latest)
    if isinstance(value, list):
        resolved: list[Any] = []
        for item in value:
            ok, next_item = _resolve_arguments(item, event, latest)
            if not ok:
                return False, None
            resolved.append(next_item)
        return True, resolved
    if isinstance(value, Mapping):
        resolved_map: dict[str, Any] = {}
        for raw_key, item in value.items():
            ok, next_item = _resolve_arguments(item, event, latest)
            if not ok:
                return False, None
            resolved_map[str(raw_key)] = next_item
        return True, resolved_map
    return True, value


def _extract_path(value: Any, path: str) -> Any:
    current = value
    for part in str(path or "").split("."):
        if not part:
            continue
        if isinstance(current, Mapping):
            if part not in current:
                return None
            current = current[part]
            continue
        if isinstance(current, (list, tuple)) and part.isdigit():
            index = int(part)
            if index < 0 or index >= len(current):
                return None
            current = current[index]
            continue
        return None
    return current


async def query_latest_snapshot(
    *,
    event: Mapping[str, Any],
    rule: Mapping[str, Any],
    tools: Mapping[str, Mapping[str, Any]],
    call_readonly: Callable[[str, dict[str, Any]], Awaitable[Mapping[str, Any]]],
) -> dict[str, Any]:
    """只调用当前契约中标记为只读的工具，并只提取规则声明字段。"""
    observed_at = datetime.now(tz=UTC).isoformat(timespec="seconds")
    facts: dict[str, Any] = {}
    source_tools: list[str] = []
    errors: list[str] = []
    lookups = list(rule.get("readonly_lookups") or [])
    for raw_lookup in lookups:
        if not isinstance(raw_lookup, Mapping):
            errors.append("invalid_lookup_rule")
            break
        tool_name = str(raw_lookup.get("tool") or "").strip()
        tool_def = tools.get(tool_name)
        if not tool_name or not isinstance(tool_def, Mapping):
            errors.append("tool_not_found")
            break
        if str(tool_def.get("level") or "").strip().lower() != "readonly":
            errors.append("tool_not_readonly")
            break
        ok, arguments = _resolve_arguments(
            raw_lookup.get("arguments") or {}, event, None
        )
        if not ok or not isinstance(arguments, dict):
            errors.append("missing_lookup_argument")
            break
        try:
            response = await call_readonly(tool_name, arguments)
        except Exception as exc:  # noqa: BLE001 - 查询失败必须回退原模板
            errors.append(f"lookup_failed:{type(exc).__name__}")
            break
        if not isinstance(response, Mapping):
            errors.append("invalid_lookup_response")
            break
        action_result = str(response.get("action_result") or "").strip()
        if action_result and action_result != "success":
            errors.append("lookup_action_failed")
            break
        extract = raw_lookup.get("extract")
        if isinstance(extract, Mapping):
            for raw_key, path in extract.items():
                key = str(raw_key or "").strip()
                if not key or _is_blocked_key(key):
                    continue
                extracted = _extract_path(response, str(path or ""))
                if _present(extracted):
                    facts[key] = copy.deepcopy(extracted)
        if tool_name not in source_tools:
            source_tools.append(tool_name)
    return {
        "status": "failed" if errors else "ok",
        "observed_at": observed_at,
        "facts": facts,
        "source_tools": source_tools,
        "errors": errors,
    }


def build_rewrite_messages(
    event: Mapping[str, Any],
    latest: Mapping[str, Any] | None,
    rule: Mapping[str, Any],
    *,
    shared_knowledge: str = "",
    recipient_identity: Mapping[str, Any] | None = None,
) -> list[dict[str, str]]:
    """生成第二版纯文本改写提示词，不把投递边界交给模型。"""
    fields = resolve_fields(event, latest, rule)
    scenario = str(rule.get("scenario") or "通知")
    tone = str(rule.get("tone") or "清晰、简洁、客观")
    max_chars = int(rule.get("max_chars") or 0)
    forbidden = "、".join(
        str(item) for item in rule.get("forbidden_phrases") or [] if str(item).strip()
    )
    persona = str(rule.get("persona") or "").strip() or (
        "你是通知文案改写器，只负责把已经确定要发送的通知写得更清楚。"
    )
    raw_style_rules = rule.get("style_rules")
    if isinstance(raw_style_rules, str):
        raw_style_rules = [raw_style_rules]
    style_rules = (
        [
            str(item).strip()
            for item in raw_style_rules
            if isinstance(item, str) and str(item).strip()
        ]
        if isinstance(raw_style_rules, list)
        else []
    )
    raw_recipient_roles = rule.get("recipient_roles")
    recipient_roles = (
        [str(item).strip() for item in raw_recipient_roles if str(item).strip()]
        if isinstance(raw_recipient_roles, list)
        else []
    )
    system_rules = [
        persona,
        "不能决定是否发送，不能改变收件人，不能改发给别人，不能延迟发送，不能执行任何写动作。",
        "只能依据提供的事实改写；没有提供的信息必须避开，不得猜测、补造或改变状态。",
        "不得把内部编号、账号、机器人、租户、幂等键、对象存储地址、令牌、密钥、原始参数或消息编号写进文案。",
        f"场景：{scenario}。",
        f"语气要求：{tone}。",
        f"字数上限：{max_chars} 个字符。",
    ]
    if forbidden:
        system_rules.append(f"禁止出现这些替用户作决定或改变要求的话：{forbidden}。")
    if style_rules:
        system_rules.append(
            "表达和排版要求：\n" + "\n".join(f"- {item}" for item in style_rules)
        )
    if recipient_roles:
        system_rules.append("收件人角色：" + "、".join(recipient_roles) + "。")
    knowledge = str(shared_knowledge or "").strip()
    if knowledge:
        system_rules.append(
            "以下业务生命周期规则只用于判断当前收件人还能做什么；"
            "不得复述规则本身，不得建议规则之外的下一步：\n" + knowledge
        )
    required_lines = [
        f"- {item.get('label') or item.get('key')}：{item.get('value') or '缺失'}"
        for item in fields
        if item.get("required")
    ]
    system_rules.append(
        "以下必填字段的原值必须逐字出现在最终文案正文中，不能省略，"
        "也不要只做同义改写：\n" + "\n".join(required_lines)
    )
    system_rules.append(
        "不得新增上述事实中没有出现的数字、日期、编号、姓名、状态或单位。"
    )
    system_rules.append("只输出直接可发送的纯文本，不要输出解释、JSON、标题或代码块。")
    recipient = recipient_identity if isinstance(recipient_identity, Mapping) else {}
    preferred = str(recipient.get("preferred_address") or "").strip()
    real_name = str(recipient.get("name") or "").strip()
    if preferred:
        avoid = (
            f"禁止直呼其姓名“{real_name}”；"
            if real_name and real_name != preferred
            else "禁止直呼其姓名；"
        )
        system_rules.append(
            f"收件人有专属称呼“{preferred}”。所有面向该收件人的文案"
            f"必须使用“{preferred}”称呼，{avoid}"
            f"正文中至少出现一次“{preferred}”。"
        )
    if rule.get("require_recipient_salutation") is True:
        salutation = preferred or real_name
        if not salutation:
            handler_field = next(
                (item for item in fields if str(item.get("key") or "") == "handler"),
                {},
            )
            salutation = str(handler_field.get("value") or "").strip()
        if salutation:
            system_rules.append(
                f"文案开头必须使用称呼“{salutation}”，后接逗号再写正文，不得省略称呼。"
            )
        else:
            system_rules.append("文案开头必须称呼收件人，称呼不得省略。")
    user_lines = ["以下是服务端授权的结构化事实："]
    for item in fields:
        user_lines.append(
            f"- {item.get('label') or item.get('key')}：{item.get('value') or '缺失'}"
        )
    return [
        {"role": "system", "content": "\n".join(system_rules)},
        {"role": "user", "content": "\n".join(user_lines)},
    ]


def _normalize(text: Any) -> str:
    raw = str(text or "").strip().lower()
    raw = re.sub(r"(?<=\d)\s*[年月日]\s*(?=\d)", "", raw)
    raw = raw.replace("年", "").replace("月", "").replace("日", "")
    return _PUNCTUATION.sub("", raw)


def _walk_strings(value: Any) -> list[str]:
    found: list[str] = []
    if isinstance(value, Mapping):
        for item in value.values():
            found.extend(_walk_strings(item))
    elif isinstance(value, (list, tuple)):
        for item in value:
            found.extend(_walk_strings(item))
    elif isinstance(value, str) and value.strip():
        found.append(value.strip())
    return found


def _sensitive_values(value: Any) -> list[str]:
    found: list[str] = []
    if isinstance(value, Mapping):
        for key, item in value.items():
            if _is_blocked_key(str(key)):
                found.extend(_walk_strings(item))
            else:
                found.extend(_sensitive_values(item))
    elif isinstance(value, (list, tuple)):
        for item in value:
            found.extend(_sensitive_values(item))
    return found


def _unsupported_tokens(text: str, allowed_values: Sequence[str]) -> list[str]:
    allowed_digits = {
        token for value in allowed_values for token in _NUMBER.findall(str(value))
    }
    normalized_allowed = " ".join(_normalize(value) for value in allowed_values)
    bad: list[str] = []
    for token in _NUMBER.findall(text):
        if token not in allowed_digits:
            bad.append(token)
    for pattern in (_DATE_TIME, _TIME, _CODE):
        for match in pattern.finditer(text):
            token = match.group(0)
            if _normalize(token) not in normalized_allowed:
                bad.append(token)
    return sorted(set(bad))


def validate_rewrite_output(
    raw_text: str,
    event: Mapping[str, Any],
    latest: Mapping[str, Any] | None,
    rule: Mapping[str, Any],
    *,
    denied_values: Sequence[str] = (),
) -> ValidationResult:
    """校验必填覆盖、无编造、禁止话术、内部泄露和长度。"""
    text = str(raw_text or "").strip()
    problems: list[str] = []
    fields = resolve_fields(event, latest, rule)
    required = [item for item in fields if item.get("required")]
    missing_sources = [item for item in required if item.get("source") == "missing"]
    covered = sum(
        1
        for item in required
        if item.get("source") != "missing"
        and _normalize(item.get("value")) in _normalize(text)
    )
    if not text:
        problems.append("empty_text")
    if missing_sources or (required and covered < len(required)):
        problems.append("missing_required")
    max_chars = int(rule.get("max_chars") or 0)
    if max_chars and len(text) > max_chars:
        problems.append("too_long")
    allowed_values = [
        str(item.get("value") or "")
        for item in fields
        if item.get("source") != "missing"
    ]
    allowed_values.extend(str(item) for item in rule.get("allowed_literals") or [])
    bad_tokens = _unsupported_tokens(text, allowed_values)
    if bad_tokens:
        problems.append("unsupported_value")
    normalized_allowed = " ".join(_normalize(value) for value in allowed_values)
    for phrase in rule.get("forbidden_phrases") or []:
        phrase_text = str(phrase or "")
        if (
            phrase_text
            and phrase_text in text
            and phrase_text not in normalized_allowed
        ):
            problems.append("forbidden_claim")
            break
    sensitive = [
        *(str(value) for value in denied_values if len(str(value).strip()) >= 6),
        str(event.get("event_id") or ""),
        *_sensitive_values(event),
    ]
    leaks = sorted({value for value in sensitive if len(value) >= 6 and value in text})
    if leaks:
        problems.append("internal_leak")
    unique_problems = tuple(sorted(set(problems)))
    return ValidationResult(
        ok=not unique_problems,
        text=text,
        problems=unique_problems,
        required_total=len(required),
        required_covered=covered,
        unsupported_tokens=tuple(bad_tokens),
        leaks=tuple(leaks),
    )
