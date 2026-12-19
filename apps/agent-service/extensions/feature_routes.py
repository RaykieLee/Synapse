"""Signed reads of private AgentScope team, reply, and ReMe data."""

import asyncio
import hashlib
from typing import Annotated

from agentscope.app.deps import get_message_bus, get_storage
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from security.signature import get_current_synapse_context

from .agent_features import OBS_MAX, memory_cards, memory_vault, observation_key

router = APIRouter(prefix="/synapse/agent-features", include_in_schema=False)
Storage = Annotated[object, Depends(get_storage)]
Bus = Annotated[object, Depends(get_message_bus)]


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
    return {
        "available": True,
        "items": await asyncio.to_thread(
            memory_cards, memory_vault(root, ctx), q.strip()
        ),
    }
