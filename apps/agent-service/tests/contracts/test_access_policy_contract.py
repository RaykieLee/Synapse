"""Contract tests for SynapseWorkspaceReadOnlyPolicy read-only workspace grants."""

from __future__ import annotations

import asyncio
import hashlib
import sys
from pathlib import Path

AGENT_SERVICE_DIR = Path(__file__).resolve().parents[2]
if str(AGENT_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(AGENT_SERVICE_DIR))

from extensions.access_policy import (  # noqa: E402
    ResourceKind,
    ResourcePermission,
    SynapseWorkspaceReadOnlyPolicy,
)
from security.signature import SYNAPSE_CONTEXT, SynapseRequestContext  # noqa: E402

USER_A = hashlib.sha256(b"user-a").hexdigest()
USER_B = hashlib.sha256(b"user-b").hexdigest()
WS_SHARED = hashlib.sha256(b"ws-shared").hexdigest()


class _FakeStorage:
    def __init__(self) -> None:
        self._agents = {
            WS_SHARED: [{"id": "agent-shared-1"}],
            USER_A: [{"id": "agent-personal-a"}],
            USER_B: [{"id": "agent-personal-b"}],
        }
        self._credentials = {
            WS_SHARED: [{"id": "cred-shared-1"}],
            USER_A: [{"id": "cred-personal-a"}],
        }

    async def list_agents(self, user_id: str) -> list[dict[str, str]]:
        return self._agents.get(user_id, [])

    async def list_credentials(self, user_id: str) -> list[dict[str, str]]:
        return self._credentials.get(user_id, [])


def test_list_accessible_fail_closed_without_context() -> None:
    policy = SynapseWorkspaceReadOnlyPolicy()
    refs = asyncio.run(
        policy.list_accessible(USER_A, ResourceKind.AGENT, _FakeStorage())
    )
    assert refs == []


def test_list_accessible_grants_readonly_workspace_agents_and_credentials() -> None:
    policy = SynapseWorkspaceReadOnlyPolicy()
    storage = _FakeStorage()
    ctx = SynapseRequestContext(
        runtime_owner_id=USER_A,
        tenant_id="t1",
        workspace_id="w1",
        workspace_owner_id=WS_SHARED,
        actor_user_id="actor-a",
        request_id="req-1",
        timestamp=1_700_000_000,
    )
    token = SYNAPSE_CONTEXT.set(ctx)
    try:
        agent_refs = asyncio.run(
            policy.list_accessible(USER_A, ResourceKind.AGENT, storage)
        )
        cred_refs = asyncio.run(
            policy.list_accessible(USER_A, ResourceKind.CREDENTIAL, storage)
        )
        kb_refs = asyncio.run(
            policy.list_accessible(USER_A, ResourceKind.KNOWLEDGE_BASE, storage)
        )
        # Cannot spoof another viewer_id outside active request context
        spoof_refs = asyncio.run(
            policy.list_accessible(USER_B, ResourceKind.AGENT, storage)
        )
    finally:
        SYNAPSE_CONTEXT.reset(token)

    assert len(agent_refs) == 1
    assert agent_refs[0].owner_id == WS_SHARED
    assert agent_refs[0].resource_id == "agent-shared-1"
    assert agent_refs[0].permission == ResourcePermission.READ

    assert len(cred_refs) == 1
    assert cred_refs[0].owner_id == WS_SHARED
    assert cred_refs[0].resource_id == "cred-shared-1"
    assert cred_refs[0].permission == ResourcePermission.READ

    assert kb_refs == []
    assert spoof_refs == []


def test_can_edit_only_allows_exact_owner_match() -> None:
    policy = SynapseWorkspaceReadOnlyPolicy()
    storage = _FakeStorage()

    assert asyncio.run(
        policy.can_edit(USER_A, ResourceKind.AGENT, USER_A, "agent-personal-a", storage)
    )
    assert not asyncio.run(
        policy.can_edit(USER_A, ResourceKind.AGENT, WS_SHARED, "agent-shared-1", storage)
    )
    assert not asyncio.run(
        policy.can_edit(USER_A, ResourceKind.AGENT, USER_B, "agent-personal-b", storage)
    )
