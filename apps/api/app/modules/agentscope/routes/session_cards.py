"""Personal Web views of IM form/detail bindings. Never expose transport credentials."""

import json
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text

from app.modules.agentscope.application.channel_cards import click
from app.modules.agentscope.application.workspace_assembly import scoped
from app.modules.agentscope.domain.channel_contracts import CardClick
from app.modules.agentscope.routes.decisions import SENSITIVE, read, resources
from app.modules.agentscope.routes.dependencies import RequestIdDep
from app.platform.web_api import CurrentWorkspace, SessionDep

router = APIRouter(
    prefix="/ai/sessions",
    tags=["agentscope"],
    dependencies=[read],
    include_in_schema=False,
)


def bound(session, ws, sid, card_id=None):
    resources(session, ws, sid=sid)
    return (
        session.execute(
            text("""
        SELECT b.* FROM agentscope.runtime_card_bindings b
        JOIN agentscope.runtime_channel c ON c.id=b.channel_id
        WHERE b.session_id=:sid AND b.owner_user_id=:user AND c.created_by=:user
        AND b.binding_kind IN ('form','detail') AND c.enabled AND b.channel_revision=c.revision
        AND (cast(:id as uuid) IS NULL OR b.id=:id) ORDER BY b.created_at DESC LIMIT 10
        """),
            {"user": ws.user_id, "sid": sid, "id": card_id},
        )
        .mappings()
        .all()
    )


def view(row):
    context = row["card_context_json"] or {}
    state = row["state"]
    if state == "pending" and row["expires_at"] <= datetime.now(UTC):
        state = "expired"
    if state == "done":
        state = context.get("outcome", "unknown")
    if state not in (
        "succeeded",
        "failed",
        "unknown",
        "pending",
        "expired",
        "superseded",
    ):
        state = "unknown"
    if context.get("version") != 2 or not isinstance(context.get("title", ""), str):
        return None
    result = {
        "id": row["id"],
        "version": 2,
        "kind": row["binding_kind"],
        "state": state,
        "expires": row["expires_at"],
        "title": context.get("title", "业务卡片"),
        "fields": [],
        "inputs": [],
    }
    for field in context.get("fields", [])[:50]:
        result["fields"].append(
            {"label": str(field.get("label", "")), "value": str(field.get("value", ""))}
        )
    for field in context.get("inputs", [])[:32]:
        result["inputs"].append(
            {
                "id": field["id"],
                "label": str(field.get("label", field["id"])),
                "type": field.get("type", "text"),
                "required": bool(field.get("required")),
                "maxLength": min(field.get("maxLength", 500), 4000),
                "options": [
                    {"value": str(o["value"]), "label": str(o.get("label", o["value"]))}
                    for o in field.get("options", [])[:100]
                ],
            }
        )
    if SENSITIVE.search(json.dumps(result, default=str, ensure_ascii=False)):
        return None
    return result


@router.get("/{session_id}/cards")
def cards(session_id: UUID, workspace: CurrentWorkspace, session: SessionDep):
    with scoped(session, workspace):
        return [
            item for row in bound(session, workspace, session_id) if (item := view(row))
        ]


class Submit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int = Field(ge=2, le=2)
    inputs: dict[str, str] = Field(max_length=32)


@router.post("/{session_id}/cards/{card_id}/submit")
async def submit(
    session_id: UUID,
    card_id: UUID,
    body: Submit,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
):
    with scoped(session, workspace):
        rows = bound(session, workspace, session_id, card_id)
        if not rows or rows[0]["binding_kind"] != "form" or not view(rows[0]):
            raise HTTPException(404, "卡片不可用")
        row = rows[0]
        if any(
            len(k) > 64 or len(v) > 4000 for k, v in body.inputs.items()
        ) or SENSITIVE.search(json.dumps(body.inputs, ensure_ascii=False)):
            raise HTTPException(422, "请核对字段长度并移除敏感信息")
        action = CardClick(
            sender=row["recipient_id"],
            chat=row["conversation_id"],
            message=row["card_message_id"],
            event_id="web-" + card_id.hex,
            action="submit",
            version=body.version,
            inputs=body.inputs,
        )
    return await click(
        session,
        workspace,
        row["channel_id"],
        row["channel_revision"],
        action,
        request_id,
    )
