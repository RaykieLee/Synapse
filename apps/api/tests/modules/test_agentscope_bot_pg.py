"""Real PostgreSQL concurrency tests for Synapse Bot runtime."""

from __future__ import annotations

import asyncio
import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from threading import Barrier
from typing import Any

import pytest
from sqlalchemy import create_engine, func, text
from sqlalchemy.engine import make_url
from sqlmodel import Session, SQLModel, select

from app.modules.agentscope.application.bot_service import (
    BotService,
    claim_and_dispatch_queued_bot_runs,
    claim_and_run_due_bot_schedules,
    recover_expired_bot_runs,
)
from app.modules.agentscope.application.credential_service import _encode_bound_key
from app.modules.agentscope.domain.resource_scope import (
    ResourceConflictError,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.bot_models import (
    RuntimeBot,
    RuntimeBotConversation,
    RuntimeBotItem,
    RuntimeBotQuestion,
    RuntimeBotRun,
    RuntimeBotSchedule,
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
from tests.modules.test_agentscope_bot import _FakeRuntime

PG_URL = os.getenv("SYNAPSE_TEST_POSTGRES_URL", "")
pytestmark = pytest.mark.skipif(
    not PG_URL, reason="SYNAPSE_TEST_POSTGRES_URL is required for PostgreSQL tests"
)


@dataclass(frozen=True)
class PgSeed:
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    agent_id: uuid.UUID
    credential_id: uuid.UUID


@pytest.fixture(scope="module")
def pg_engine():
    base_url = make_url(PG_URL)
    admin = create_engine(
        base_url, isolation_level="AUTOCOMMIT", pool_pre_ping=True
    )
    database = f"synapse_bot_pgtest_{uuid.uuid4().hex[:8]}"
    with admin.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{database}"'))
    engine = create_engine(base_url.set(database=database), pool_pre_ping=True)
    with engine.begin() as conn:
        conn.execute(text("CREATE SCHEMA agentscope"))
        conn.execute(
            text(
                "CREATE TABLE public.workspace ("
                "id UUID PRIMARY KEY, "
                "tenant_id UUID NOT NULL, "
                "status VARCHAR(32) NOT NULL DEFAULT 'active', "
                "UNIQUE (id, tenant_id))"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE public.workspacemembership ("
                "id UUID PRIMARY KEY, "
                "tenant_id UUID NOT NULL, "
                "workspace_id UUID NOT NULL, "
                "user_id UUID NOT NULL, "
                "role VARCHAR(32) NOT NULL DEFAULT 'member', "
                "status VARCHAR(32) NOT NULL DEFAULT 'active', "
                "joined_at TIMESTAMPTZ, "
                "created_at TIMESTAMPTZ, "
                "updated_at TIMESTAMPTZ, "
                "UNIQUE (workspace_id, user_id))"
            )
        )
    tables = [
        RuntimeCredential.__table__,
        RuntimeResource.__table__,
        RuntimeToolPolicy.__table__,
        RuntimeChannel.__table__,
        RuntimeChannelRoute.__table__,
        RuntimeChannelEvent.__table__,
        RuntimeBot.__table__,
        RuntimeBotConversation.__table__,
        RuntimeBotItem.__table__,
        RuntimeBotRun.__table__,
        RuntimeBotQuestion.__table__,
        RuntimeBotSchedule.__table__,
    ]
    # Import remaining bot tables lazily so the list stays complete.
    from app.modules.agentscope.infrastructure.persistence import bot_models

    for name in (
        "RuntimeBotMessage",
        "RuntimeBotMemory",
        "RuntimeBotItemEvent",
        "RuntimeBotItemLink",
        "RuntimeBotChannel",
        "RuntimeBotShare",
        "RuntimeBotHandoff",
        "RuntimeBotScheduleEvent",
    ):
        tables.append(getattr(bot_models, name).__table__)
    SQLModel.metadata.create_all(engine, tables=tables)
    try:
        yield engine
    finally:
        engine.dispose()
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{database}" WITH (FORCE)'))
        admin.dispose()


def _seed(engine) -> PgSeed:
    tenant_id = uuid.uuid4()
    workspace_id = uuid.uuid4()
    owner_user_id = uuid.uuid4()
    now = datetime.now(UTC)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO public.workspace (id, tenant_id, status) "
                "VALUES (:id, :tenant_id, 'active')"
            ),
            {"id": workspace_id, "tenant_id": tenant_id},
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
        name="PG test agent",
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
    return PgSeed(
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        owner_user_id=owner_user_id,
        agent_id=agent_id,
        credential_id=credential_id,
    )


def _ctx(seed: PgSeed, *, user_id: uuid.UUID | None = None) -> WorkspaceContext:
    return WorkspaceContext(
        tenant_id=seed.tenant_id,
        workspace_id=seed.workspace_id,
        workspace_slug="",
        workspace_status="active",
        user_id=user_id or seed.owner_user_id,
        workspace_role="member",
    )


def _create_bot(
    engine,
    service: BotService,
    seed: PgSeed,
    *,
    name: str = "PG Bot",
    user_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    with Session(engine) as session:
        return service.create_bot(
            session,
            workspace=_ctx(seed, user_id=user_id),
            name=name,
            description="PG test bot",
            identity="Careful assistant",
            agent_id=seed.agent_id,
            credential_id=seed.credential_id,
            model="test-model",
            memory_enabled=True,
            owner_display_name="Owner",
        )


def _uuid(value: Any) -> uuid.UUID:
    return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))


def _create_message_run(
    engine,
    service: BotService,
    seed: PgSeed,
    *,
    bot_id: uuid.UUID,
    conversation_id: uuid.UUID,
    content: str,
    item_id: uuid.UUID | None = None,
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
            source_kind=None,
            source_id=None,
            source_label=None,
            idempotency_key=None,
        )


def _dispatch(
    engine,
    service: BotService,
    seed: PgSeed,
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
                request_id=f"pg-{uuid.uuid4().hex}",
            )
        )
    assert result is not None
    return result


def test_pg_concurrent_home_and_answer_resume_once(pg_engine) -> None:
    seed = _seed(pg_engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(pg_engine, service, seed)
    bot_id = _uuid(bot["id"])
    barrier = Barrier(4)

    def ensure(_index: int) -> uuid.UUID:
        with Session(pg_engine) as session:
            barrier.wait()
            return _uuid(
                service.ensure_home(
                    session, workspace=_ctx(seed), bot_id=bot_id
                )["id"]
            )

    with ThreadPoolExecutor(max_workers=4) as pool:
        homes = list(pool.map(ensure, range(4)))
    assert len(set(homes)) == 1
    home_id = homes[0]
    with Session(pg_engine) as session:
        home_count = session.exec(
            select(func.count())
            .select_from(RuntimeBotConversation)
            .where(
                RuntimeBotConversation.bot_id == bot_id,
                RuntimeBotConversation.home_key == "home",
            )
        ).one()
        assert home_count == 1
        item = service.create_item(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            title="PG decision",
            description="Answer once",
            done_means="Answer recorded",
            status="planned",
            conversation_id=home_id,
            source_kind="home",
            source_id=None,
        )
        item_id = _uuid(item["id"])
    run = _create_message_run(
        pg_engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=home_id,
        content="ASK_ME which environment",
        item_id=item_id,
    )
    waiting = _dispatch(
        pg_engine, service, seed, bot_id=bot_id, run_id=_uuid(run["id"])
    )
    assert waiting["status"] == "waiting"
    with Session(pg_engine) as session:
        question = service.list_questions(
            session, workspace=_ctx(seed), bot_id=bot_id, item_id=item_id
        )[0]
        question_id = _uuid(question["id"])
    answer_barrier = Barrier(2)
    answers = [
        {"question": "Which environment?", "selected": ["staging"], "other": None}
    ]

    def answer(_index: int) -> dict[str, Any]:
        with Session(pg_engine) as session:
            answer_barrier.wait()
            return service.answer_question(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                item_id=item_id,
                question_id=question_id,
                answers=answers,
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(answer, range(2)))
    assert sorted(result["dispatched"] for result in results) == [False, True]
    assert len({result["resume_run_id"] for result in results}) == 1
    with Session(pg_engine) as session:
        answer_runs = session.exec(
            select(func.count())
            .select_from(RuntimeBotRun)
            .where(
                RuntimeBotRun.parent_run_id == _uuid(run["id"]),
                RuntimeBotRun.trigger_kind == "answer",
            )
        ).one()
        assert answer_runs == 1


def test_pg_schedule_event_timeout_and_due_worker_races(pg_engine) -> None:
    seed = _seed(pg_engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(pg_engine, service, seed, name="PG Schedule Bot")
    bot_id = _uuid(bot["id"])
    base = datetime.now(UTC) + timedelta(seconds=5)
    with Session(pg_engine) as session:
        event_schedule = service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="PG event",
            prompt="Handle PG event",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
            trigger_kind="event",
            event_source="pg",
            event_type="signal",
        )
        event_schedule_id = _uuid(event_schedule["id"])
        due_schedule = service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="PG due",
            prompt="Handle PG due",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
        )
        due_schedule_id = _uuid(due_schedule["id"])
        due_row = session.get(RuntimeBotSchedule, due_schedule_id)
        assert due_row is not None
        due_row.next_run_at = base - timedelta(minutes=1)
        session.add(due_row)
        session.commit()
        wait_schedule = service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="PG wait",
            prompt="Handle PG wait",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
            trigger_kind="wait_once",
            event_source="pg",
            event_type="wait",
            deadline_at=base + timedelta(hours=1),
        )
        wait_schedule_id = _uuid(wait_schedule["id"])
        wait_row = session.get(RuntimeBotSchedule, wait_schedule_id)
        assert wait_row is not None
        assert wait_row.consumed_at is None
        assert wait_row.status == "active"

    event_barrier = Barrier(2)

    def deliver(index: int) -> dict[str, Any]:
        with Session(pg_engine) as session:
            event_barrier.wait()
            return service.receive_schedule_event(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                source="pg",
                event_type="signal",
                event_key="pg-event-1",
                occurred_at=base + timedelta(seconds=index),
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        event_results = list(pool.map(deliver, range(2)))
    assert sum(result["dispatched"] for result in event_results) == 1
    assert sum(result["duplicates"] for result in event_results) == 1
    with Session(pg_engine) as session:
        event_runs = session.exec(
            select(func.count())
            .select_from(RuntimeBotRun)
            .where(
                RuntimeBotRun.bot_id == bot_id,
                RuntimeBotRun.source_id == str(event_schedule_id),
            )
        ).one()
        assert event_runs == 1

    due_barrier = Barrier(2)

    def due_worker(index: int) -> list[dict[str, Any]]:
        with Session(pg_engine) as session:
            due_barrier.wait()
            return asyncio.run(
                claim_and_run_due_bot_schedules(
                    session,
                    seed.tenant_id,
                    runtime=runtime,
                    gateway=None,
                    worker_id=f"pg-worker-{index}",
                    now=base,
                    workspace_ids=[seed.workspace_id],
                    permission_checker=lambda *args, **kwargs: True,
                )
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        due_results = [item for batch in pool.map(due_worker, range(2)) for item in batch]
    assert len(due_results) == 1
    assert _uuid(due_results[0]["schedule_id"]) == due_schedule_id
    with Session(pg_engine) as session:
        due_runs = session.exec(
            select(func.count())
            .select_from(RuntimeBotRun)
            .where(
                RuntimeBotRun.bot_id == bot_id,
                RuntimeBotRun.schedule_id == due_schedule_id,
            )
        ).one()
        assert due_runs == 1

    timeout_schedule = None
    with Session(pg_engine) as session:
        timeout_schedule = service.create_schedule(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            name="PG timeout",
            prompt="Handle PG timeout",
            interval_minutes=60,
            cron_expr=None,
            timezone="UTC",
            enabled=True,
            trigger_kind="wait_once",
            event_source="pg",
            event_type="timeout-race",
            deadline_at=base - timedelta(minutes=1),
        )
        timeout_schedule_id = _uuid(timeout_schedule["id"])
    race_barrier = Barrier(2)

    def event_race(_index: int) -> dict[str, Any]:
        with Session(pg_engine) as session:
            race_barrier.wait()
            return service.receive_schedule_event(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                source="pg",
                event_type="timeout-race",
                event_key="race-1",
                occurred_at=base,
            )

    def timeout_race(_index: int) -> list[dict[str, Any]]:
        with Session(pg_engine) as session:
            race_barrier.wait()
            return asyncio.run(
                claim_and_run_due_bot_schedules(
                    session,
                    seed.tenant_id,
                    runtime=runtime,
                    gateway=None,
                    worker_id="pg-timeout-race",
                    now=base,
                    workspace_ids=[seed.workspace_id],
                    permission_checker=lambda *args, **kwargs: True,
                )
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        event_future = pool.submit(event_race, 0)
        timeout_future = pool.submit(timeout_race, 0)
        event_result = event_future.result()
        timeout_result = timeout_future.result()
    with Session(pg_engine) as session:
        race_runs = session.exec(
            select(func.count())
            .select_from(RuntimeBotRun)
            .where(
                RuntimeBotRun.bot_id == bot_id,
                RuntimeBotRun.schedule_id == timeout_schedule_id,
            )
        ).one()
        assert race_runs == 1
        row = session.get(RuntimeBotSchedule, timeout_schedule_id)
        assert row is not None
        assert row.consumed_at is not None
        assert row.status == "consumed"
    assert event_result["dispatched"] + sum(
        1
        for result in timeout_result
        if result.get("schedule_id") and _uuid(result["schedule_id"]) == timeout_schedule_id
    ) == 1


def test_pg_lease_recovery_stale_reports_and_cancel_race(pg_engine) -> None:
    seed = _seed(pg_engine)
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(pg_engine, service, seed, name="PG Lease Bot")
    bot_id = _uuid(bot["id"])
    with Session(pg_engine) as session:
        home = service.ensure_home(session, workspace=_ctx(seed), bot_id=bot_id)
    run = _create_message_run(
        pg_engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(home["id"]),
        content="Lease work",
    )
    run_id = _uuid(run["id"])
    with Session(pg_engine) as session:
        claimed = service._claim_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=run_id
        )
        assert claimed is not None
        old_lease = claimed[2].lease_token
        row = session.get(RuntimeBotRun, run_id)
        assert row is not None
        row.lease_expires_at = datetime.now(UTC) - timedelta(minutes=1)
        session.add(row)
        session.commit()
    with Session(pg_engine) as session:
        recovered = recover_expired_bot_runs(
            session,
            tenant_id=seed.tenant_id,
            workspace_id=seed.workspace_id,
            now=datetime.now(UTC),
        )
        assert recovered == 1
        recovered_row = session.get(RuntimeBotRun, run_id)
        assert recovered_row is not None
        assert recovered_row.status == "queued"
        assert recovered_row.lease_token is None
        with pytest.raises(ResourceConflictError) as not_claimed:
            service.report_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=run_id,
                attempt=1,
                lease_token=old_lease,
                outcome="completed",
                report="stale after recovery",
                error=None,
                question=None,
            )
        assert not_claimed.value.code == "BOT_RUN_NOT_CLAIMED"
    with Session(pg_engine) as session:
        reclaimed = service._claim_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=run_id
        )
        assert reclaimed is not None
        new_lease = reclaimed[2].lease_token
        assert new_lease != old_lease
        with pytest.raises(ResourceConflictError) as stale_lease:
            service.report_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=run_id,
                attempt=1,
                lease_token=old_lease,
                outcome="completed",
                report="old lease cannot overwrite",
                error=None,
                question=None,
            )
        assert stale_lease.value.code == "STALE_LEASE"
        done = service.report_run(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            run_id=run_id,
            attempt=1,
            lease_token=new_lease,
            outcome="completed",
            report="fresh report",
            error=None,
            question=None,
        )
        assert done["status"] == "completed"
        duplicate = service.report_run(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            run_id=run_id,
            attempt=1,
            lease_token=new_lease,
            outcome="completed",
            report="fresh report",
            error=None,
            question=None,
        )
        assert duplicate["status"] == "completed"
        with pytest.raises(ResourceConflictError) as overwrite:
            service.report_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=run_id,
                attempt=1,
                lease_token=new_lease,
                outcome="completed",
                report="different report",
                error=None,
                question=None,
            )
        assert overwrite.value.code == "STALE_REPORT"

    failed = _create_message_run(
        pg_engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(home["id"]),
        content="Retry work",
    )
    failed_id = _uuid(failed["id"])
    with Session(pg_engine) as session:
        claimed_failed = service._claim_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=failed_id
        )
        assert claimed_failed is not None
        failed_lease = claimed_failed[2].lease_token
        service.report_run(
            session,
            workspace=_ctx(seed),
            bot_id=bot_id,
            run_id=failed_id,
            attempt=1,
            lease_token=failed_lease,
            outcome="failed",
            report="",
            error="failed on purpose",
            question=None,
        )
        retried = service.retry_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=failed_id
        )
        retry_id = _uuid(retried["id"])
        assert retried["attempt"] == 2
        with pytest.raises(ResourceConflictError) as retry_stale:
            service.report_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=failed_id,
                attempt=1,
                lease_token=failed_lease,
                outcome="completed",
                report="old attempt",
                error=None,
                question=None,
            )
        assert retry_stale.value.code == "STALE_REPORT"
        claimed_retry = service._claim_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=retry_id
        )
        assert claimed_retry is not None
        asyncio.run(
            service.cancel_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=retry_id,
                request_id="pg-cancel-retry",
            )
        )

    canceled = _create_message_run(
        pg_engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(home["id"]),
        content="Cancel work",
    )
    canceled_id = _uuid(canceled["id"])
    with Session(pg_engine) as session:
        claimed_cancel = service._claim_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=canceled_id
        )
        assert claimed_cancel is not None
        cancel_lease = claimed_cancel[2].lease_token
        asyncio.run(
            service.cancel_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=canceled_id,
                request_id="pg-cancel",
            )
        )
        with pytest.raises(ResourceConflictError) as late:
            service.report_run(
                session,
                workspace=_ctx(seed),
                bot_id=bot_id,
                run_id=canceled_id,
                attempt=1,
                lease_token=cancel_lease,
                outcome="completed",
                report="late after cancel",
                error=None,
                question=None,
            )
        assert late.value.code == "STALE_REPORT"
        final = session.get(RuntimeBotRun, canceled_id)
        assert final is not None
        assert final.status == "canceled"
        assert final.report == ""

    racing = _create_message_run(
        pg_engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(home["id"]),
        content="Cancel report race",
    )
    racing_id = _uuid(racing["id"])
    with Session(pg_engine) as session:
        claimed_race = service._claim_run(
            session, workspace=_ctx(seed), bot_id=bot_id, run_id=racing_id
        )
        assert claimed_race is not None
        race_lease = claimed_race[2].lease_token
    cancel_barrier = Barrier(2)

    def cancel_worker(_index: int) -> str:
        with Session(pg_engine) as session:
            cancel_barrier.wait()
            try:
                result = asyncio.run(
                    service.cancel_run(
                        session,
                        workspace=_ctx(seed),
                        bot_id=bot_id,
                        run_id=racing_id,
                        request_id="pg-cancel-race",
                    )
                )
                return result["status"]
            except ResourceConflictError:
                return "conflict"

    def report_worker(_index: int) -> str:
        with Session(pg_engine) as session:
            cancel_barrier.wait()
            try:
                result = service.report_run(
                    session,
                    workspace=_ctx(seed),
                    bot_id=bot_id,
                    run_id=racing_id,
                    attempt=1,
                    lease_token=race_lease,
                    outcome="completed",
                    report="raced report",
                    error=None,
                    question=None,
                )
                return result["status"]
            except ResourceConflictError as exc:
                return exc.code or "conflict"

    with ThreadPoolExecutor(max_workers=2) as pool:
        cancel_future = pool.submit(cancel_worker, 0)
        report_future = pool.submit(report_worker, 0)
        cancel_outcome = cancel_future.result()
        report_outcome = report_future.result()
    with Session(pg_engine) as session:
        final = session.get(RuntimeBotRun, racing_id)
        assert final is not None
        assert final.status in {"canceled", "completed"}
        if final.status == "canceled":
            assert final.report == ""
            assert report_outcome in {"STALE_REPORT", "STALE_LEASE"}
        else:
            assert final.report == "raced report"
            assert cancel_outcome == "completed"
        assert not (final.status == "canceled" and final.report == "raced report")


def test_pg_shared_membership_revocation_blocks_dispatch(pg_engine) -> None:
    seed = _seed(pg_engine)
    member = uuid.uuid4()
    with pg_engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO public.workspacemembership "
                "(id, tenant_id, workspace_id, user_id, role, status) "
                "VALUES (:id, :tenant_id, :workspace_id, :user_id, 'member', 'active')"
            ),
            {
                "id": uuid.uuid4(),
                "tenant_id": seed.tenant_id,
                "workspace_id": seed.workspace_id,
                "user_id": member,
            },
        )
    runtime = _FakeRuntime()
    service = BotService(runtime=runtime)
    bot = _create_bot(pg_engine, service, seed, name="PG Shared Bot")
    bot_id = _uuid(bot["id"])
    with Session(pg_engine) as session:
        service.create_share(
            session, workspace=_ctx(seed), bot_id=bot_id, shared_user_id=member
        )
        home = service.ensure_home(
            session, workspace=_ctx(seed, user_id=member), bot_id=bot_id
        )
    queued = _create_message_run(
        pg_engine,
        service,
        seed,
        bot_id=bot_id,
        conversation_id=_uuid(home["id"]),
        content="Queued shared work",
        user_id=member,
    )
    with pg_engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE public.workspacemembership SET status='removed' "
                "WHERE workspace_id=:workspace_id AND user_id=:user_id"
            ),
            {"workspace_id": seed.workspace_id, "user_id": member},
        )
    with Session(pg_engine) as session:
        assert service.list_bots(
            session, workspace=_ctx(seed, user_id=member)
        ) == []
        dispatched = asyncio.run(
            claim_and_dispatch_queued_bot_runs(
                session,
                seed.tenant_id,
                runtime=runtime,
                gateway=None,
                worker_id="pg-revoked-worker",
                workspace_ids=[seed.workspace_id],
                permission_checker=lambda *args, **kwargs: True,
            )
        )
        assert dispatched == []
        row = session.get(RuntimeBotRun, _uuid(queued["id"]))
        assert row is not None
        assert row.status == "queued"
