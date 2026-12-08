"""AI+ 用户目录客户端：HMAC 换 JWT，再按条件查询成员。

AI+ 的 `/user/internal/agent/*` 网关要求短期 JWT，签发方式见
`docs/Agent对接文档.md`：canonical 串 `tenantId&agentId&nonce&timestamp`
做 HMAC-SHA256 hex。凭据来自 `SocialClient`（`agent_id` + 加密的
`sync_client_secret`），不引入新的环境变量。
"""

from __future__ import annotations

import hashlib
import hmac
import time
import uuid
from dataclasses import dataclass
from typing import Any

import httpx

from app.platform.application.connections import get_connection_secret
from app.platform.core.external_identity_contracts import ExternalIdentityError
from app.platform.core.identity_models import SocialClient

TOKEN_PATH = "/user/internal/agent/auth/token"
QUERY_PATH = "/user/internal/agent/users/query"
DETAIL_PATH = "/user/internal/agent/users/detail"
SEARCH_PATH = "/user/internal/agent/users/search"
TIMEOUT_SECONDS = 10.0
TOKEN_SKEW_SECONDS = 120.0


@dataclass(frozen=True)
class AiplusUser:
    user_id: str
    name: str
    username: str | None
    email: str | None
    phone: str | None
    main_post_name: str | None
    main_dept_id: str | None
    dept_path: tuple[str, ...]


class AiplusDirectoryError(ExternalIdentityError):
    pass


class AiplusDirectoryClient:
    """同步 HTTP 客户端；供 worker 与管理端复用。"""

    def __init__(
        self,
        connection: SocialClient,
        *,
        transport: httpx.BaseTransport | None = None,
        base_url: str | None = None,
        tenant_id: int | None = None,
    ) -> None:
        self.connection = connection
        base = base_url or str(connection.discovery_url or "").rstrip("/")
        if not base:
            raise AiplusDirectoryError(
                "AIPLUS_CONFIG_INVALID", "AI+ base URL is not configured"
            )
        self._base_url = base
        agent_id = str(connection.agent_id or "").strip()
        secret = get_connection_secret(connection, "sync_client_secret")
        if not agent_id or not secret:
            raise AiplusDirectoryError(
                "AIPLUS_CREDENTIALS_MISSING",
                "AI+ agent credentials are not configured",
            )
        self._agent_id = agent_id
        self._secret = secret.encode("utf-8")
        raw_tenant = connection.claim_mapping.get("aiplus_tenant_id", tenant_id)
        try:
            self._tenant_id = int(raw_tenant)
        except (TypeError, ValueError) as exc:
            raise AiplusDirectoryError(
                "AIPLUS_CONFIG_INVALID", "AI+ tenant id is not configured"
            ) from exc
        self._client = httpx.Client(timeout=TIMEOUT_SECONDS, transport=transport)
        self._token = ""
        self._token_expires_at = 0.0

    def close(self) -> None:
        self._client.close()

    def _sign(self, *, nonce: str, timestamp: int) -> str:
        canonical = (
            f"tenantId={self._tenant_id}"
            f"&agentId={self._agent_id}"
            f"&nonce={nonce}"
            f"&timestamp={timestamp}"
        )
        return hmac.new(
            self._secret, canonical.encode("utf-8"), hashlib.sha256
        ).hexdigest()

    def _access_token(self) -> str:
        if self._token and time.time() < self._token_expires_at:
            return self._token
        nonce = uuid.uuid4().hex
        timestamp = int(time.time())
        payload = {
            "tenantId": self._tenant_id,
            "agentId": self._agent_id,
            "nonce": nonce,
            "timestamp": timestamp,
            "signature": self._sign(nonce=nonce, timestamp=timestamp),
        }
        try:
            response = self._client.post(
                self._base_url + TOKEN_PATH, json=payload
            )
            response.raise_for_status()
            body = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise AiplusDirectoryError(
                "AIPLUS_UNAVAILABLE", "AI+ token endpoint is unreachable"
            ) from exc
        data = body.get("data") if isinstance(body, dict) else None
        token = data.get("accessToken") if isinstance(data, dict) else None
        if not token:
            raise AiplusDirectoryError(
                "AIPLUS_UNAUTHORIZED", "AI+ token was not issued"
            )
        expires_in = int((data or {}).get("expiresInSeconds") or 3600)
        self._token = str(token)
        self._token_expires_at = time.time() + expires_in - TOKEN_SKEW_SECONDS
        return self._token

    def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        headers = {"Authorization": f"Bearer {self._access_token()}"}
        try:
            response = self._client.post(
                self._base_url + path, json=payload, headers=headers
            )
            response.raise_for_status()
            body = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise AiplusDirectoryError(
                "AIPLUS_UNAVAILABLE", "AI+ user endpoint is unreachable"
            ) from exc
        if not isinstance(body, dict) or str(body.get("code")) != "0":
            code = body.get("code") if isinstance(body, dict) else "unknown"
            message = body.get("message") if isinstance(body, dict) else ""
            raise AiplusDirectoryError(
                "AIPLUS_QUERY_FAILED", f"AI+ query failed: {code} {message}"
            )
        return body

    def query(
        self,
        *,
        username: str | None = None,
        email: str | None = None,
        name: str | None = None,
        page_size: int = 20,
    ) -> list[AiplusUser]:
        payload: dict[str, Any] = {"pageNum": 1, "pageSize": page_size}
        if username:
            payload["username"] = username
        if name:
            payload["name"] = name
        if not username and not name:
            # AI+ 网关拒绝无条件查询，至少需要一个过滤条件。
            return []
        body = self._post(QUERY_PATH, payload)
        data = body.get("data") or {}
        rows = data.get("list") if isinstance(data, dict) else None
        return [self._to_user(row) for row in (rows or []) if isinstance(row, dict)]

    def detail(self, user_id: str) -> AiplusUser | None:
        body = self._post(DETAIL_PATH, {"userId": str(user_id)})
        data = body.get("data")
        return self._to_user(data) if isinstance(data, dict) else None

    def search(self, keyword: str, *, page_size: int = 20) -> list[AiplusUser]:
        body = self._post(
            SEARCH_PATH, {"keyword": keyword, "pageNum": 1, "pageSize": page_size}
        )
        data = body.get("data") or {}
        rows = data.get("list") if isinstance(data, dict) else None
        return [self._to_user(row) for row in (rows or []) if isinstance(row, dict)]

    @staticmethod
    def _to_user(row: dict[str, Any]) -> AiplusUser:
        dept_path = row.get("deptPath") or []
        return AiplusUser(
            user_id=str(row.get("userId") or "").strip(),
            name=str(row.get("name") or "").strip(),
            username=(str(row.get("username") or "").strip() or None),
            email=(str(row.get("email") or "").strip() or None),
            phone=(str(row.get("phone") or "").strip() or None),
            main_post_name=(str(row.get("mainPostName") or "").strip() or None),
            main_dept_id=(str(row.get("mainDeptId") or "").strip() or None),
            dept_path=tuple(str(item) for item in dept_path if item),
        )
