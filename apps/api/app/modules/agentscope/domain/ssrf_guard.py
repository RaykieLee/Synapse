"""SSRF and stdio allowlist guards for MCP endpoint configuration."""

from __future__ import annotations

import ipaddress
import os
import re
import socket
from collections.abc import Callable
from typing import Any
from urllib.parse import urlsplit

from app.modules.agentscope.domain.resource_scope import AgentScopeValidationError

_CGNAT_NETWORK = ipaddress.IPv4Network("100.64.0.0/10")
_BLOCKED_HOSTNAMES = frozenset(
    {
        "localhost",
        "localhost.localdomain",
        "metadata.google.internal",
        "metadata",
    }
)
_SAFE_CMD_PATTERN = re.compile(r"^[A-Za-z0-9._-]+$")


def get_allowed_stdio_commands() -> frozenset[str]:
    """Return explicitly allowlisted stdio executables (empty by default)."""
    raw = os.getenv("AGENTSCOPE_ALLOWED_STDIO_COMMANDS", "")
    items = {part.strip() for part in raw.split(",") if part.strip()}
    return frozenset(items)


def validate_stdio_command(command: str) -> str:
    """Reject stdio commands unless explicitly safe and allowlisted."""
    cleaned = command.strip()
    if not cleaned or not _SAFE_CMD_PATTERN.fullmatch(cleaned):
        raise AgentScopeValidationError(
            "stdio 命令名不合法或包含受限字符，请改用受控命令名或 HTTP/SSE MCP",
            code="STDIO_COMMAND_NOT_ALLOWED",
        )
    allowed = get_allowed_stdio_commands()
    if cleaned not in allowed:
        choices = ", ".join(sorted(allowed)) or "无"
        raise AgentScopeValidationError(
            f"该 stdio 命令未在平台白名单内。允许的命令：{choices}。也可以使用 HTTP 或 SSE MCP。",
            code="STDIO_COMMAND_NOT_ALLOWED",
        )
    return cleaned


def _ensure_public_ip(ip_str: str) -> None:
    try:
        ip_obj = ipaddress.ip_address(ip_str.split("%", 1)[0])
    except ValueError as exc:
        raise AgentScopeValidationError(
            "MCP 端点地址格式无效，已被安全策略拦截",
            code="MCP_SSRF_BLOCKED",
        ) from exc

    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        _ensure_public_ip(str(ip_obj.ipv4_mapped))
        return

    if (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
        or (isinstance(ip_obj, ipaddress.IPv4Address) and ip_obj in _CGNAT_NETWORK)
    ):
        raise AgentScopeValidationError(
            "MCP 端点指向内网、环回、链路本地或保留 IP 地址，已被 SSRF 防护策略拦截",
            code="MCP_SSRF_BLOCKED",
        )


def validate_remote_mcp_url(
    raw_url: str,
    *,
    resolver: Callable[..., list[Any]] | None = None,
) -> str:
    """Validate remote HTTP/SSE MCP URL against scheme, literal IP, and DNS SSRF rules."""
    cleaned = raw_url.strip()
    if not cleaned:
        raise AgentScopeValidationError(
            "请输入远端 HTTP/SSE MCP 端点 URL",
            code="MCP_URL_REQUIRED",
        )
    parsed = urlsplit(cleaned)
    if (
        os.getenv("AGENTSCOPE_TRUSTED_LOCAL") == "true"
        and cleaned == os.getenv("AGENTSCOPE_DEV_MCP_URL")
        and parsed.hostname == "127.0.0.1"
        and parsed.username is None
        and parsed.password is None
        and not parsed.query
        and not parsed.fragment
        and parsed.scheme == "http"
    ):
        return cleaned
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"}:
        raise AgentScopeValidationError(
            "仅支持 http:// 或 https:// 协议的远端 MCP 端点",
            code="MCP_SSRF_BLOCKED",
        )
    if parsed.username is not None or parsed.password is not None:
        raise AgentScopeValidationError(
            "MCP URL 禁止内嵌用户名或密码，请使用独立鉴权请求头字段",
            code="MCP_SSRF_BLOCKED",
        )
    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
    if not hostname:
        raise AgentScopeValidationError(
            "MCP 端点缺少有效主机名",
            code="MCP_SSRF_BLOCKED",
        )
    if (
        hostname in _BLOCKED_HOSTNAMES
        or hostname.endswith(".local")
        or hostname.endswith(".internal")
        or hostname.endswith(".localhost")
    ):
        raise AgentScopeValidationError(
            "MCP 端点禁止指向 localhost 或内网保留域名",
            code="MCP_SSRF_BLOCKED",
        )

    try:
        ipaddress.ip_address(hostname)
        is_literal = True
    except ValueError:
        is_literal = False

    if is_literal:
        _ensure_public_ip(hostname)
        return cleaned

    resolve_fn = resolver or socket.getaddrinfo
    port = parsed.port or (443 if scheme == "https" else 80)
    try:
        addr_infos = resolve_fn(hostname, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise AgentScopeValidationError(
            "MCP 端点域名解析失败，遵循 fail-closed 安全策略已拒绝保存",
            code="MCP_SSRF_BLOCKED",
        ) from exc

    if not addr_infos:
        raise AgentScopeValidationError(
            "MCP 端点未解析到任何公网 IP 地址",
            code="MCP_SSRF_BLOCKED",
        )
    for info in addr_infos:
        sockaddr = info[4]
        if not sockaddr:
            continue
        _ensure_public_ip(str(sockaddr[0]))

    return cleaned


def mask_auth_header(raw_value: str) -> str:
    """Return a masked preview of an MCP Authorization/secret header."""
    stripped = raw_value.strip()
    if len(stripped) <= 6:
        return "****"
    if len(stripped) <= 12:
        return f"{stripped[:2]}...****{stripped[-2:]}"
    return f"{stripped[:4]}...****{stripped[-4:]}"
