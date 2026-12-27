"""HMAC-signed, scoped transport to the dedicated IM worker."""

import base64
import json
import os
from uuid import UUID

import httpx
from pydantic import SecretStr, ValidationError

from app.modules.agentscope.domain.channel_contracts import NormalizedEvent, WorkerHealth, WorkerVerification
from app.modules.agentscope.domain.resource_scope import actor_owner_id, workspace_owner_id
from app.modules.agentscope.infrastructure.runtime.signature import build_signed_headers
from app.platform.web_api import WorkspaceContext

SIGNATURE_HEADERS = frozenset({
    "x-lark-request-timestamp", "x-lark-request-nonce", "x-lark-signature",
    "timestamp", "sign", "x-signature-ed25519", "x-signature-timestamp",
})


class WorkerUnavailable(Exception):
    pass


class InvalidWebhook(Exception):
    pass


class ChannelWorkerClient:
    async def _post(self, action: str, workspace: WorkspaceContext, request_id: str, payload: dict):
        url = os.getenv("AGENTSCOPE_CHANNEL_WORKER_URL", "").rstrip("/")
        secret = os.getenv("AGENTSCOPE_CHANNEL_INTERNAL_TOKEN", "")
        if not url or len(secret) < 32:
            raise WorkerUnavailable
        path = f"/internal/channel/{action}"
        raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode()
        t, w, u = workspace.tenant_id, workspace.workspace_id, workspace.user_id
        headers = build_signed_headers(
            secret=secret, method="POST", path=path, body_bytes=raw,
            runtime_owner_id=actor_owner_id(t, w, u), workspace_owner_id=workspace_owner_id(t, w),
            tenant_id=str(t), workspace_id=str(w), actor_user_id=str(u), request_id=request_id,
            extra_headers={"Content-Type": "application/json"},
        )
        try:
            async with httpx.AsyncClient(timeout=15, follow_redirects=False, trust_env=False) as client:
                response = await client.post(url + path, headers=headers, content=raw)
            if action == "verify" and response.status_code == 422:
                raise InvalidWebhook
            response.raise_for_status()
            return response.content
        except (httpx.HTTPError, ValueError):
            raise WorkerUnavailable from None

    @staticmethod
    def _payload(channel_id: UUID, platform: str, credentials: dict[str, SecretStr]) -> dict:
        return {"channel_id": str(channel_id), "platform": platform,
                "credentials": {key: value.get_secret_value() for key, value in credentials.items()}}

    async def health(self, workspace, request_id, channel_id, platform, credentials) -> WorkerHealth:
        result = await self._post("health", workspace, request_id, self._payload(channel_id, platform, credentials))
        try:
            return WorkerHealth.model_validate_json(result)
        except ValidationError:
            raise WorkerUnavailable from None

    async def verify(self, workspace, request_id, channel_id, platform, credentials, headers, raw) -> WorkerVerification:
        payload = self._payload(channel_id, platform, credentials)
        payload["headers"] = {key: headers[key] for key in SIGNATURE_HEADERS if key in headers}
        payload["raw_body"] = base64.b64encode(raw).decode()
        result = await self._post("verify", workspace, request_id, payload)
        try:
            return WorkerVerification.model_validate_json(result)
        except ValidationError:
            raise WorkerUnavailable from None

    async def deliver(
        self,
        workspace,
        request_id,
        channel_id,
        platform,
        credentials,
        event: NormalizedEvent,
        reply: str,
        *,
        revision: int = 1,
        view=None,
        mode="reply",
    ):
        payload = self._payload(channel_id, platform, credentials)
        payload["event"] = event.model_dump(
            mode="json", exclude={"reply_token", "turn_ref", "background"}
        )
        if event.reply_token:
            payload["event"]["reply_token"] = event.reply_token.get_secret_value()
        payload["revision"] = revision
        payload["text"] = reply
        payload["view"] = view
        if mode != "reply":
            payload["mode"] = mode
        result = await self._post("deliver", workspace, request_id, payload)
        return json.loads(result).get("message_id")
