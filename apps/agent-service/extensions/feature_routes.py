"""Signed reads of private AgentScope team, reply, and ReMe data."""

import asyncio
import hashlib
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated

from agentscope.app.deps import get_message_bus, get_storage
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel

from security.signature import get_current_synapse_context

from .agent_features import OBS_MAX, memory_cards, memory_vault, observation_key

router = APIRouter(prefix="/synapse/agent-features", include_in_schema=False)
Storage = Annotated[object, Depends(get_storage)]
Bus = Annotated[object, Depends(get_message_bus)]


class MemoryDeleteRequest(BaseModel):
    id: str


class MemoryWriteRequest(BaseModel):
    id: str
    content: str


def private_context():
    context = get_current_synapse_context()
    if (
        context is None
        or context.runtime_owner_id
        != hashlib.sha256(
            f"{context.tenant_id}:{context.workspace_id}:{context.actor_user_id}".encode()
        ).hexdigest()
    ):
        raise HTTPException(403, "Expected a verified private workspace identity")
    return context


async def resolve_root(storage, session_id, agent_id):
    ctx = private_context()
    owner = ctx.runtime_owner_id
    root = await storage.get_session(owner, agent_id, session_id)
    if root is None or root.agent_id != agent_id:
        raise HTTPException(404, "Session not found")
    team = await storage.get_team(owner, root.team_id) if root.team_id else None
    if team and team.session_id != root.id:
        raise HTTPException(404, "Session not found")
    return owner, root, team


@router.get("/sessions/{session_id}/team")
async def team_detail(session_id: str, agent_id: str, storage: Storage, bus: Bus):
    owner, root, team = await resolve_root(storage, session_id, agent_id)
    if team is None:
        return {"root_session_id": root.id, "name": None, "members": []}
    members = []
    for member in team.data.members:
        child = await storage.get_session(owner, member.agent_id, member.session_id)
        if (
            child is None
            or child.agent_id != member.agent_id
            or child.team_id != team.id
        ):
            continue
        agent = await storage.get_agent(member.owner_id, member.agent_id)
        if agent is None:
            continue
        members.append(
            {
                "session_id": member.session_id,
                "name": agent.data.name,
                "role": member.role,
                "running": await bus.session_is_running(member.session_id),
            }
        )
    return {"root_session_id": root.id, "name": team.data.name, "members": members}


@router.get("/sessions/{session_id}/team/{member_id}/messages")
async def team_transcript(
    session_id: str,
    agent_id: str,
    member_id: str,
    storage: Storage,
    before: str | None = Query(None, max_length=128),
):
    owner, _, team = await resolve_root(storage, session_id, agent_id)
    member = (
        next(
            (entry for entry in team.data.members if entry.session_id == member_id),
            None,
        )
        if team
        else None
    )
    child = (
        await storage.get_session(owner, member.agent_id, member_id) if member else None
    )
    if child is None or child.team_id != team.id or child.agent_id != member.agent_id:
        raise HTTPException(404, "Team session not found")
    messages, more = await storage.list_messages(
        owner, member_id, before=before, limit=50
    )
    # Only user-visible text. Never include thinking, hints, prompts, model configs or tool payloads.
    items = []
    for message in messages:
        content = message.get_text_content()
        if message.role in {"user", "assistant"} and content:
            items.append(
                {
                    "id": message.id,
                    "role": message.role,
                    "name": message.name,
                    "text": content[:16000],
                }
            )
    return {"items": items, "before": messages[0].id if messages and more else None}


@router.get("/sessions/{session_id}/observations")
async def session_observations(
    session_id: str, agent_id: str, storage: Storage, bus: Bus
):
    owner, root, _ = await resolve_root(storage, session_id, agent_id)
    entries = await bus.log_read(
        observation_key(owner, root.id), max_count=OBS_MAX + 100
    )
    return {"items": [entry for _, entry in entries[-OBS_MAX:]]}


@router.get("/memory")
async def list_memory(request: Request, q: str = Query("", max_length=120)):
    ctx = private_context()
    root = request.app.state.synapse_reme_root
    if root is None:
        return {"available": False, "items": []}
    if ctx.bot_id and not ctx.bot_memory_enabled:
        return {"available": False, "items": [], "reason": "disabled"}
    return {
        "available": True,
        "items": await asyncio.to_thread(
            memory_cards, memory_vault(root, ctx), q.strip()
        ),
    }


def _card_path(vault: Path, card_id: str) -> Path:
    clean = card_id.strip()
    if not clean or clean.startswith(("/", "\\")) or "\\" in clean:
        raise HTTPException(400, "Invalid memory card id")
    relative = Path(clean)
    if relative.is_absolute() or ".." in relative.parts or len(relative.parts) != 2:
        raise HTTPException(400, "Invalid memory card id")
    if relative.parts[0] not in {"daily", "digest"} or relative.suffix != ".md":
        raise HTTPException(400, "Invalid memory card id")
    base = vault.resolve()
    candidate = (base / relative).resolve()
    if candidate != base / relative or not candidate.is_relative_to(base):
        raise HTTPException(400, "Invalid memory card id")
    return candidate


def _write_card(vault: Path, card_id: str, content: str) -> dict:
    text = content.strip()
    if not text or len(text) > 16000:
        raise HTTPException(400, "Invalid memory card content")
    candidate = _card_path(vault, card_id)
    candidate.parent.mkdir(parents=True, exist_ok=True)
    temporary = candidate.with_name(f".{uuid.uuid4().hex[:10]}.tmp")
    try:
        temporary.write_text(text, encoding="utf-8")
        temporary.replace(candidate)
    finally:
        if temporary.exists():
            temporary.unlink(missing_ok=True)
    return {
        "id": card_id.strip(),
        "text": text,
        "updated_at": datetime.fromtimestamp(
            candidate.stat().st_mtime, UTC
        ).isoformat(),
    }


def _delete_card(vault: Path, card_id: str) -> bool:
    candidate = _card_path(vault, card_id)
    if not candidate.is_file():
        raise HTTPException(404, "Memory card not found")
    candidate.unlink()
    return True


@router.post("/memory")
async def write_memory(request: Request, body: MemoryWriteRequest):
    ctx = private_context()
    root = request.app.state.synapse_reme_root
    if root is None:
        raise HTTPException(404, "ReMe memory is unavailable")
    if ctx.bot_id and not ctx.bot_memory_enabled:
        raise HTTPException(409, "Bot memory is disabled")
    card = await asyncio.to_thread(
        _write_card, memory_vault(root, ctx), body.id, body.content
    )
    return {"available": True, "item": card}


@router.delete("/memory")
async def delete_memory(request: Request, body: MemoryDeleteRequest):
    ctx = private_context()
    root = request.app.state.synapse_reme_root
    if root is None:
        raise HTTPException(404, "ReMe memory is unavailable")
    deleted = await asyncio.to_thread(
        _delete_card, memory_vault(root, ctx), body.id
    )
    return {"deleted": deleted, "id": body.id}
