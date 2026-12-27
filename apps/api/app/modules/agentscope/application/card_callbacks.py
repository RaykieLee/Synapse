"""A form may target only an operator-approved URL and a scoped encrypted profile."""

import hashlib
import hmac
import json
import os
import time
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException
from sqlalchemy import text

from app.platform.public_api import get_sensitive_value_protector

from .channel_service import channel_scope


def prepare(session, ws, row, action):
    meta = row["card_context_json"]
    fields = meta.get("inputs") or []
    if not fields or set(action.inputs) - {x["id"] for x in fields}:
        raise HTTPException(422, "请核对表单字段")
    for field in fields:
        value = action.inputs.get(field["id"], "")
        if (
            (field.get("required") and not value.strip())
            or len(value) > min(field.get("maxLength", 500), 4000)
            or (
                value
                and field.get("options")
                and value not in {o["value"] for o in field["options"]}
            )
        ):
            raise HTTPException(422, "请核对必填项、长度和选项")
    profile = (
        session.execute(
            text("""SELECT * FROM agentscope.runtime_card_callback_profiles
      WHERE profile_code=:code AND enabled FOR SHARE"""),
            {"code": row["callback_profile_code"]},
        )
        .mappings()
        .first()
    )
    denied = HTTPException(409, "回调配置已变更或不可用，请刷新")
    if not profile or profile["revision"] != meta.get("profile_revision"):
        raise denied
    url = profile["card_action_url"]
    parsed = urlsplit(url)
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or url not in os.getenv("SYNAPSE_CARD_CALLBACK_URLS", "").split(",")
    ):
        raise denied
    try:
        scope, key = json.loads(
            get_sensitive_value_protector().decrypt(profile["encrypted_secrets"])
        )
        if (
            scope
            != [
                str(ws.tenant_id),
                str(ws.workspace_id),
                profile["profile_code"],
                url,
                profile["auth_mode"],
            ]
            or not isinstance(key, str)
            or len(key) < 32
        ):
            raise denied
    except ValueError, TypeError:
        raise denied from None
    body = json.dumps(
        {
            "tenant_id": str(ws.tenant_id),
            "workspace_id": str(ws.workspace_id),
            "actor_id": str(ws.user_id),
            "external_ref": row["external_ref"],
            "binding_id": str(row["id"]),
            "event_id": action.event_id,
            "inputs": action.inputs,
        },
        separators=(",", ":"),
    ).encode()
    headers = {"Content-Type": "application/json", "Idempotency-Key": str(row["id"])}
    if profile["auth_mode"] == "credential_bearer":
        headers["Authorization"] = "Bearer " + key
    else:
        stamp = str(int(time.time()))
        headers["X-Synapse-Timestamp"] = stamp
        headers["X-Synapse-Signature"] = hmac.new(
            key.encode(), stamp.encode() + b"." + body, hashlib.sha256
        ).hexdigest()
    return url, headers, body, profile["timeout_ms"] / 1000


async def send(session, ws, row, config):
    # Persist the claim before external I/O. A crash leaves an unknown result.
    session.commit()
    url, headers, body, timeout = config
    state = "unknown"
    try:
        async with httpx.AsyncClient(
            timeout=timeout, trust_env=False, follow_redirects=False
        ) as client:
            response = await client.post(url, content=body, headers=headers)
            if response.status_code in (200, 201, 204):
                state = "succeeded"
            elif response.status_code in (400, 401, 403, 404, 422):
                state = "failed"
    except httpx.HTTPError:
        pass
    with channel_scope(session, ws):
        session.execute(
            text("""UPDATE agentscope.runtime_card_bindings SET
        card_context_json=jsonb_set(card_context_json,'{outcome}',to_jsonb(cast(:outcome as text))),updated_at=now()
        WHERE id=:id AND owner_user_id=:actor AND state='done'"""),
            {"outcome": state, "id": row["id"], "actor": ws.user_id},
        )
    session.commit()
    return {"state": state}
