from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlparse

import httpx

from app.modules.gateway.domain.crypto import decrypt_secret
from app.modules.gateway.domain.request_headers import merge_header_dicts


@dataclass
class BalanceQueryResult:
    ok: bool
    balance: str | None = None
    numeric: float | None = None
    detail: str | None = None
    error: str | None = None
    low_balance_triggered: bool = False


def _extract_json_path(data: Any, path: str) -> Any:
    cur = data
    cleaned = path.strip().lstrip("$.")
    if not cleaned:
        return cur
    tokens = re.split(r"\.|\[|\]", cleaned)
    for tok in tokens:
        tok = tok.strip().strip("'\"")
        if not tok:
            continue
        if isinstance(cur, list):
            try:
                cur = cur[int(tok)]
            except (ValueError, IndexError):
                return None
        elif isinstance(cur, dict):
            if tok not in cur:
                return None
            cur = cur[tok]
        else:
            return None
    return cur


def _to_float(val: Any) -> float | None:
    if isinstance(val, (int, float)):
        return float(val)
    if isinstance(val, str):
        m = re.search(r"-?\d+(?:\.\d+)?", val.replace(",", ""))
        if m:
            try:
                return float(m.group(0))
            except ValueError:
                return None
    return None


def _currency_symbol(currency: str) -> str:
    c = (currency or "").upper()
    if c in ("CNY", "RMB", "¥"):
        return "¥"
    return "$"


def resolve_balance_endpoint(
    *,
    balance_url: str,
    balance_path: str,
    protocol: str,
    base_url: str,
    vendor: str,
) -> tuple[str, str, str]:
    if balance_url and balance_url.strip():
        return "custom", balance_url.strip(), (balance_path or "").strip()

    if protocol == "mock" or (base_url or "").startswith("mock://"):
        return "mock", "mock://balance", ""

    host = (urlparse(base_url or "").hostname or "").lower()
    v = (vendor or "").lower()

    if host == "api.deepseek.com" or v == "deepseek":
        return "deepseek", "https://api.deepseek.com/user/balance", ""
    if host == "api.moonshot.cn" or v == "moonshot":
        return "moonshot_cn", "https://api.moonshot.cn/v1/users/me/balance", ""
    if host == "api.moonshot.ai":
        return "moonshot_ai", "https://api.moonshot.ai/v1/users/me/balance", ""
    if host == "openrouter.ai" or v == "openrouter":
        return "openrouter", "https://openrouter.ai/api/v1/credits", ""
    if host == "api.siliconflow.cn" or v == "siliconflow":
        return "siliconflow_cn", "https://api.siliconflow.cn/v1/user/info", ""
    if host == "api.siliconflow.com":
        return "siliconflow_com", "https://api.siliconflow.com/v1/user/info", ""
    if host == "api.stepfun.com":
        return "stepfun_cn", "https://api.stepfun.com/v1/accounts", ""
    if host == "api.stepfun.ai":
        return "stepfun_ai", "https://api.stepfun.ai/v1/accounts", ""

    return "unsupported", "", ""


def parse_vendor_balance(kind: str, data: Any, custom_path: str) -> BalanceQueryResult:
    if kind == "custom":
        val = _extract_json_path(data, custom_path) if custom_path else None
        if val is None and isinstance(data, dict):
            for candidate_path in (
                "data.available_balance",
                "data.total_balance",
                "data.balance",
                "data.quota",
                "total_available",
                "balance",
            ):
                val = _extract_json_path(data, candidate_path)
                if val is not None:
                    break
        num = _to_float(val)
        if num is None:
            return BalanceQueryResult(
                ok=False,
                error=f"Could not extract numeric balance from path '{custom_path or 'auto'}'",
            )
        return BalanceQueryResult(ok=True, balance=f"{num:.2f}", numeric=num)

    if kind == "deepseek":
        infos = data.get("balance_infos") if isinstance(data, dict) else None
        if isinstance(infos, list) and infos:
            info = infos[0]
            sym = _currency_symbol(str(info.get("currency", "CNY")))
            total = _to_float(info.get("total_balance"))
            granted = _to_float(info.get("granted_balance"))
            topped = _to_float(info.get("topped_up_balance"))
            if total is not None:
                parts = []
                if granted is not None and granted > 0:
                    parts.append(f"Granted {sym}{granted:.2f}")
                if topped is not None and topped > 0:
                    parts.append(f"Top-up {sym}{topped:.2f}")
                return BalanceQueryResult(
                    ok=True,
                    balance=f"{sym}{total:.2f}",
                    numeric=total,
                    detail=" · ".join(parts) if parts else None,
                )
        return BalanceQueryResult(
            ok=False, error="Unexpected DeepSeek balance response format"
        )

    if kind in ("moonshot_cn", "moonshot_ai"):
        sym = "¥" if kind == "moonshot_cn" else "$"
        avail = _to_float(_extract_json_path(data, "data.available_balance"))
        if avail is not None:
            voucher = _to_float(_extract_json_path(data, "data.voucher_balance"))
            cash = _to_float(_extract_json_path(data, "data.cash_balance"))
            parts = []
            if voucher is not None and voucher > 0:
                parts.append(f"Voucher {sym}{voucher:.2f}")
            if cash is not None and cash > 0:
                parts.append(f"Cash {sym}{cash:.2f}")
            return BalanceQueryResult(
                ok=True,
                balance=f"{sym}{avail:.2f}",
                numeric=avail,
                detail=" · ".join(parts) if parts else None,
            )
        return BalanceQueryResult(
            ok=False, error="Unexpected Moonshot balance response"
        )

    if kind == "openrouter":
        total_credits = _to_float(_extract_json_path(data, "data.total_credits"))
        total_usage = _to_float(_extract_json_path(data, "data.total_usage")) or 0.0
        if total_credits is not None:
            left = total_credits - total_usage
            return BalanceQueryResult(
                ok=True,
                balance=f"${left:.2f}",
                numeric=left,
                detail=f"Used ${total_usage:.2f} / ${total_credits:.2f}",
            )
        return BalanceQueryResult(
            ok=False, error="Unexpected OpenRouter credits response"
        )

    if kind in ("siliconflow_cn", "siliconflow_com"):
        sym = "¥" if kind == "siliconflow_cn" else "$"
        bal = _to_float(_extract_json_path(data, "data.totalBalance")) or _to_float(
            _extract_json_path(data, "data.balance")
        )
        if bal is not None:
            return BalanceQueryResult(ok=True, balance=f"{sym}{bal:.2f}", numeric=bal)
        return BalanceQueryResult(
            ok=False, error="Unexpected SiliconFlow balance response"
        )

    if kind in ("stepfun_cn", "stepfun_ai"):
        sym = "¥" if kind == "stepfun_cn" else "$"
        bal = _to_float(_extract_json_path(data, "data.balance")) or _to_float(
            _extract_json_path(data, "balance")
        )
        if bal is not None:
            return BalanceQueryResult(ok=True, balance=f"{sym}{bal:.2f}", numeric=bal)
        return BalanceQueryResult(ok=False, error="Unexpected StepFun balance response")

    return BalanceQueryResult(ok=False, error="Unsupported balance source")


async def probe_provider_key_balance(
    *,
    balance_url: str,
    balance_path: str,
    balance_method: str = "GET",
    balance_token_encrypted: str,
    balance_request_headers: dict[str, str] | None = None,
    protocol: str,
    base_url: str,
    vendor: str,
    extra_config: dict[str, Any],
    api_key_encrypted: str,
    key_position: int,
    http_client: httpx.AsyncClient | None = None,
) -> BalanceQueryResult:
    kind, url_template, custom_path = resolve_balance_endpoint(
        balance_url=balance_url,
        balance_path=balance_path,
        protocol=protocol,
        base_url=base_url,
        vendor=vendor,
    )

    if kind == "unsupported":
        return BalanceQueryResult(
            ok=False,
            error="Host has no built-in balance API. Configure Balance URL & JSON Path in provider settings.",
        )

    if kind == "mock":
        sim_bal = extra_config.get("mock_balance")
        if sim_bal is None:
            sim_bal = (
                2.50
                if extra_config.get("simulate_error")
                else (48.20 - key_position * 12.0)
            )
        num = max(0.0, float(sim_bal))
        return BalanceQueryResult(
            ok=True,
            balance=f"${num:.2f}",
            numeric=num,
            detail="Simulated mock balance",
        )

    raw_key = decrypt_secret(api_key_encrypted)
    bal_token = (
        decrypt_secret(balance_token_encrypted) if balance_token_encrypted else ""
    )
    url = url_template.replace("{key}", raw_key)
    auth_val = bal_token if bal_token else raw_key
    headers = {"Accept": "application/json"}
    if auth_val:
        headers["Authorization"] = (
            auth_val
            if auth_val.lower().startswith(("bearer ", "basic "))
            else f"Bearer {auth_val}"
        )
    headers = merge_header_dicts(headers, balance_request_headers)
    method = (balance_method or "GET").strip().upper()
    if method not in ("GET", "POST"):
        method = "GET"

    owns_client = http_client is None
    client = http_client or httpx.AsyncClient(timeout=12.0)
    try:
        if method == "POST":
            resp = await client.post(url, headers=headers, json={})
        else:
            resp = await client.get(url, headers=headers)
        if resp.status_code >= 400:
            return BalanceQueryResult(
                ok=False,
                error=f"HTTP {resp.status_code}: {resp.text[:180]}",
            )
        return parse_vendor_balance(kind, resp.json(), custom_path)
    except Exception as exc:
        return BalanceQueryResult(ok=False, error=str(exc)[:220])
    finally:
        if owns_client:
            await client.aclose()
