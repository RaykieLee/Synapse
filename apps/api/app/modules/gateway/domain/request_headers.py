from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping

from app.modules.gateway.domain.crypto import (
    decrypt_secret,
    encrypt_secret,
    mask_secret,
)

MAX_REQUEST_HEADERS = 32
MAX_HEADER_NAME_LENGTH = 128
MAX_HEADER_VALUE_LENGTH = 8192

_HEADER_NAME_RE = re.compile(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$")
_SENSITIVE_EXACT = frozenset(
    {
        "authorization",
        "proxy-authorization",
        "cookie",
        "set-cookie",
    }
)
_SENSITIVE_PARTS = (
    "api-key",
    "api_key",
    "apikey",
    "access-token",
    "access_token",
    "auth-token",
    "auth_token",
    "token",
    "secret",
    "password",
    "passwd",
    "credential",
)


def validate_header_name(name: str) -> str:
    cleaned = name.strip()
    if (
        not cleaned
        or len(cleaned) > MAX_HEADER_NAME_LENGTH
        or not _HEADER_NAME_RE.fullmatch(cleaned)
    ):
        raise ValueError(
            "Request header names must be valid HTTP tokens (1-128 characters)"
        )
    return cleaned


def validate_header_value(value: str) -> str:
    cleaned = value.strip()
    if len(cleaned) > MAX_HEADER_VALUE_LENGTH:
        raise ValueError("Request header values must be at most 8192 characters")
    if any(ch in cleaned for ch in ("\r", "\n", "\x00")):
        raise ValueError("Request header values cannot contain CR, LF, or NUL")
    return cleaned


def normalize_request_headers(
    items: Iterable[tuple[str, str]],
) -> list[tuple[str, str]]:
    normalized: list[tuple[str, str]] = []
    seen: set[str] = set()
    for raw_name, raw_value in items:
        name = validate_header_name(raw_name)
        value = validate_header_value(raw_value)
        lowered = name.lower()
        if lowered in seen:
            raise ValueError(f"Duplicate request header '{name}'")
        seen.add(lowered)
        normalized.append((name, value))
    if len(normalized) > MAX_REQUEST_HEADERS:
        raise ValueError(
            f"At most {MAX_REQUEST_HEADERS} request headers can be configured"
        )
    return normalized


def is_sensitive_header(name: str) -> bool:
    lowered = name.strip().lower()
    if lowered in _SENSITIVE_EXACT:
        return True
    return any(part in lowered for part in _SENSITIVE_PARTS)


def mask_header_value(name: str, value: str) -> str:
    if not value or not is_sensitive_header(name):
        return value
    return mask_secret(value)


def mask_request_headers(
    headers: Iterable[tuple[str, str]],
) -> list[tuple[str, str]]:
    return [(name, mask_header_value(name, value)) for name, value in headers]


def encrypt_request_headers(headers: Iterable[tuple[str, str]]) -> str:
    normalized = normalize_request_headers(headers)
    if not normalized:
        return ""
    payload = json.dumps(
        [{"name": name, "value": value} for name, value in normalized],
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return encrypt_secret(payload)


def decode_request_headers(encrypted: str) -> list[tuple[str, str]]:
    if not encrypted:
        return []
    raw = decrypt_secret(encrypted)
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return []

    pairs: list[tuple[object, object]] = []
    if isinstance(data, dict):
        pairs = list(data.items())
    elif isinstance(data, list):
        for item in data:
            if isinstance(item, dict):
                pairs.append((item.get("name", ""), item.get("value", "")))
            elif isinstance(item, (list, tuple)) and len(item) >= 2:
                pairs.append((item[0], item[1]))

    decoded: list[tuple[str, str]] = []
    seen: set[str] = set()
    for raw_name, raw_value in pairs:
        if not isinstance(raw_name, str) or not isinstance(raw_value, str):
            continue
        try:
            name = validate_header_name(raw_name)
            value = validate_header_value(raw_value)
        except ValueError:
            continue
        lowered = name.lower()
        if lowered in seen:
            continue
        seen.add(lowered)
        decoded.append((name, value))
        if len(decoded) >= MAX_REQUEST_HEADERS:
            break
    return decoded


def request_headers_dict(encrypted: str) -> dict[str, str]:
    return dict(decode_request_headers(encrypted))


def merge_request_headers_for_update(
    old_headers: Iterable[tuple[str, str]],
    incoming_headers: Iterable[tuple[str, str]],
) -> list[tuple[str, str]]:
    old_by_name: dict[str, tuple[str, str]] = {}
    for name, value in old_headers:
        old_by_name[name.lower()] = (name, value)

    merged: list[tuple[str, str]] = []
    for name, value in normalize_request_headers(incoming_headers):
        old = old_by_name.get(name.lower())
        if old and is_sensitive_header(name) and value == mask_header_value(name, old[1]):
            value = old[1]
        merged.append((name, value))
    return merged


def merge_header_dicts(
    base_headers: Mapping[str, str] | None,
    override_headers: Mapping[str, str] | None,
) -> dict[str, str]:
    merged: dict[str, tuple[str, str]] = {}
    for name, value in (base_headers or {}).items():
        merged[name.strip().lower()] = (name, value)
    for name, value in (override_headers or {}).items():
        merged[name.strip().lower()] = (name, value)
    return dict(merged.values())


def sensitive_header_values(headers: Mapping[str, str] | None) -> list[str]:
    return [
        value
        for name, value in (headers or {}).items()
        if value and is_sensitive_header(name)
    ]
