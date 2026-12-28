"""Dedicated, stateless IM webhook verification and delivery process."""

from datetime import UTC,datetime
from plugins.webhook import WEBHOOKS
from plugins.channels import OutboundEnvelope,PlanCardView
import base64
import logging
import os
from typing import Annotated, Literal
from uuid import UUID

import httpx
from cryptography.exceptions import InvalidSignature
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, SecretStr

from extensions import im_platforms
from security import SignatureVerificationError, verify_signed_request

MAX_ENVELOPE = 384 * 1024


class Binding(BaseModel):
    revision: int=Field(default=1,ge=1)
    channel_id: UUID
    platform: im_platforms.Platform
    credentials: dict[str, SecretStr]

    def config(self) -> dict[str, str]:
        return {key: value.get_secret_value() for key, value in self.credentials.items()}


class Verify(Binding):
    raw_body: str = Field(max_length=350_000)
    headers: dict[str, str] = Field(max_length=8)


class Deliver(Binding):
    mode: Literal["reply","terminal","notice"]="reply"
    view:PlanCardView|None=None
    event: im_platforms.Event
    text: Annotated[str, Field(min_length=1, max_length=8000)]


def create() -> FastAPI:
    if os.getenv("AGENTSCOPE_ROLE") != "channel-worker" or os.getenv("AGENTSCOPE_ENABLE_CHANNELS") != "true":
        raise RuntimeError("The IM worker requires its dedicated process role and channel flag")
    secret = os.environ.get("AGENTSCOPE_CHANNEL_INTERNAL_TOKEN", "")
    if len(secret) < 32:
        raise RuntimeError("A dedicated channel signing key is required")
    # Discord interaction replies carry the short-lived token in the URI.
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def authenticate(request: Request, call_next):
        if request.method == "GET" and request.url.path == "/livez":
            return await call_next(request)
        if request.method != "POST" or not request.url.path.startswith("/internal/channel/"):
            return JSONResponse(status_code=404, content={"detail": "Not found"})
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > MAX_ENVELOPE:
                return JSONResponse(status_code=413, content={"detail": "Payload too large"})
            raw.extend(chunk)
        request._body = bytes(raw)
        try:
            ctx = verify_signed_request(
                secret=secret, method=request.method, path=request.url.path,
                query=list(request.query_params.multi_items()), body_bytes=request._body,
                headers=request.headers,
            )
            for value in (ctx.tenant_id, ctx.workspace_id, ctx.actor_user_id):
                UUID(value)
            if request.headers.get("x-tenant-id") != ctx.tenant_id:
                raise ValueError
        except (SignatureVerificationError, ValueError):
            return JSONResponse(status_code=401, content={"detail": "Invalid internal signature"})
        request.state.scope = f"{ctx.tenant_id}/{ctx.workspace_id}"
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_payload(_request, _exc):
        return JSONResponse(status_code=400, content={"detail": "Invalid internal payload"})

    @app.get("/livez")
    async def livez():
        return {"status": "ok", "role": "channel-worker"}

    @app.post("/internal/channel/health")
    async def health(body: Binding):
        try:
            await WEBHOOKS[body.platform].probe_connection(body.credentials,{})
        except (httpx.HTTPError, ValueError, KeyError, TypeError, im_platforms.Rejected):
            raise HTTPException(502, "Platform credentials or connectivity could not be verified") from None
        return {"status": "healthy"}

    @app.post("/internal/channel/verify")
    async def verify(body: Verify):
        try:
            result = WEBHOOKS[body.platform].verify_webhook(base64.b64decode(body.raw_body, validate=True),body.headers,body.credentials,{})
        except (ValueError, KeyError, TypeError, AttributeError, InvalidSignature, RecursionError, im_platforms.Rejected):
            raise HTTPException(422, "Platform verification rejected") from None
        payload={"kind":result.kind,"event":None,"acknowledgement":result.acknowledgement}
        if result.kind=="card_action":
            payload["card_action"]=result.raw_card_action
        if result.kind=="message":
            event=result.model_dump(mode="json",include=set(im_platforms.Event.model_fields)-{"reply_token","group"})
            event["group"]=result.is_group
            if result.reply_token:
                event["reply_token"]=result.reply_token.get_secret_value()
            payload["event"]=event
        return payload

    @app.post("/internal/channel/deliver")
    async def deliver(body: Deliver, request: Request):
        try:
            tenant,workspace=request.state.scope.split("/")
            envelope=OutboundEnvelope(envelope_id=body.event.message_id,tenant_id=tenant,workspace_id=workspace,channel_id=body.channel_id,revision=body.revision,kind="card" if body.view else "text",chat_id=body.event.chat_id,payload={"text":body.text},created_at=datetime.now(UTC))
            receipt=await WEBHOOKS[body.platform].deliver(envelope,body.credentials,{"reply_event":body.event,"view":body.view,"mode":body.mode})
            if not receipt.ok:
                raise im_platforms.Rejected
            if body.mode=="notice":
                from plugins.notice_receipts import remember
                await remember(envelope)
        except (httpx.HTTPError, ValueError, TypeError, KeyError, im_platforms.Rejected):
            raise HTTPException(502, "Platform delivery failed") from None
        return {"status": "delivered","message_id":receipt.external_message_id}

    return app
