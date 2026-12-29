"""Offline AgentScope Bot tests: tenancy, concurrency, lifecycle and channels."""

from __future__ import annotations

import asyncio
import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Barrier
from typing import Any

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import event, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine, select

from app.modules.agentscope.application import channel_delivery
from app.modules.agentscope.application.bot_service import (
    BotService,
    claim_and_dispatch_queued_bot_runs,
    claim_and_run_due_bot_schedules,
)
from app.modules.agentscope.application.credential_service import _encode_bound_key
from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    RuntimeMessageRecord,
    RuntimeRequestContext,
    RuntimeSessionPayload,
    RuntimeSessionResult,
    RuntimeToolExecutionResult,
)
from app.modules.agentscope.domain.channel_contracts import NormalizedEvent
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeValidationError,
    ResourceConflictError,
    ResourceNotFoundError,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.bot_models import (
    RuntimeBot,
    RuntimeBotChannel,
    RuntimeBotConversation,
    RuntimeBotHandoff,
    RuntimeBotItem,
    RuntimeBotItemEvent,
    RuntimeBotItemLink,
    RuntimeBotMemory,
    RuntimeBotMessage,
    RuntimeBotQuestion,
    RuntimeBotRun,
    RuntimeBotSchedule,
    RuntimeBotScheduleEvent,
    RuntimeBotShare,
)
from app.modules.agentscope.infrastructure.persistence.channel_models import (
    RuntimeChannel,
    RuntimeChannelEvent,
    RuntimeChannelRoute,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeCredential,
    RuntimeResource,
    RuntimeToolPolicy,
)
from app.platform.web_api import WorkspaceContext, WorkspaceUnitOfWork


@compiles(JSONB, "sqlite")
def _compile_jsonb_as_json_sqlite(_type: Any, _compiler: Any, **_kw: Any) -> str:
    return "JSON"


@dataclass(frozen=True)
class Seed:
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    agent_id: uuid.UUID
    credential_id: uuid.UUID


def _sqlite_engine(tmp_path: Path | None = None):
    if tmp_path is None:
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
            execution_options={"schema_translate_map": {"agentscope": None}},
        )
    else:
        db_path = tmp_path / f"bot-{uuid.uuid4().hex}.db"
        engine = create_engine(
            f"sqlite:///{db_path}",
            connect_args={"check_same_thread": False, "timeout": 30},
            execution_options={"schema_translate_map": {"agentscope": None}},
        )

    @event.listens_for(engine, "connect")
    def _connect(dbapi_connection: Any, _record: Any) -> None:
        dbapi_connection.create_function(
            "set_config", 3, lambda _key, value, _local: value
        )
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA busy_timeout=30000")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()

    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE workspace ("
                "id CHAR(32) PRIMARY KEY, "
                "tenant_id CHAR(32) NOT NULL, "
                "status VARCHAR(32) NOT NULL DEFAULT 'active', "
                "UNIQUE (id, tenant_id))"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE workspacemembership ("
                "id CHAR(32) PRIMARY KEY, "
                "tenant_id CHAR(32) NOT NULL, "
                "workspace_id CHAR(32) NOT NULL, "
                "user_id CHAR(32) NOT NULL, "
                "role VARCHAR(32) NOT NULL DEFAULT 'member', "
                "status VARCHAR(32) NOT NULL DEFAULT 'active', "
                "joined_at TIMESTAMP, "
                "created_at TIMESTAMP, "
                "updated_at TIMESTAMP, "
                "UNIQUE (workspace_id, user_id))"
            )
        )
    SQLModel.metadata.create_all(
        engine,
        tables=[
            RuntimeCredential.__table__,
            RuntimeResource.__table__,
            RuntimeToolPolicy.__table__,
            RuntimeChannel.__table__,
            RuntimeChannelRoute.__table__,
            RuntimeChannelEvent.__table__,
            RuntimeBot.__table__,
            RuntimeBotConversation.__table__,
            RuntimeBotMessage.__table__,
            RuntimeBotMemory.__table__,
            RuntimeBotItem.__table__,
            RuntimeBotItemEvent.__table__,
            RuntimeBotItemLink.__table__,
            RuntimeBotRun.__table__,
            RuntimeBotQuestion.__table__,
            RuntimeBotSchedule.__table__,
            RuntimeBotChannel.__table__,
            RuntimeBotShare.__table__,
            RuntimeBotHandoff.__table__,
            RuntimeBotScheduleEvent.__table__,
        ],
    )
    return engine


def _seed_workspace(
    engine,
    *,
    tenant_id: uuid.UUID | None = None,
    workspace_id: uuid.UUID | None = None,
    owner_user_id: uuid.UUID | None = None,
) -> Seed:
    tenant_id = tenant_id or uuid.uuid4()
    workspace_id = workspace_id or uuid.uuid4()
    owner_user_id = owner_user_id or uuid.uuid4()
    now = datetime.now(UTC)
    with engine.begin() as conn:
        exists = conn.execute(
            text("SELECT count(*) FROM workspace WHERE id=:id"),
            {"id": workspace_id.hex},
        ).scalar_one()
        if not exists:
            conn.execute(
                text(
                    "INSERT INTO workspace (id, tenant_id, status) "
                    "VALUES (:id, :tenant_id, 'active')"
                ),
                {"id": workspace_id.hex, "tenant_id": tenant_id.hex},
            )
    credential_id = uuid.uuid4()
    agent_id = uuid.uuid4()
    credential = RuntimeCredential(
        id=credential_id,
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        owner_user_id=owner_user_id,
        owner_display_name="Owner",
        scope="workspace",
        name=f"cred-{credential_id.hex[:6]}",
        key_prefix_masked="sk-test",
        encrypted_gateway_key=_encode_bound_key(
            tenant_id=tenant_id,
            workspace_id=workspace_id,
            credential_id=credential_id,
            api_key=f"sk-test-{credential_id.hex}",
        ),
        runtime_owner_id=workspace_owner_id(tenant_id, workspace_id),
        runtime_credential_id=f"cred-rt-{credential_id.hex[:8]}",
        status="active",
        created_at=now,
        updated_at=now,
    )
    agent = RuntimeResource(
        id=agent_id,
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        owner_user_id=owner_user_id,
        owner_display_name="Owner",
        resource_type="agent",
        resource_scope="workspace",
        name="Shared test agent",
        runtime_owner_id=workspace_owner_id(tenant_id, workspace_id),
        runtime_resource_id=f"agent-rt-{agent_id.hex[:8]}",
        status="active",
        config_json={
            "default_model": "test-model",
            "default_credential_id": str(credential_id),
        },
        created_at=now,
        updated_at=now,
    )
    with Session(engine) as session:
        with WorkspaceUnitOfWork(
            session, tenant_id=tenant_id, workspace_id=workspace_id
        ):
            session.add(credential)
            session.add(agent)
            session.commit()
    return Seed(
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        owner_user_id=owner_user_id,
        agent_id=agent_id,
        credential_id=credential_id,
    )


def _ctx(
    seed: Seed, *, user_id: uuid.UUID | None = None, role: str = "member"
) -> WorkspaceContext:
    return WorkspaceContext(
        tenant_id=seed.tenant_id,
        workspace_id=seed.workspace_id,
        workspace_slug="",
        workspace_status="active",
        user_id=user_id or seed.owner_user_id,
        workspace_role=role,
    )


def _uuid(value: Any) -> uuid.UUID:
    return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))


def _session(engine) -> Session:
    return Session(engine)


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _create_bot(
    engine,
    service: BotService,
    seed: Seed,
    *,
    name: str = "Orca Bot",
    user_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    with Session(engine) as session:
        return service.create_bot(
            session,
            workspace=_ctx(seed, user_id=user_id),
            name=name,
            description="Test bot",
            identity="You are a careful operations assistant.",
            agent_id=seed.agent_id,
            credential_id=seed.credential_id,
            model="test-model",
            memory_enabled=True,
            owner_display_name="Owner",
        )


class _FakeRuntime(AgentRuntimePort):
    def __init__(self) -> None:
        self.counter = 0
        self.created_sessions: list[str] = []
        self.prompts: list[str] = []
        self.input_results: dict[tuple[str, str], dict[str, Any]] = {}
        self.messages: dict[str, dict[str, RuntimeMessageRecord]] = {}
        self.session_state: dict[str, str] = {}
        self.external_results: list[dict[str, Any]] = []
        self.interrupts: list[str] = []
        self.memory_writes: list[dict[str, Any]] = []
        self.memory_deletes: list[dict[str, Any]] = []
        self.memory_fail = False
        self.memory_delete_fail = False
        self.bot_contexts: list[tuple[str, bool]] = []

    def _next(self, prefix: str) -> str:
        self.counter += 1
        return f"{prefix}-{self.counter}"

    async def create_session(
        self, ctx: RuntimeRequestContext, payload: RuntimeSessionPayload
    ) -> RuntimeSessionResult:
        session_id = self._next("agent-session")
        self.created_sessions.append(session_id)
        self.messages[session_id] = {}
        self.session_state[session_id] = "idle"
        return RuntimeSessionResult(runtime_session_id=session_id)

    async def get_session_status(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> str:
        return self.session_state.get(runtime_session_id, "idle")

    async def get_session_input_result(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        message_id: str,
        *,
        runtime_agent_id: str,
    ) -> dict[str, Any]:
        return self.input_results.get(
            (runtime_session_id, message_id), {"state": "unknown"}
        )

    async def list_session_messages(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> list[RuntimeMessageRecord]:
        return list(self.messages.get(runtime_session_id, {}).values())

    async def send_message(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        content: str,
        sender_name: str | None = None,
    ) -> dict[str, Any]:
        self.bot_contexts.append(
            (str(ctx.bot_id or ""), ctx.bot_memory_enabled)
        )
        input_id = self._next("input")
        reply_id = self._queue_turn(runtime_session_id, input_id, content)
        return {
            "status": "queued",
            "input_message_id": input_id,
            "reply_id": reply_id,
        }

    async def send_chat_input(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        input_payload: dict[str, Any],
        client_builtin_tools: list[str] | None = None,
    ) -> dict[str, Any]:
        input_id = str(input_payload.get("id") or self._next("input"))
        content = "".join(
            str(block.get("text") or "")
            for block in input_payload.get("content") or []
            if isinstance(block, dict) and block.get("type") == "text"
        )
        reply_id = self._queue_turn(runtime_session_id, input_id, content)
        return {
            "status": "queued",
            "input_message_id": input_id,
            "reply_id": reply_id,
        }

    def _queue_turn(self, runtime_session_id: str, input_id: str, content: str) -> str:
        reply_id = self._next("reply")
        self.prompts.append(content)
        self.input_results[(runtime_session_id, input_id)] = {
            "state": "reply",
            "reply_id": reply_id,
        }
        if "ASK_ME" in content:
            block = {
                "type": "tool_call",
                "id": f"call-{self.counter}",
                "name": "AskUser",
                "state": "submitted",
                "input": json.dumps(
                    {
                        "questions": [
                            {
                                "question": "Which environment?",
                                "header": "Environment",
                                "options": [
                                    {"label": "staging"},
                                    {"label": "prod"},
                                ],
                                "multi_select": False,
                            }
                        ]
                    }
                ),
            }
            self.messages[runtime_session_id][reply_id] = RuntimeMessageRecord(
                id=reply_id,
                role="assistant",
                content=[{"type": "text", "text": "Need a decision."}, block],
                finished_reason=None,
            )
            self.session_state[runtime_session_id] = "awaiting_external_result"
        elif "FAIL_ME" in content:
            self.messages[runtime_session_id][reply_id] = RuntimeMessageRecord(
                id=reply_id,
                role="assistant",
                content=[{"type": "text", "text": "provider error"}],
                finished_reason="error",
            )
            self.session_state[runtime_session_id] = "idle"
        else:
            marker = "## " + "\u5f53\u524d\u7528\u6237\u6d88\u606f"
            tail = content.split(marker)[-1].strip() if marker in content else content
            self.messages[runtime_session_id][reply_id] = RuntimeMessageRecord(
                id=reply_id,
                role="assistant",
                content=[{"type": "text", "text": f"Done: {tail[:400]}"}],
                finished_reason="completed",
            )
            self.session_state[runtime_session_id] = "idle"
        return reply_id

    async def submit_external_execution_result(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        reply_id: str,
        execution_results: list[RuntimeToolExecutionResult],
    ) -> dict[str, Any]:
        self.external_results.append(
            {
                "session_id": runtime_session_id,
                "reply_id": reply_id,
                "results": list(execution_results),
            }
        )
        output = execution_results[0].output if execution_results else "answered"
        self.messages[runtime_session_id][reply_id] = RuntimeMessageRecord(
            id=reply_id,
            role="assistant",
            content=[
                {
                    "type": "text",
                    "text": f"Resumed report: {output}",
                }
            ],
            finished_reason="completed",
        )
        self.session_state[runtime_session_id] = "idle"
        return {"status": "accepted"}

    async def interrupt_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> bool:
        self.interrupts.append(runtime_session_id)
        self.session_state[runtime_session_id] = "idle"
        return True

    async def write_agent_memory_card(
        self,
        ctx: RuntimeRequestContext,
        *,
        card_id: str,
        content: str,
    ) -> dict[str, Any]:
        if self.memory_fail:
            raise RuntimeError("ReMe unavailable")
        self.memory_writes.append(
            {
                "bot_id": ctx.bot_id,
                "memory_enabled": ctx.bot_memory_enabled,
                "card_id": card_id,
                "content": content,
            }
        )
        return {"available": True, "item": {"id": card_id, "text": content}}

    async def delete_agent_memory_card(
        self,
        ctx: RuntimeRequestContext,
        *,
        card_id: str,
    ) -> dict[str, Any] | None:
        self.memory_deletes.append({"bot_id": ctx.bot_id, "card_id": card_id})
        if self.memory_delete_fail:
            raise RuntimeError("ReMe delete unavailable")
        return {"deleted": True, "id": card_id}


def _add_workspace_member(
    engine,
    seed: Seed,
    user_id: uuid.UUID,
    *,
    status: str = "active",
) -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "DELETE FROM workspacemembership "
                "WHERE workspace_id=:workspace_id AND user_id=:user_id"
            ),
            {"workspace_id": seed.workspace_id.hex, "user_id": user_id.hex},
        )
        conn.execute(
            text(
                "INSERT INTO workspacemembership "
                "(id, tenant_id, workspace_id, user_id, role, status) "
                "VALUES (:id, :tenant_id, :workspace_id, :user_id, 'member', :status)"
            ),
            {
                "id": uuid.uuid4().hex,
                "tenant_id": seed.tenant_id.hex,
                "workspace_id": seed.workspace_id.hex,
                "user_id": user_id.hex,
                "status": status,
            },
        )


def _dispatch(
    engine,
    service: BotService,
    seed: Seed,
    *,
    bot_id: uuid.UUID,
    run_id: uuid.UUID,
    user_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    with Session(engine) as session:
        result = asyncio.run(
            service.dispatch_run(
                session,
                workspace=_ctx(seed, user_id=user_id),
                bot_id=bot_id,
                run_id=run_id,
                request_id=f"test-{uuid.uuid4().hex}",
            )
        )
    assert result is not None
    return result


def _create_run(
    engine,
    service: BotService,
    seed: Seed,
    *,
    bot_id: uuid.UUID,
    conversation_id: uuid.UUID,
    content: str,
    item_id: uuid.UUID | None = None,
    source_kind: str | None = None,
    source_id: str | None = None,
    source_label: str | None = None,
    idempotency_key: str | None = None,
    user_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    with Session(engine) as session:
        return service.create_message_run(
            session,
            workspace=_ctx(seed, user_id=user_id),
            bot_id=bot_id,
            conversation_id=conversation_id,
            content=content,
            item_id=item_id,
            source_kind=source_kind,
            source_id=source_id,
            source_label=source_label,
            idempotency_key=idempotency_key,
        )


def test_bot_migration_single_head_models_and_rls_scope() -> None:
    migrations_dir = (
        Path(__file__).resolve().parents[2]
        / "app"
        / "modules"
        / "agentscope"
        / "migrations"
    )
    cfg = Config()
    cfg.set_main_option("script_location", str(migrations_dir))
    script = ScriptDirectory.from_config(cfg)
    assert script.get_heads() == ["agentscope_bot_v2"]
    rev = script.get_revision("agentscope_bot_v1")
    assert rev is not None
    assert rev.down_revision == "agentscope_cards_v1"
    v2 = script.get_revision("agentscope_bot_v2")
    assert v2 is not None
    assert v2.down_revision == "agentscope_bot_v1"
    sources = "\n".join(
        (migrations_dir / "versions" / name).read_text(encoding="utf-8")
        for name in ("agentscope_bot_v1.py", "agentscope_bot_v2.py")
    )
    tables = (
        "runtime_bot",
        "runtime_bot_conversation",
        "runtime_bot_message",
        "runtime_bot_memory",
        "runtime_bot_item",
        "runtime_bot_item_event",
        "runtime_bot_item_link",
        "runtime_bot_run",
        "runtime_bot_question",
        "runtime_bot_schedule",
        "runtime_bot_channel",
        "runtime_bot_share",
        "runtime_bot_handoff",
        "runtime_bot_schedule_event",
    )
    for table in tables:
        assert f'"{table}"' in sources
    assert "ENABLE ROW LEVEL SECURITY" in sources
    assert "FORCE ROW LEVEL SECURITY" in sources
    assert "uq_runtime_bot_home" in sources
    assert "uq_runtime_bot_run_idempotency" in sources
    for scope_constraint in (
        "uq_runtime_bot_scope",
        "uq_runtime_bot_conversation_scope",
        "uq_runtime_bot_item_scope",
        "uq_runtime_bot_schedule_scope",
    ):
        assert scope_constraint in sources
    constraints = {
        constraint.name for constraint in RuntimeBotConversation.__table__.constraints
    }
    assert "uq_runtime_bot_home" in constraints
    assert "uq_runtime_bot_conversation_scope" in constraints
    assert (
        "uq_runtime_bot_scope"
        in {constraint.name for constraint in RuntimeBot.__table__.constraints}
    )
    assert (
        "uq_runtime_bot_item_scope"
        in {constraint.name for constraint in RuntimeBotItem.__table__.constraints}
    )
    assert RuntimeBotConversation.__table__.schema == "agentscope"


def test_concurrent_home_ensure_creates_exactly_one_home(tmp_path: Path) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    service = BotService()
    bot = _create_bot(engine, service, seed)
    bot_id = _uuid(bot["id"])
    barrier = Barrier(4)

    def call(_index: int) -> str:
        with Session(engine) as session:
            barrier.wait()
            return service.ensure_home(
                session, workspace=_ctx(seed), bot_id=bot_id
            )["id"]

    with ThreadPoolExecutor(max_workers=4) as pool:
        ids = list(pool.map(call, range(4)))
    assert len(set(ids)) == 1
    with Session(engine) as session:
        count = session.exec(
            select(func.count()).select_from(RuntimeBotConversation).where(
                RuntimeBotConversation.bot_id == bot_id,
                RuntimeBotConversation.home_key == "home",
            )
        ).one()
        assert count == 1


def test_private_memory_cross_conversation_not_cross_owner_or_workspace(tmp_path: Path) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    other_user = uuid.uuid4()
    service = BotService(runtime=_FakeRuntime())
    bot = _create_bot(engine, service, seed, name="Memory Bot")
    other_bot = _create_bot(
        engine, service, seed, name="Other Bot", user_id=other_user
    )
    bot_id = _uuid(bot["id"])
    other_bot_id = _uuid(other_bot["id"])
    with Session(engine) as session:
        service.add_memory(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            content="Remember project phoenix launch on Friday",
            source_kind="home",
            source_id=None,
            source_label="Home",
        )
        home = service.ensure_home(session, workspace=_ctx(seed), bot_id=bot_id)
        side = service.create_conversation(
            session, workspace=_ctx(seed), bot_id=bot_id, title="Side work"
        )
    for conv in (home, side):
        run = _create_run(
            engine,
            service,
            seed,
            bot_id=bot_id,
            conversation_id=_uuid(conv["id"]),
            content="Say hello",
        )
        assert (
            _dispatch(
                engine, service, seed, bot_id=bot_id, run_id=_uuid(run["id"])
            )["status"]
            == "completed"
        )
    assert len(service._runtime.prompts) == 2
    assert all(
        "Remember project phoenix launch on Friday" in prompt
        for prompt in service._runtime.prompts
    )

    with Session(engine) as session:
        other_home = service.ensure_home(
            session, workspace=_ctx(seed, user_id=other_user), bot_id=other_bot_id
        )
    other_run = _create_run(
        engine,
        service,
        seed,
        bot_id=other_bot_id,
        conversation_id=_uuid(other_home["id"]),
        content="Say hello",
        user_id=other_user,
    )
    assert (
        _dispatch(
            engine,
            service,
            seed,
            bot_id=other_bot_id,
            run_id=_uuid(other_run["id"]),
            user_id=other_user,
        )["status"]
        == "completed"
    )
    assert "Remember project phoenix launch on Friday" not in service._runtime.prompts[-1]

    with Session(engine) as session:
        assert (
            service.list_memory(
                session, workspace=_ctx(seed, user_id=other_user), bot_id=other_bot_id
            )
            == []
        )
        with pytest.raises(ResourceNotFoundError):
            service.read_bot(
                session, workspace=_ctx(seed, user_id=other_user), bot_id=bot_id
            )

    other_seed = _seed_workspace(engine)
    service2 = BotService(runtime=_FakeRuntime())
    cross_ws_bot = _create_bot(engine, service2, other_seed, name="Cross WS")
    with Session(engine) as session:
        assert (
            service2.list_memory(
                session,
                workspace=_ctx(other_seed),
                bot_id=_uuid(cross_ws_bot["id"]),
            )
            == []
        )
        with pytest.raises(ResourceNotFoundError):
            service2.read_bot(
                session, workspace=_ctx(other_seed), bot_id=bot_id
            )


def test_duplicate_answer_after_refresh_resumes_once_and_recovers(tmp_path: Path) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(engine, service, seed)
    bot_id = _uuid(bot["id"])
    with Session(engine) as session:
        home = service.ensure_home(session, workspace=_ctx(seed), bot_id=bot_id)
        item = service.create_item(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            title="Deploy release",
            description="Ask for environment first",
            done_means="Deployment is verified by the owner",
            status="planned",
            conversation_id=_uuid(home["id"]),
            source_kind="home",
            source_id=None,
        )
    run = _create_run(
        engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(home["id"]),
        content="ASK_ME which environment to deploy",
        item_id=_uuid(item["id"]),
    )
    waiting = _dispatch(
        engine, service, seed, bot_id=bot_id, run_id=_uuid(run["id"])
    )
    assert waiting["status"] == "waiting"
    with Session(engine) as session:
        questions = service.list_questions(
            session, workspace=_ctx(seed), bot_id=bot_id, item_id=_uuid(item["id"])
        )
        assert len(questions) == 1
        question = questions[0]
        assert question["status"] == "open"
        row = session.exec(
            select(RuntimeBotQuestion).where(
                RuntimeBotQuestion.id == _uuid(question["id"])
            )
        ).one()
        assert row.reply_id and row.tool_call_id
        assert service.get_item(
            session, workspace=_ctx(seed), bot_id=bot_id, item_id=_uuid(item["id"])
        )["status"] == "needs_you"
    barrier = Barrier(2)
    answers = [
        {"question": "Which environment?", "selected": ["staging"], "other": None}
    ]

    def answer_once(_index: int) -> dict[str, Any]:
        with Session(engine) as session:
            barrier.wait()
            return service.answer_question(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                item_id=_uuid(item["id"]),
                question_id=_uuid(question["id"]),
                answers=answers,
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(answer_once, range(2)))
    assert sorted(result["dispatched"] for result in results) == [False, True]
    assert len({result["resume_run_id"] for result in results}) == 1
    resume_run_id = results[0]["resume_run_id"]
    with Session(engine) as session:
        count = session.exec(
            select(func.count())
            .select_from(RuntimeBotRun)
            .where(
                RuntimeBotRun.parent_run_id == _uuid(run["id"]),
                RuntimeBotRun.trigger_kind == "answer",
            )
        ).one()
        assert count == 1
        duplicate = service.answer_question(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            item_id=_uuid(item["id"]),
            question_id=_uuid(question["id"]),
            answers=answers,
        )
        assert duplicate["dispatched"] is False
        assert duplicate["resume_run_id"] == resume_run_id
    resumed = _dispatch(
        engine,
        service,
        seed,
        bot_id=bot_id,
        run_id=_uuid(resume_run_id),
    )
    assert resumed["status"] == "completed"
    assert resumed["trigger_kind"] == "answer"
    assert len(runtime.external_results) == 1
    with Session(engine) as session:
        current_item = service.get_item(
            session, workspace=_ctx(seed), bot_id=bot_id, item_id=_uuid(item["id"])
        )
        assert current_item["status"] == "working"
        assert current_item["acceptance_status"] == "pending"
        closed = service.close_item(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            item_id=_uuid(item["id"]),
            target="done",
            note="Work delivered",
        )
        assert closed["status"] == "done"
        assert closed["acceptance_status"] == "pending"
        accepted = service.accept_item(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            item_id=_uuid(item["id"]),
            passed=True,
            note="Business result verified",
        )
        assert accepted["status"] == "done"
        assert accepted["acceptance_status"] == "passed"
        assert accepted["done_means"] == "Deployment is verified by the owner"
        assert len(accepted["events"]) >= 5


def test_retry_rejects_old_reports_and_cancel_rejects_late_reports(tmp_path: Path) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(engine, service, seed)
    bot_id = _uuid(bot["id"])
    with Session(engine) as session:
        home = service.ensure_home(session, workspace=_ctx(seed), bot_id=bot_id)
    original = _create_run(
        engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(home["id"]),
        content="FAIL_ME first attempt",
    )
    original_id = _uuid(original["id"])
    with Session(engine) as session:
        claimed = service._claim_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=original_id
        )
        assert claimed is not None
        old_lease = claimed[2].lease_token
        service.report_run(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            run_id=original_id,
            attempt=1,
            lease_token=old_lease,
            outcome="failed",
            report="",
            error="first attempt failed",
            question=None,
        )
        retried = service.retry_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=original_id
        )
        same_retry = service.retry_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=original_id
        )
        assert retried["id"] == same_retry["id"]
        assert retried["attempt"] == 2
        with pytest.raises(ResourceConflictError) as stale:
            service.report_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=original_id,
                attempt=1,
                lease_token=old_lease,
                outcome="completed",
                report="stale report must not win",
                error=None,
                question=None,
            )
        assert stale.value.code == "STALE_REPORT"
        retry_id = _uuid(retried["id"])
        claimed_retry = service._claim_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=retry_id
        )
        assert claimed_retry is not None
        retry_lease = claimed_retry[2].lease_token
        with pytest.raises(ResourceConflictError) as stale_lease:
            service.report_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=retry_id,
                attempt=2,
                lease_token="wrong-lease",
                outcome="completed",
                report="stale lease must not win",
                error=None,
                question=None,
            )
        assert stale_lease.value.code == "STALE_LEASE"
        finished = service.report_run(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            run_id=retry_id,
            attempt=2,
            lease_token=retry_lease,
            outcome="completed",
            report="fresh attempt report",
            error=None,
            question=None,
        )
        assert finished["report"] == "fresh attempt report"
        assert finished["status"] == "completed"

    canceled_run = _create_run(
        engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(home["id"]),
        content="Work to cancel",
    )
    canceled_id = _uuid(canceled_run["id"])
    with Session(engine) as session:
        claimed_cancel = service._claim_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=canceled_id
        )
        assert claimed_cancel is not None
        late_lease = claimed_cancel[2].lease_token
        canceled = asyncio.run(
            service.cancel_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=canceled_id,
                request_id="cancel-test",
            )
        )
        assert canceled["status"] == "canceled"
        with pytest.raises(ResourceConflictError) as late:
            service.report_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=canceled_id,
                attempt=canceled_run["attempt"],
                lease_token=late_lease,
                outcome="completed",
                report="late report after cancel",
                error=None,
                question=None,
            )
        assert late.value.code == "STALE_REPORT"
        still_canceled = service.read_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=canceled_id
        )
        assert still_canceled["status"] == "canceled"
        assert still_canceled["report"] == ""
        retried_cancel = service.retry_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=canceled_id
        )
        assert retried_cancel["attempt"] == 2
        assert _uuid(retried_cancel["parent_run_id"]) == canceled_id


def test_schedule_due_execution_source_and_no_duplicate_dispatch(tmp_path: Path) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(engine, service, seed)
    bot_id = _uuid(bot["id"])
    with Session(engine) as session:
        schedule = service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="Daily summary",
            prompt="Summarize today's work",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
        )
        schedule_id = _uuid(schedule["id"])
        row = session.get(RuntimeBotSchedule, schedule_id)
        assert row is not None
        row.next_run_at = datetime.now(UTC) - timedelta(minutes=5)
        session.add(row)
        session.commit()
    due_now = datetime.now(UTC)
    with Session(engine) as session:
        results = asyncio.run(
            claim_and_run_due_bot_schedules(
                session,
                seed.tenant_id,
                runtime=runtime,
                gateway=None,
                worker_id="bot-test-worker",
                now=due_now,
                workspace_ids=[seed.workspace_id],
                permission_checker=lambda *args, **kwargs: True,
            )
        )
    assert len(results) == 1
    assert results[0]["status"] == "completed"
    assert results[0]["trigger_kind"] == "schedule"
    assert results[0]["source_kind"] == "schedule"
    assert results[0]["source_id"] == str(schedule_id)
    assert results[0]["source_label"] == "Daily summary"
    assert results[0]["idempotency_key"].startswith(f"schedule:{schedule_id}:")
    with Session(engine) as session:
        row = session.get(RuntimeBotSchedule, schedule_id)
        assert row is not None
        assert row.last_run_status == "completed"
        assert row.last_run_id == _uuid(results[0]["id"])
        assert _as_utc(row.next_run_at) > due_now
        run_count = session.exec(
            select(func.count()).select_from(RuntimeBotRun).where(
                RuntimeBotRun.bot_id == bot_id
            )
        ).one()
        assert run_count == 1
    with Session(engine) as session:
        duplicate = asyncio.run(
            claim_and_run_due_bot_schedules(
                session,
                seed.tenant_id,
                runtime=runtime,
                gateway=None,
                worker_id="bot-test-worker-2",
                now=due_now + timedelta(seconds=1),
                workspace_ids=[seed.workspace_id],
                permission_checker=lambda *args, **kwargs: True,
            )
        )
    assert duplicate == []


def test_paused_bot_rejects_new_work_and_workers_skip_until_resumed(
    tmp_path: Path,
) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(engine, service, seed)
    bot_id = _uuid(bot["id"])
    with Session(engine) as session:
        home = service.ensure_home(session, workspace=_ctx(seed), bot_id=bot_id)
        item = service.create_item(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            title="Paused decision",
            description="Waiting work must not answer while paused",
            done_means="Owner confirms the paused work resumes",
            status="planned",
            conversation_id=_uuid(home["id"]),
            source_kind="home",
            source_id=None,
        )
        retry_conversation = service.create_conversation(
            session, workspace=_ctx(seed), bot_id=bot_id, title="Retry"
        )
        queue_conversation = service.create_conversation(
            session, workspace=_ctx(seed), bot_id=bot_id, title="Queued"
        )
        schedule = service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="Paused schedule",
            prompt="Run after resume",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
        )
        schedule_id = _uuid(schedule["id"])
        schedule_row = session.get(RuntimeBotSchedule, schedule_id)
        assert schedule_row is not None
        schedule_row.next_run_at = datetime.now(UTC) - timedelta(minutes=5)
        session.add(schedule_row)
        session.commit()
    waiting_run = _create_run(
        engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(home["id"]),
        content="ASK_ME whether to continue",
        item_id=_uuid(item["id"]),
    )
    waiting = _dispatch(
        engine, service, seed, bot_id=bot_id, run_id=_uuid(waiting_run["id"])
    )
    assert waiting["status"] == "waiting"
    with Session(engine) as session:
        question = service.list_questions(
            session, workspace=_ctx(seed), bot_id=bot_id, item_id=_uuid(item["id"])
        )[0]
        question_id = _uuid(question["id"])
    failed_run = _create_run(
        engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(retry_conversation["id"]),
        content="Retry me after resume",
    )
    failed_run_id = _uuid(failed_run["id"])
    with Session(engine) as session:
        claimed_fail = service._claim_run(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            run_id=failed_run_id,
        )
        assert claimed_fail is not None
        service.report_run(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            run_id=failed_run_id,
            attempt=1,
            lease_token=claimed_fail[2].lease_token,
            outcome="failed",
            report="",
            error="failed before pause",
            question=None,
        )
    queued_run = _create_run(
        engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(queue_conversation["id"]),
        content="Queued work",
    )
    queued_run_id = _uuid(queued_run["id"])
    with Session(engine) as session:
        paused = service.update_bot(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name=None,
            description=None,
            identity=None,
            agent_id=None,
            credential_id=None,
            model=None,
            fields_set={"paused"},
            memory_enabled=None,
            paused=True,
        )
        assert paused["paused"] is True

    answers = [
        {"question": "Which environment?", "selected": ["staging"], "other": None}
    ]
    with Session(engine) as session:
        with pytest.raises(ResourceConflictError) as paused_message:
            service.create_message_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                conversation_id=_uuid(queue_conversation["id"]),
                content="Not allowed while paused",
                item_id=None,
                source_kind="manual",
                source_id=None,
                source_label=None,
                idempotency_key="paused-message",
            )
        assert paused_message.value.code == "BOT_PAUSED"
        with pytest.raises(ResourceConflictError) as paused_retry:
            service.retry_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=failed_run_id,
            )
        assert paused_retry.value.code == "BOT_PAUSED"
        with pytest.raises(ResourceConflictError) as paused_answer:
            service.answer_question(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                item_id=_uuid(item["id"]),
                question_id=question_id,
                answers=answers,
            )
        assert paused_answer.value.code == "BOT_PAUSED"
        with pytest.raises(ResourceConflictError) as paused_schedule:
            service.create_schedule_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                schedule_id=schedule_id,
                manual=True,
            )
        assert paused_schedule.value.code == "BOT_PAUSED"
        assert (
            service._claim_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=queued_run_id,
            )
            is None
        )
    with Session(engine) as session:
        due_results = asyncio.run(
            claim_and_run_due_bot_schedules(
                session,
                seed.tenant_id,
                runtime=runtime,
                gateway=None,
                worker_id="paused-schedule-worker",
                workspace_ids=[seed.workspace_id],
                permission_checker=lambda *args, **kwargs: True,
            )
        )
        queued_results = asyncio.run(
            claim_and_dispatch_queued_bot_runs(
                session,
                seed.tenant_id,
                runtime=runtime,
                gateway=None,
                worker_id="paused-run-worker",
                workspace_ids=[seed.workspace_id],
                permission_checker=lambda *args, **kwargs: True,
            )
        )
        assert due_results == []
        assert queued_results == []
        queued_row = session.get(RuntimeBotRun, queued_run_id)
        assert queued_row is not None
        assert queued_row.status == "queued"
        open_question = session.get(RuntimeBotQuestion, question_id)
        assert open_question is not None
        assert open_question.status == "open"

    with Session(engine) as session:
        resumed = service.update_bot(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name=None,
            description=None,
            identity=None,
            agent_id=None,
            credential_id=None,
            model=None,
            fields_set={"paused"},
            memory_enabled=None,
            paused=False,
        )
        assert resumed["paused"] is False
        answered = service.answer_question(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            item_id=_uuid(item["id"]),
            question_id=question_id,
            answers=answers,
        )
        assert answered["dispatched"] is True
        retried = service.retry_run(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            run_id=failed_run_id,
        )
        assert retried["attempt"] == 2
    with Session(engine) as session:
        queued_results = asyncio.run(
            claim_and_dispatch_queued_bot_runs(
                session,
                seed.tenant_id,
                runtime=runtime,
                gateway=None,
                worker_id="resumed-run-worker",
                workspace_ids=[seed.workspace_id],
                permission_checker=lambda *args, **kwargs: True,
            )
        )
        assert len(queued_results) == 3
        for run_id in (
            queued_run_id,
            _uuid(answered["resume_run_id"]),
            _uuid(retried["id"]),
        ):
            row = session.get(RuntimeBotRun, run_id)
            assert row is not None
            assert row.status == "completed"
        due_results = asyncio.run(
            claim_and_run_due_bot_schedules(
                session,
                seed.tenant_id,
                runtime=runtime,
                gateway=None,
                worker_id="resumed-schedule-worker",
                workspace_ids=[seed.workspace_id],
                permission_checker=lambda *args, **kwargs: True,
            )
        )
        assert len(due_results) == 1
        assert due_results[0]["trigger_kind"] == "schedule"
        assert due_results[0]["source_kind"] == "schedule"
        assert due_results[0]["source_id"] == str(schedule_id)
        assert due_results[0]["status"] == "completed"


def test_cross_workspace_and_cross_owner_question_access_rejected(
    tmp_path: Path,
) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    other_workspace = _seed_workspace(engine, owner_user_id=seed.owner_user_id)
    other_user = uuid.uuid4()
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(engine, service, seed)
    bot_id = _uuid(bot["id"])
    with Session(engine) as session:
        home = service.ensure_home(session, workspace=_ctx(seed), bot_id=bot_id)
        item = service.create_item(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            title="Scoped decision",
            description="Question access must never cross scope",
            done_means=None,
            status="planned",
            conversation_id=_uuid(home["id"]),
            source_kind="home",
            source_id=None,
        )
        service.add_memory(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            content="Private owner memory",
            source_kind="home",
            source_id=None,
            source_label="Home",
        )
        schedule = service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="Scoped schedule",
            prompt="Scoped prompt",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
        )
        schedule_id = _uuid(schedule["id"])
    waiting_run = _create_run(
        engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(home["id"]),
        content="ASK_ME private question",
        item_id=_uuid(item["id"]),
    )
    run_id = _uuid(waiting_run["id"])
    waiting = _dispatch(engine, service, seed, bot_id=bot_id, run_id=run_id)
    assert waiting["status"] == "waiting"
    with Session(engine) as session:
        question_id = _uuid(
            service.list_questions(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                item_id=_uuid(item["id"]),
            )[0]["id"]
        )
    answers = [
        {"question": "Which environment?", "selected": ["staging"], "other": None}
    ]

    with Session(engine) as session:
        other_owner_ctx = _ctx(seed, user_id=other_user)
        cross_workspace_ctx = _ctx(
            other_workspace, user_id=seed.owner_user_id
        )
        assert service.list_bots(session, workspace=cross_workspace_ctx) == []
        for workspace in (other_owner_ctx, cross_workspace_ctx):
            with pytest.raises(ResourceNotFoundError):
                service.read_bot(session, workspace=workspace, bot_id=bot_id)
            with pytest.raises(ResourceNotFoundError):
                service.list_memory(session, workspace=workspace, bot_id=bot_id)
            with pytest.raises(ResourceNotFoundError):
                service.list_questions(session, workspace=workspace, bot_id=bot_id)
            with pytest.raises(ResourceNotFoundError):
                service.list_items(
                    session, workspace=workspace, bot_id=bot_id, status=None
                )
            with pytest.raises(ResourceNotFoundError):
                service.list_runs(
                    session,
                    workspace=workspace,
                    bot_id=bot_id,
                    item_id=None,
                    conversation_id=None,
                    status=None,
                )
            with pytest.raises(ResourceNotFoundError):
                service.list_schedules(session, workspace=workspace, bot_id=bot_id)
            with pytest.raises(ResourceNotFoundError):
                service.list_channels(session, workspace=workspace, bot_id=bot_id)
            with pytest.raises(ResourceNotFoundError):
                service.read_question(
                    session,
                    workspace=workspace,
                    bot_id=bot_id,
                    item_id=_uuid(item["id"]),
                    question_id=question_id,
                )
            with pytest.raises(ResourceNotFoundError):
                service.answer_question(
                    session,
                    workspace=workspace,
                    bot_id=bot_id,
                    item_id=_uuid(item["id"]),
                    question_id=question_id,
                    answers=answers,
                )
            with pytest.raises(ResourceNotFoundError):
                service.create_message_run(
                    session,
                    workspace=workspace,
                    bot_id=bot_id,
                    conversation_id=_uuid(home["id"]),
                    content="Cross-scope message",
                    item_id=None,
                    source_kind="manual",
                    source_id=None,
                    source_label=None,
                    idempotency_key=None,
                )
            with pytest.raises(ResourceNotFoundError):
                service.retry_run(
                    session,
                    workspace=workspace,
                    bot_id=bot_id,
                    run_id=run_id,
                )
            with pytest.raises(ResourceNotFoundError):
                service.create_schedule_run(
                    session,
                    workspace=workspace,
                    bot_id=bot_id,
                    schedule_id=schedule_id,
                    manual=True,
                )
    with Session(engine) as session:
        current_question = session.get(RuntimeBotQuestion, question_id)
        current_run = session.get(RuntimeBotRun, run_id)
        assert current_question is not None
        assert current_question.status == "open"
        assert current_run is not None
        assert current_run.status == "waiting"


def test_concurrent_due_schedule_workers_dispatch_once(tmp_path: Path) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(engine, service, seed)
    bot_id = _uuid(bot["id"])
    with Session(engine) as session:
        schedule = service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="Concurrent schedule",
            prompt="Only one dispatch",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
        )
        schedule_id = _uuid(schedule["id"])
        row = session.get(RuntimeBotSchedule, schedule_id)
        assert row is not None
        row.next_run_at = datetime.now(UTC) - timedelta(minutes=5)
        session.add(row)
        session.commit()
    due_now = datetime.now(UTC)
    barrier = Barrier(2)

    def worker(index: int) -> list[dict[str, Any]]:
        with Session(engine) as session:
            barrier.wait()
            return asyncio.run(
                claim_and_run_due_bot_schedules(
                    session,
                    seed.tenant_id,
                    runtime=runtime,
                    gateway=None,
                    worker_id=f"concurrent-schedule-{index}",
                    now=due_now,
                    workspace_ids=[seed.workspace_id],
                    permission_checker=lambda *args, **kwargs: True,
                )
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        combined = [item for result in pool.map(worker, range(2)) for item in result]
    assert len(combined) == 1
    assert combined[0]["status"] == "completed"
    assert combined[0]["trigger_kind"] == "schedule"
    assert combined[0]["source_id"] == str(schedule_id)
    with Session(engine) as session:
        count = session.exec(
            select(func.count()).select_from(RuntimeBotRun).where(
                RuntimeBotRun.bot_id == bot_id,
                RuntimeBotRun.trigger_kind == "schedule",
            )
        ).one()
        assert count == 1


def test_channel_binding_claim_and_source_association(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(
        channel_delivery,
        "workspace_actor_has_module_access",
        lambda *args, **kwargs: True,
    )
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(engine, service, seed)
    bot_id = _uuid(bot["id"])
    other_user = uuid.uuid4()
    other_bot = _create_bot(
        engine, service, seed, name="Other user bot", user_id=other_user
    )
    channel_id = uuid.uuid4()
    with Session(engine) as session:
        with WorkspaceUnitOfWork(
            session, tenant_id=seed.tenant_id, workspace_id=seed.workspace_id
        ):
            session.add(
                RuntimeChannel(
                    id=channel_id,
                    tenant_id=seed.tenant_id,
                    workspace_id=seed.workspace_id,
                    platform="feishu",
                    transport_mode="webhook",
                    name="Ops Feishu",
                    credentials="{}",
                    configured_fields="[]",
                    default_agent_id=seed.agent_id,
                    session_strategy="chat",
                    mention_required=False,
                    enabled=True,
                    created_by=seed.owner_user_id,
                    config_json={},
                )
            )
            session.commit()
    with Session(engine) as session:
        with pytest.raises(ResourceNotFoundError):
            service.bind_channel(
                session,
                workspace=_ctx(seed, user_id=other_user),
                bot_id=_uuid(other_bot["id"]),
                channel_id=channel_id,
                source_label="Ops",
            )
    with Session(engine) as session:
        binding = service.bind_channel(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            channel_id=channel_id,
            source_label="Ops Feishu",
        )
        assert _uuid(binding["channel_id"]) == channel_id
    event = NormalizedEvent(
        message_id="ext-msg-1",
        chat_id="chat-1",
        sender_id="sender-1",
        text="Check the nightly build",
    )
    with Session(engine) as session:
        pending = channel_delivery.claim(
            session, _ctx(seed), channel_id, 1, event
        )
        assert pending is not None
        assert pending.bot_id == bot_id
        assert pending.agent_id == seed.agent_id
        assert pending.session_key
        assert pending.prior_session is None
    reply, session_id = asyncio.run(
        channel_delivery._bot_reply(
            engine,
            _ctx(seed),
            pending,
            event,
            runtime,
            None,
            "channel-request",
        )
    )
    assert "Done:" in reply
    assert session_id is not None
    with Session(engine) as session:
        with WorkspaceUnitOfWork(
            session, tenant_id=seed.tenant_id, workspace_id=seed.workspace_id
        ):
            conversation = session.exec(
                select(RuntimeBotConversation).where(
                    RuntimeBotConversation.external_channel_id == channel_id
                )
            ).one()
            run = session.exec(
                select(RuntimeBotRun).where(RuntimeBotRun.bot_id == bot_id)
            ).one()
            assert conversation.kind == "channel"
            assert conversation.external_chat_id == pending.session_key
            assert conversation.session_id is not None
            assert run.source_kind == "channel"
            assert run.source_id == str(channel_id)
            assert run.source_label == "Ops Feishu"
    with Session(engine) as session:
        duplicate = channel_delivery.claim(
            session, _ctx(seed), channel_id, 1, event
        )
        assert duplicate is None


def test_shared_bot_isolated_home_memory_and_revoked_membership(
    tmp_path: Path,
) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    member = uuid.uuid4()
    _add_workspace_member(engine, seed, member)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(engine, service, seed, name="Shared Ops")
    bot_id = _uuid(bot["id"])
    with Session(engine) as session:
        share = service.create_share(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            shared_user_id=member,
        )
        assert share["status"] == "active"
        shared_view = service.read_bot(
            session, workspace=_ctx(seed, user_id=member), bot_id=bot_id
        )
        assert shared_view["access_role"] == "shared"
        assert shared_view["owner_user_id"] == seed.owner_user_id
        assert shared_view["credential_id"] is None
        with pytest.raises(ResourceNotFoundError):
            service.update_bot(
                session,
                workspace=_ctx(seed, user_id=member),
                bot_id=bot_id,
                name="Hijack",
                description=None,
                identity=None,
                agent_id=None,
                credential_id=None,
                model=None,
                fields_set={"name"},
                memory_enabled=None,
                paused=None,
            )

    owner_home = None
    member_home = None
    with Session(engine) as session:
        owner_home = service.ensure_home(
            session, workspace=_ctx(seed), bot_id=bot_id
        )
        member_home = service.ensure_home(
            session, workspace=_ctx(seed, user_id=member), bot_id=bot_id
        )
    assert owner_home["id"] != member_home["id"]
    with Session(engine) as session:
        service.add_memory(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            content="owner private launch plan",
            source_kind="manual",
            source_id=None,
            source_label="Home",
        )
        service.add_memory(
            session,
            workspace=_ctx(seed, user_id=member),
            bot_id=bot_id,
            content="member private travel plan",
            source_kind="manual",
            source_id=None,
            source_label="Home",
        )
        owner_item = service.create_item(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            title="Owner item",
            description="Owner only",
            done_means=None,
            status="planned",
            conversation_id=_uuid(owner_home["id"]),
            source_kind="home",
            source_id=None,
        )
        member_item = service.create_item(
            session,
            workspace=_ctx(seed, user_id=member),
            bot_id=bot_id,
            title="Member item",
            description="Member only",
            done_means=None,
            status="planned",
            conversation_id=_uuid(member_home["id"]),
            source_kind="home",
            source_id=None,
        )
        assert owner_item["id"] != member_item["id"]
        owner_memories = service.list_memory(
            session, workspace=_ctx(seed), bot_id=bot_id
        )
        member_memories = service.list_memory(
            session, workspace=_ctx(seed, user_id=member), bot_id=bot_id
        )
        assert [row["content"] for row in owner_memories] == [
            "owner private launch plan"
        ]
        assert [row["content"] for row in member_memories] == [
            "member private travel plan"
        ]
        assert [
            row["title"]
            for row in service.list_items(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                status=None,
            )
        ] == ["Owner item"]
        assert [
            row["title"]
            for row in service.list_items(
                session,
                workspace=_ctx(seed, user_id=member),
                bot_id=bot_id,
                status=None,
            )
        ] == ["Member item"]
        assert [
            row["id"]
            for row in service.list_conversations(
                session, workspace=_ctx(seed), bot_id=bot_id
            )
        ] == [owner_home["id"]]
        assert [
            row["id"]
            for row in service.list_conversations(
                session, workspace=_ctx(seed, user_id=member), bot_id=bot_id
            )
        ] == [member_home["id"]]

    owner_run = _create_run(
        engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(owner_home["id"]),
        content="Owner plans",
    )
    member_run = _create_run(
        engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(member_home["id"]),
        content="Member plans",
        user_id=member,
    )
    owner_finished = _dispatch(
        engine,
        service,
        seed,
        bot_id=bot_id,
        run_id=_uuid(owner_run["id"]),
    )
    member_finished = _dispatch(
        engine,
        service,
        seed,
        bot_id=bot_id,
        run_id=_uuid(member_run["id"]),
        user_id=member,
    )
    assert owner_finished["status"] == "completed"
    assert member_finished["status"] == "completed"
    owner_prompt = next(
        prompt for prompt in runtime.prompts if "Owner plans" in prompt
    )
    member_prompt = next(
        prompt for prompt in runtime.prompts if "Member plans" in prompt
    )
    assert "owner private launch plan" in owner_prompt
    assert "member private travel plan" not in owner_prompt
    assert "member private travel plan" in member_prompt
    assert "owner private launch plan" not in member_prompt

    with Session(engine) as session:
        owner_runs = service.list_runs(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            item_id=None,
            conversation_id=None,
            status=None,
        )
        member_runs = service.list_runs(
            session,
            workspace=_ctx(seed, user_id=member),
            bot_id=bot_id,
            item_id=None,
            conversation_id=None,
            status=None,
        )
        assert [row["id"] for row in owner_runs] == [owner_run["id"]]
        assert [row["id"] for row in member_runs] == [member_run["id"]]

    with Session(engine) as session:
        with WorkspaceUnitOfWork(
            session, tenant_id=seed.tenant_id, workspace_id=seed.workspace_id
        ):
            personal_agent_id = uuid.uuid4()
            session.add(
                RuntimeResource(
                    id=personal_agent_id,
                    tenant_id=seed.tenant_id,
                    workspace_id=seed.workspace_id,
                    owner_user_id=seed.owner_user_id,
                    owner_display_name="Owner",
                    resource_type="agent",
                    resource_scope="personal",
                    name="Owner private agent",
                    runtime_owner_id=workspace_owner_id(
                        seed.tenant_id, seed.workspace_id
                    ),
                    runtime_resource_id=f"agent-rt-{personal_agent_id.hex[:8]}",
                    status="active",
                    config_json={},
                )
            )
            session.commit()
        with pytest.raises(ResourceConflictError) as unsafe:
            service.update_bot(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                name=None,
                description=None,
                identity=None,
                agent_id=personal_agent_id,
                credential_id=None,
                model=None,
                fields_set={"agent_id"},
                memory_enabled=None,
                paused=None,
            )
        assert unsafe.value.code == "BOT_SHARE_SCOPE_UNSAFE"

    queued_before_revoke = _create_run(
        engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(member_home["id"]),
        content="Queued before revoke",
        user_id=member,
    )
    _add_workspace_member(engine, seed, member, status="removed")
    with Session(engine) as session:
        assert service.list_bots(
            session, workspace=_ctx(seed, user_id=member)
        ) == []
        with pytest.raises(ResourceNotFoundError):
            service.read_bot(
                session, workspace=_ctx(seed, user_id=member), bot_id=bot_id
            )
        results = asyncio.run(
            claim_and_dispatch_queued_bot_runs(
                session,
                seed.tenant_id,
                runtime=runtime,
                gateway=None,
                worker_id="revoked-member-worker",
                workspace_ids=[seed.workspace_id],
                permission_checker=lambda *args, **kwargs: True,
            )
        )
        assert results == []
        queued_row = session.get(
            RuntimeBotRun, _uuid(queued_before_revoke["id"])
        )
        assert queued_row is not None
        assert queued_row.status == "queued"


def test_bot_memory_cards_follow_bot_scope_and_disabled_recall(
    tmp_path: Path,
) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot_a = _create_bot(engine, service, seed, name="Memory A")
    bot_b = _create_bot(engine, service, seed, name="Memory B")
    bot_a_id = _uuid(bot_a["id"])
    bot_b_id = _uuid(bot_b["id"])
    assert bot_a["agent_id"] == bot_b["agent_id"]
    with Session(engine) as session:
        alpha = service.add_memory(
            session,
            workspace=_ctx(seed),
            bot_id=bot_a_id,
            content="alpha project secret",
            source_kind="manual",
            source_id=None,
            source_label="Home",
        )
        beta = service.add_memory(
            session,
            workspace=_ctx(seed),
            bot_id=bot_b_id,
            content="beta project secret",
            source_kind="manual",
            source_id=None,
            source_label="Home",
        )
    assert len(runtime.memory_writes) == 2
    write_a, write_b = runtime.memory_writes
    assert write_a["bot_id"] == bot_a_id
    assert write_b["bot_id"] == bot_b_id
    assert write_a["card_id"] == f"daily/bot-{alpha['id']}.md"
    assert write_b["card_id"] == f"daily/bot-{beta['id']}.md"
    assert write_a["card_id"] != write_b["card_id"]
    assert write_a["content"] == "alpha project secret"
    assert write_b["content"] == "beta project secret"

    for bot_id, own_content, other_content in (
        (bot_a_id, "alpha project secret", "beta project secret"),
        (bot_b_id, "beta project secret", "alpha project secret"),
    ):
        with Session(engine) as session:
            home = service.ensure_home(
                session, workspace=_ctx(seed), bot_id=bot_id
            )
        recall_run = _create_run(
            engine,
            service,
            seed,
            bot_id=bot_id,
            conversation_id=_uuid(home["id"]),
            content="Recall please",
        )
        recalled = _dispatch(
            engine,
            service,
            seed,
            bot_id=bot_id,
            run_id=_uuid(recall_run["id"]),
        )
        assert recalled["status"] == "completed"
        assert own_content in runtime.prompts[-1]
        assert other_content not in runtime.prompts[-1]
    assert runtime.bot_contexts[:2] == [
        (str(bot_a_id), True),
        (str(bot_b_id), True),
    ]

    with Session(engine) as session:
        service.delete_memory(
            session,
            workspace=_ctx(seed),
            bot_id=bot_a_id,
            memory_id=_uuid(alpha["id"]),
        )
        assert runtime.memory_deletes == [
            {"bot_id": bot_a_id, "card_id": f"daily/bot-{alpha['id']}.md"}
        ]
        assert service.list_memory(
            session, workspace=_ctx(seed), bot_id=bot_a_id
        ) == []
        assert [
            row["content"]
            for row in service.list_memory(
                session, workspace=_ctx(seed), bot_id=bot_b_id
            )
        ] == ["beta project secret"]
        runtime.memory_delete_fail = True
        with pytest.raises(RuntimeError, match="ReMe delete unavailable"):
            service.delete_memory(
                session,
                workspace=_ctx(seed),
                bot_id=bot_b_id,
                memory_id=_uuid(beta["id"]),
            )
        assert [
            row["content"]
            for row in service.list_memory(
                session, workspace=_ctx(seed), bot_id=bot_b_id
            )
        ] == ["beta project secret"]
        runtime.memory_delete_fail = False
        with pytest.raises(ResourceNotFoundError):
            service.delete_memory(
                session,
                workspace=_ctx(seed),
                bot_id=bot_a_id,
                memory_id=_uuid(alpha["id"]),
            )
        service.update_bot(
            session,
            workspace=_ctx(seed),
            bot_id=bot_b_id,
            name=None,
            description=None,
            identity=None,
            agent_id=None,
            credential_id=None,
            model=None,
            fields_set={"memory_enabled"},
            memory_enabled=False,
            paused=None,
        )
        writes_before = len(runtime.memory_writes)
        with pytest.raises(ResourceConflictError) as disabled:
            service.add_memory(
                session,
                workspace=_ctx(seed),
                bot_id=bot_b_id,
                content="must not be written",
                source_kind="manual",
                source_id=None,
                source_label="Home",
            )
        assert disabled.value.code == "BOT_MEMORY_DISABLED"
        assert len(runtime.memory_writes) == writes_before
        home = service.ensure_home(
            session, workspace=_ctx(seed), bot_id=bot_b_id
        )
    run = _create_run(
        engine,
        service,
        seed,
        bot_id=bot_b_id,
        conversation_id=_uuid(home["id"]),
        content="Recall please",
    )
    finished = _dispatch(
        engine, service, seed, bot_id=bot_b_id, run_id=_uuid(run["id"])
    )
    assert finished["status"] == "completed"
    assert "beta project secret" not in runtime.prompts[-1]
    assert runtime.bot_contexts[-1] == (str(bot_b_id), False)
    with Session(engine) as session:
        service.delete_memory(
            session,
            workspace=_ctx(seed),
            bot_id=bot_b_id,
            memory_id=_uuid(beta["id"]),
        )
        assert runtime.memory_deletes[-1]["bot_id"] == bot_b_id
        assert service.list_memory(
            session, workspace=_ctx(seed), bot_id=bot_b_id
        ) == []


def test_channel_ask_user_only_resumes_original_sender_thread_once(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setattr(
        channel_delivery,
        "workspace_actor_has_module_access",
        lambda *args, **kwargs: True,
    )
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(engine, service, seed, name="Channel Bot")
    bot_id = _uuid(bot["id"])
    channel_id = uuid.uuid4()
    with Session(engine) as session:
        with WorkspaceUnitOfWork(
            session, tenant_id=seed.tenant_id, workspace_id=seed.workspace_id
        ):
            session.add(
                RuntimeChannel(
                    id=channel_id,
                    tenant_id=seed.tenant_id,
                    workspace_id=seed.workspace_id,
                    platform="feishu",
                    transport_mode="webhook",
                    name="Ops Threads",
                    credentials="{}",
                    configured_fields="[]",
                    default_agent_id=seed.agent_id,
                    session_strategy="thread",
                    mention_required=False,
                    enabled=True,
                    created_by=seed.owner_user_id,
                    config_json={},
                )
            )
            session.commit()
        service.bind_channel(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            channel_id=channel_id,
            source_label="Ops Threads",
        )

    def deliver(event: NormalizedEvent):
        with Session(engine) as session:
            pending = channel_delivery.claim(
                session, _ctx(seed), channel_id, 1, event
            )
        assert pending is not None
        reply, session_id = asyncio.run(
            channel_delivery._bot_reply(
                engine,
                _ctx(seed),
                pending,
                event,
                runtime,
                None,
                f"channel-request-{event.message_id}",
            )
        )
        with Session(engine) as session:
            row = session.get(RuntimeChannelEvent, pending.event_id)
            if row is not None:
                row.status = "delivered"
                session.add(row)
                session.commit()
        return pending, reply, session_id

    first = NormalizedEvent(
        message_id="msg-1",
        chat_id="chat-1",
        sender_id="sender-1",
        thread_id="thread-1",
        group=True,
        text="ASK_ME deploy to which environment",
    )
    pending, reply, _ = deliver(first)
    assert "请直接回复" in reply
    with Session(engine) as session:
        question = service.find_open_channel_question(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            channel_id=channel_id,
            chat_key=pending.session_key or "",
            sender_id="sender-1",
            thread_id="thread-1",
        )
        assert question is not None
        question_id = _uuid(question["id"])
        original_run_id = _uuid(question["run_id"])

    other_sender = NormalizedEvent(
        message_id="msg-2",
        chat_id="chat-1",
        sender_id="sender-2",
        thread_id="thread-1",
        group=True,
        text="staging",
    )
    _, reply_other, _ = deliver(other_sender)
    assert "原提问对象" in reply_other
    other_thread = NormalizedEvent(
        message_id="msg-3",
        chat_id="chat-1",
        sender_id="sender-1",
        thread_id="thread-2",
        group=True,
        text="staging",
    )
    _, reply_thread, _ = deliver(other_thread)
    assert "Done:" in reply_thread
    assert "原提问对象" not in reply_thread
    other_chat = NormalizedEvent(
        message_id="msg-4",
        chat_id="chat-2",
        sender_id="sender-1",
        thread_id="thread-1",
        group=True,
        text="another chat can continue",
    )
    _, reply_chat, _ = deliver(other_chat)
    assert "Done:" in reply_chat
    assert "原提问对象" not in reply_chat
    with Session(engine) as session:
        still_open = session.get(RuntimeBotQuestion, question_id)
        assert still_open is not None and still_open.status == "open"
        run_count = session.exec(
            select(func.count())
            .select_from(RuntimeBotRun)
            .where(RuntimeBotRun.bot_id == bot_id)
        ).one()
        assert run_count == 3

    correct = NormalizedEvent(
        message_id="msg-5",
        chat_id="chat-1",
        sender_id="sender-1",
        thread_id="thread-1",
        group=True,
        text="staging",
    )
    correct_pending, answer_reply, _ = deliver(correct)
    assert "Resumed report" in answer_reply
    with Session(engine) as session:
        answered = session.get(RuntimeBotQuestion, question_id)
        assert answered is not None and answered.status == "answered"
        resume_run_id = answered.resume_run_id
        assert resume_run_id is not None
        assert resume_run_id != original_run_id
        runs = session.exec(
            select(RuntimeBotRun).where(RuntimeBotRun.bot_id == bot_id)
        ).all()
        assert len(runs) == 4
        assert {original_run_id, resume_run_id}.issubset({row.id for row in runs})
        assert len({row.id for row in runs}) == 4
        duplicate_claim = channel_delivery.claim(
            session, _ctx(seed), channel_id, 1, correct
        )
        assert duplicate_claim is None
    duplicate_reply, _ = asyncio.run(
        channel_delivery._bot_reply(
            engine,
            _ctx(seed),
            correct_pending,
            correct,
            runtime,
            None,
            "channel-duplicate",
        )
    )
    assert "Resumed report" in duplicate_reply
    wrong_origin_dup = NormalizedEvent(
        message_id="msg-5",
        chat_id="chat-1",
        sender_id="sender-2",
        thread_id="thread-1",
        group=True,
        text="staging",
    )
    wrong_origin_reply, _ = asyncio.run(
        channel_delivery._bot_reply(
            engine,
            _ctx(seed),
            correct_pending,
            wrong_origin_dup,
            runtime,
            None,
            "channel-wrong-origin",
        )
    )
    assert "已处理" in wrong_origin_reply
    assert "Resumed report" not in wrong_origin_reply
    with Session(engine) as session:
        count = session.exec(
            select(func.count())
            .select_from(RuntimeBotRun)
            .where(RuntimeBotRun.bot_id == bot_id)
        ).one()
        assert count == 4


def test_schedule_event_wait_once_timeout_source_and_duplicate_delivery(
    tmp_path: Path,
) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(engine, service, seed, name="Schedule Bot")
    bot_id = _uuid(bot["id"])
    base = datetime.now(UTC) + timedelta(seconds=2)
    with Session(engine) as session:
        event_schedule = service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="Build done",
            prompt="Summarize the build result",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
            trigger_kind="event",
            event_source="ci",
            event_type="build",
            event_subject="nightly",
        )
        event_schedule_id = _uuid(event_schedule["id"])
        wait_schedule = service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="Wait approval",
            prompt="Continue after approval",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
            trigger_kind="wait_once",
            event_source="deploy",
            event_type="approved",
            deadline_at=base + timedelta(hours=1),
        )
        wait_schedule_id = _uuid(wait_schedule["id"])
        timeout_schedule = service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="Wait diagnostic",
            prompt="Timeout diagnostic summary",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
            trigger_kind="wait_once",
            event_source="deploy",
            event_type="diagnostic",
            deadline_at=base - timedelta(minutes=1),
        )
        timeout_schedule_id = _uuid(timeout_schedule["id"])

    delivered = service.receive_schedule_event(
        _session(engine),
        workspace=_ctx(seed),
        bot_id=bot_id,
        source="ci",
        event_type="build",
        event_key="run-42",
        subject="nightly",
        occurred_at=base,
    )
    assert delivered["matched"] == 1
    assert delivered["dispatched"] == 1
    assert delivered["duplicates"] == 0
    assert len(delivered["run_ids"]) == 1
    event_run_id = _uuid(delivered["run_ids"][0])
    duplicate = service.receive_schedule_event(
        _session(engine),
        workspace=_ctx(seed),
        bot_id=bot_id,
        source="ci",
        event_type="build",
        event_key="run-42",
        subject="nightly",
        occurred_at=base + timedelta(seconds=1),
    )
    assert duplicate["dispatched"] == 0
    assert duplicate["duplicates"] == 1
    assert duplicate["run_ids"] == [event_run_id]
    wrong_subject = service.receive_schedule_event(
        _session(engine),
        workspace=_ctx(seed),
        bot_id=bot_id,
        source="ci",
        event_type="build",
        event_key="run-43",
        subject="release",
        occurred_at=base + timedelta(seconds=2),
    )
    assert wrong_subject["matched"] == 0
    with Session(engine) as session:
        event_run = service.read_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=event_run_id
        )
        assert event_run["trigger_kind"] == "event"
        assert event_run["source_kind"] == "event"
        assert event_run["source_id"] == str(event_schedule_id)
        assert "ci:build" in event_run["source_label"]
        assert _uuid(event_run["schedule_id"]) == event_schedule_id

    approved = service.receive_schedule_event(
        _session(engine),
        workspace=_ctx(seed),
        bot_id=bot_id,
        source="deploy",
        event_type="approved",
        event_key="approval-1",
        occurred_at=base + timedelta(seconds=3),
    )
    assert approved["dispatched"] == 1
    with Session(engine) as session:
        wait_run = service.read_run(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            run_id=_uuid(approved["run_ids"][0]),
        )
        assert wait_run["trigger_kind"] == "wait_event"
        assert wait_run["source_kind"] == "event"
        assert wait_run["source_id"] == str(wait_schedule_id)
    after_consumed = service.receive_schedule_event(
        _session(engine),
        workspace=_ctx(seed),
        bot_id=bot_id,
        source="deploy",
        event_type="approved",
        event_key="approval-2",
        occurred_at=base + timedelta(seconds=4),
    )
    assert after_consumed["dispatched"] == 0
    assert after_consumed["ignored"] == 1

    with Session(engine) as session:
        finished = asyncio.run(
            claim_and_dispatch_queued_bot_runs(
                session,
                seed.tenant_id,
                runtime=runtime,
                gateway=None,
                worker_id="event-dispatch-worker",
                workspace_ids=[seed.workspace_id],
                permission_checker=lambda *args, **kwargs: True,
            )
        )
        assert len(finished) == 2
        event_run = session.get(RuntimeBotRun, event_run_id)
        assert event_run is not None and event_run.status == "completed"
        schedule_row = session.get(RuntimeBotSchedule, event_schedule_id)
        assert schedule_row is not None
        assert schedule_row.last_run_status == "completed"

    with Session(engine) as session:
        due = asyncio.run(
            claim_and_run_due_bot_schedules(
                session,
                seed.tenant_id,
                runtime=runtime,
                gateway=None,
                worker_id="timeout-worker",
                now=base,
                workspace_ids=[seed.workspace_id],
                permission_checker=lambda *args, **kwargs: True,
            )
        )
        assert len(due) == 1
        timeout_run = due[0]
        assert timeout_run["trigger_kind"] == "wait_timeout"
        assert timeout_run["source_kind"] == "wait"
        assert timeout_run["source_id"] == str(timeout_schedule_id)
        assert timeout_run["status"] == "completed"
        second_due = asyncio.run(
            claim_and_run_due_bot_schedules(
                session,
                seed.tenant_id,
                runtime=runtime,
                gateway=None,
                worker_id="timeout-worker-2",
                now=base + timedelta(seconds=5),
                workspace_ids=[seed.workspace_id],
                permission_checker=lambda *args, **kwargs: True,
            )
        )
        assert second_due == []


def test_concurrent_schedule_event_delivery_dispatches_once(tmp_path: Path) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(engine, service, seed, name="Event Race Bot")
    bot_id = _uuid(bot["id"])
    occurred = datetime.now(UTC) + timedelta(seconds=2)
    with Session(engine) as session:
        service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="Event race",
            prompt="Handle one event",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
            trigger_kind="event",
            event_source="webhook",
            event_type="push",
        )
    barrier = Barrier(2)

    def deliver(index: int) -> dict[str, Any]:
        with Session(engine) as session:
            barrier.wait()
            return service.receive_schedule_event(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                source="webhook",
                event_type="push",
                event_key="same-event",
                occurred_at=occurred + timedelta(seconds=index),
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(deliver, range(2)))
    assert sum(result["dispatched"] for result in results) == 1
    assert sum(result["duplicates"] for result in results) == 1
    assert len({run_id for result in results for run_id in result["run_ids"]}) == 1
    with Session(engine) as session:
        count = session.exec(
            select(func.count())
            .select_from(RuntimeBotRun)
            .where(RuntimeBotRun.bot_id == bot_id)
        ).one()
        assert count == 1


def test_handoff_between_bots_is_idempotent_and_records_links(
    tmp_path: Path,
) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    service = BotService(runtime=_FakeRuntime())
    source_bot = _create_bot(engine, service, seed, name="Intake Bot")
    target_bot = _create_bot(engine, service, seed, name="Delivery Bot")
    source_bot_id = _uuid(source_bot["id"])
    target_bot_id = _uuid(target_bot["id"])
    with Session(engine) as session:
        home = service.ensure_home(
            session, workspace=_ctx(seed), bot_id=source_bot_id
        )
        item = service.create_item(
            session,
            workspace=_ctx(seed),
            bot_id=source_bot_id,
            title="Prepare customer report",
            description="Collect the numbers and publish the summary",
            done_means="Owner has reviewed the published report",
            status="planned",
            conversation_id=_uuid(home["id"]),
            source_kind="home",
            source_id=None,
        )
        item_id = _uuid(item["id"])
        first = service.handoff_item(
            session,
            workspace=_ctx(seed),
            bot_id=source_bot_id,
            item_id=item_id,
            target_bot_id=target_bot_id,
            note="Use the latest figures",
            idempotency_key="handoff-1",
        )
        replay = service.handoff_item(
            session,
            workspace=_ctx(seed),
            bot_id=source_bot_id,
            item_id=item_id,
            target_bot_id=target_bot_id,
            note="Use the latest figures",
            idempotency_key="handoff-1",
        )
        same_bot = None
        with pytest.raises(AgentScopeValidationError) as same:
            service.handoff_item(
                session,
                workspace=_ctx(seed),
                bot_id=source_bot_id,
                item_id=item_id,
                target_bot_id=source_bot_id,
                note="",
                idempotency_key="handoff-same",
            )
        same_bot = same.value.code
    assert same_bot == "BOT_HANDOFF_SAME_BOT"
    assert replay["handoff"]["id"] == first["handoff"]["id"]
    assert replay["target_item"]["id"] == first["target_item"]["id"]
    assert first["target_item"]["bot_id"] == target_bot_id
    assert first["target_item"]["status"] == "planned"
    assert first["target_item"]["acceptance_status"] == "pending"
    assert "Use the latest figures" in first["target_item"]["description"]
    assert {event["kind"] for event in first["source_item"]["events"]} >= {
        "handoff_out"
    }
    assert {event["kind"] for event in first["target_item"]["events"]} >= {
        "handoff_in"
    }
    assert {link["kind"] for link in first["source_item"]["links"]} >= {
        "handoff"
    }
    assert {link["kind"] for link in first["target_item"]["links"]} >= {
        "handoff"
    }
    with Session(engine) as session:
        count = session.exec(
            select(func.count())
            .select_from(RuntimeBotItem)
            .where(RuntimeBotItem.bot_id == target_bot_id)
        ).one()
        assert count == 1
        handoff_count = session.exec(
            select(func.count()).select_from(RuntimeBotHandoff)
        ).one()
        assert handoff_count == 1


def test_handoff_into_shared_bot_stays_in_member_domain(tmp_path: Path) -> None:
    engine = _sqlite_engine(tmp_path)
    seed = _seed_workspace(engine)
    member = uuid.uuid4()
    _add_workspace_member(engine, seed, member)
    service = BotService(runtime=_FakeRuntime())
    target = _create_bot(engine, service, seed, name="Shared Target")
    source = _create_bot(
        engine, service, seed, name="Member Source", user_id=member
    )
    target_id = _uuid(target["id"])
    source_id = _uuid(source["id"])
    with Session(engine) as session:
        service.create_share(
            session,
            workspace=_ctx(seed),
            bot_id=target_id,
            shared_user_id=member,
        )
        shared_target = service.read_bot(
            session, workspace=_ctx(seed, user_id=member), bot_id=target_id
        )
        assert shared_target["access_role"] == "shared"
        assert shared_target["credential_id"] is None
        member_home = service.ensure_home(
            session, workspace=_ctx(seed, user_id=member), bot_id=source_id
        )
        source_item = service.create_item(
            session,
            workspace=_ctx(seed, user_id=member),
            bot_id=source_id,
            title="Member handoff task",
            description="Member-only context",
            done_means="Owner review",
            status="planned",
            conversation_id=_uuid(member_home["id"]),
            source_kind="home",
            source_id=None,
        )
        handed = service.handoff_item(
            session,
            workspace=_ctx(seed, user_id=member),
            bot_id=source_id,
            item_id=_uuid(source_item["id"]),
            target_bot_id=target_id,
            note="Keep member context private",
            idempotency_key="shared-handoff-1",
        )
        target_item_id = _uuid(handed["target_item"]["id"])
        target_row = session.get(RuntimeBotItem, target_item_id)
        assert target_row is not None
        assert target_row.owner_user_id == member
        assert target_row.bot_id == target_id
        assert (
            service.list_items(
                session, workspace=_ctx(seed), bot_id=target_id, status=None
            )
            == []
        )
        member_items = service.list_items(
            session,
            workspace=_ctx(seed, user_id=member),
            bot_id=target_id,
            status=None,
        )
        assert [item["title"] for item in member_items] == [
            "Member handoff task"
        ]
        with pytest.raises(ResourceNotFoundError):
            service.read_bot(session, workspace=_ctx(seed), bot_id=source_id)
    assert handed["target_item"]["acceptance_status"] == "pending"
    assert "Keep member context private" in handed["target_item"]["description"]
