"""Claim inbound events and execute a scoped, non-interactive AgentScope turn."""

import asyncio
import hashlib
import logging
from dataclasses import dataclass
from datetime import UTC, timedelta
from uuid import UUID

from sqlmodel import Session, col, select

from app.core.clock import get_datetime_utc
from app.modules.agentscope.application import channel_cards
from app.modules.agentscope.application.channel_service import (
    channel_row,
    channel_scope,
    conversation_key,
    match_route,
    secrets_for_worker,
    shared_agent,
)
from app.modules.agentscope.application.session_service import SessionService
from app.modules.agentscope.domain.channel_contracts import NormalizedEvent
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    ResourceNotFoundError,
)
from app.modules.agentscope.infrastructure.persistence.bot_models import (
    RuntimeBot,
    RuntimeBotChannel,
)
from app.modules.agentscope.infrastructure.persistence.channel_models import (
    RuntimeChannelEvent,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.infrastructure.runtime.channel_client import (
    WorkerUnavailable,
)
from app.platform.web_api import WorkspaceContext, workspace_actor_has_module_access

logger = logging.getLogger(__name__)


def _as_uuid(value: object) -> UUID:
    if isinstance(value, UUID):
        return value
    return UUID(str(value))


@dataclass(frozen=True)
class PendingDelivery:
    channel_id: UUID
    event_id: UUID
    revision: int
    platform: str
    agent_id: UUID
    agent_runtime_id: str
    channel_name: str
    prior_session: UUID | None
    session_key: str | None = None
    bot_id: UUID | None = None


class ChannelChanged(Exception):
    pass


class ConversationBusy(Exception):
    pass


def creator_can_execute(session: Session, workspace: WorkspaceContext) -> bool:
    return workspace_actor_has_module_access(
        session, tenant_id=workspace.tenant_id, workspace_id=workspace.workspace_id,
        user_id=workspace.user_id, module_code="agentscope", permission_code="agent:execute", write=True,
    )


def accepted_duplicate(session, workspace, channel_id, event):
    # A false claim also covers ignored and rejected events. Only prove an
    # actual admission, scoped to the validated, content-bound batch key.
    with channel_scope(session, workspace):
        return session.exec(
            select(RuntimeChannelEvent.id).where(
                RuntimeChannelEvent.channel_id == channel_id,
                RuntimeChannelEvent.direction == "inbound",
                RuntimeChannelEvent.external_message_id == event.message_id,
                RuntimeChannelEvent.external_sender_id == event.sender_id,
                RuntimeChannelEvent.external_chat_id == event.chat_id,
                RuntimeChannelEvent.session_key.is_not(None),
                col(RuntimeChannelEvent.status).in_(("processing", "delivered")),
            )
        ).first()


def claim(session, workspace, channel_id, revision, event: NormalizedEvent) -> PendingDelivery | None:
    may_execute = creator_can_execute(session, workspace)
    with channel_scope(session, workspace):
        channel = channel_row(session, channel_id, lock=True)
        if not channel.enabled or channel.revision != revision or channel.created_by != workspace.user_id:
            raise ChannelChanged
        prior = select(RuntimeChannelEvent).where(
            RuntimeChannelEvent.channel_id == channel_id, RuntimeChannelEvent.direction == "inbound",
        )
        if session.exec(prior.where(RuntimeChannelEvent.external_message_id == event.message_id)).first():
            return None
        log = RuntimeChannelEvent(
            tenant_id=workspace.tenant_id, workspace_id=workspace.workspace_id, channel_id=channel_id,
            direction="inbound", external_message_id=event.message_id, external_chat_id=event.chat_id,
            external_sender_id=event.sender_id, status="processing",
        )
        if event.group and channel.mention_required and not event.mentioned:
            log.status = "ignored"
            log.error_summary = "BOT_MENTION_REQUIRED"
        elif not may_execute:
            log.status = "failed"
            log.error_summary = "CHANNEL_OWNER_EXECUTION_REVOKED"
        if log.status != "processing":
            session.add(log)
            session.commit()
            return None
        route = match_route(session, channel, event)
        bound = session.exec(
            select(RuntimeBotChannel, RuntimeBot)
            .join(
                RuntimeBot,
                (RuntimeBot.id == RuntimeBotChannel.bot_id)
                & (RuntimeBot.tenant_id == RuntimeBotChannel.tenant_id)
                & (RuntimeBot.workspace_id == RuntimeBotChannel.workspace_id),
            )
            .where(
                RuntimeBotChannel.channel_id == channel_id,
                RuntimeBotChannel.owner_user_id == workspace.user_id,
                RuntimeBotChannel.enabled.is_(True),
                RuntimeBot.owner_user_id == workspace.user_id,
                RuntimeBot.status == "active",
            )
        ).first()
        bot_id: UUID | None = None
        if bound is not None:
            _binding, bot = bound
            bot_id = bot.id
            log.agent_id = bot.agent_id
            if bot.paused:
                log.status, log.error_summary = "failed", "BOT_PAUSED"
                session.add(log)
                session.commit()
                return None
        else:
            log.route_id = route.id if route else None
            log.agent_id = route.agent_id if route else channel.default_agent_id
        try:
            if bot_id is not None:
                agent = session.exec(
                    select(RuntimeResource).where(
                        RuntimeResource.id == log.agent_id,
                        RuntimeResource.resource_type == "agent",
                        RuntimeResource.resource_scope == "workspace",
                        RuntimeResource.status == "active",
                    )
                ).first()
                if agent is None:
                    raise ResourceNotFoundError("Workspace Agent is unavailable")
            else:
                agent = shared_agent(session, log.agent_id)
            if agent.config_json.get("engine")=="builtin.harness.structured_decision" and (event.group or not channel_cards.matches(secrets_for_worker(channel),event.sender_id,channel.platform)):
                log.status,log.error_summary="ignored","CHANNEL_IDENTITY_REQUIRED"
                session.add(log)
                session.commit()
                return None
        except (AgentScopeError, ValueError):
            log.status, log.error_summary = "failed", "CHANNEL_AGENT_OR_CREDENTIAL_UNAVAILABLE"
            session.add(log)
            session.commit()
            return None
        strategy = (
            route.session_strategy
            if route and bot_id is None
            else channel.session_strategy
        )
        log.session_key = conversation_key(channel, event, agent.id, strategy)
        history = prior.where(RuntimeChannelEvent.session_key == log.session_key)
        inflight = session.exec(history.where(RuntimeChannelEvent.status == "processing")).first()
        if inflight is not None:
            inflight_created = inflight.created_at
            if inflight_created.tzinfo is None:
                inflight_created = inflight_created.replace(tzinfo=UTC)
            if inflight_created > get_datetime_utc() - timedelta(minutes=3):
                raise ConversationBusy
            inflight.status, inflight.error_summary = "failed", "DELIVERY_INTERRUPTED"
            session.add(inflight)
        latest = session.exec(history.where(RuntimeChannelEvent.session_id.is_not(None)).order_by(
            col(RuntimeChannelEvent.created_at).desc(), col(RuntimeChannelEvent.id).desc(),
        ).limit(1)).first()
        prior_session = None
        if latest is not None and bot_id is None:
            bound = session.exec(select(RuntimeResource).where(
                RuntimeResource.id == latest.session_id, RuntimeResource.resource_type == "session",
                RuntimeResource.owner_user_id == workspace.user_id, RuntimeResource.status == "active",
            )).first()
            if bound and bound.config_json.get("external_channel_id") == str(channel_id):
                prior_session = bound.id
        delivery = PendingDelivery(
            channel_id,
            log.id,
            revision,
            channel.platform,
            agent.id,
            agent.runtime_resource_id,
            channel.name,
            prior_session,
            session_key=log.session_key,
            bot_id=bot_id,
        )
        session.add(log)
        session.commit()
        return delivery


async def _reply(sessions, session, workspace, pending, event, runtime, request_id, session_id):
    native_session, native_agent, _, _, _, _ = sessions._prepare_runtime_session_call(
        session, workspace=workspace, session_id=session_id,
    )
    if native_agent != pending.agent_runtime_id:
        raise ChannelChanged
    ctx = sessions._runtime_ctx(workspace=workspace, request_id=request_id)
    async with asyncio.timeout(100):
        queued = await sessions.send_message(
            session, workspace=workspace, session_id=session_id, content=event.text,
            sender_name=None, request_id=request_id, channel_id=pending.channel_id,
        )
        if queued.get("status") != "queued":
            raise RuntimeError("IM input was not queued")
        while True:
            await asyncio.sleep(0.35)
            receipt = await runtime.get_session_input_result(ctx, native_session, queued["input_message_id"], runtime_agent_id=native_agent)
            if receipt.get("state") == "finished":
                messages = await runtime.list_session_messages(ctx, native_session, runtime_agent_id=native_agent)
                reply = next((m for m in messages if m.id == receipt.get("reply_id") and m.role == "assistant"), None)
                if reply is None or reply.finished_reason != "completed":
                    raise RuntimeError("IM turn did not complete")
                text = "\n".join(block["text"] for block in reply.content if block.get("type") == "text" and isinstance(block.get("text"), str)).strip()
                if not text:
                    raise RuntimeError("IM turn did not produce a text reply")
                return text[:8000]
            if receipt.get("state") == "reply" and await runtime.get_session_status(
                ctx, native_session, runtime_agent_id=native_agent,
            ) in {"awaiting_permission", "awaiting_external_result"}:
                await runtime.interrupt_session(ctx, native_session, runtime_agent_id=native_agent)
                raise RuntimeError("IM turn requires interaction")


def _current(session, workspace, pending, *, with_secrets=False):
    if not creator_can_execute(session, workspace):
        raise ChannelChanged
    with channel_scope(session, workspace):
        row = channel_row(session, pending.channel_id)
        if not row.enabled or row.revision != pending.revision or row.created_by != workspace.user_id:
            raise ChannelChanged
        if pending.bot_id is None:
            shared_agent(session, pending.agent_id)
        else:
            binding = session.exec(
                select(RuntimeBotChannel).where(
                    RuntimeBotChannel.channel_id == pending.channel_id,
                    RuntimeBotChannel.bot_id == pending.bot_id,
                    RuntimeBotChannel.owner_user_id == workspace.user_id,
                    RuntimeBotChannel.enabled.is_(True),
                )
            ).first()
            bot = session.exec(
                select(RuntimeBot).where(
                    RuntimeBot.id == pending.bot_id,
                    RuntimeBot.owner_user_id == workspace.user_id,
                    RuntimeBot.status == "active",
                    RuntimeBot.paused.is_(False),
                )
            ).first()
            agent = session.exec(
                select(RuntimeResource).where(
                    RuntimeResource.id == pending.agent_id,
                    RuntimeResource.resource_type == "agent",
                    RuntimeResource.resource_scope == "workspace",
                    RuntimeResource.status == "active",
                )
            ).first()
            if binding is None or bot is None or agent is None:
                raise ChannelChanged
        result = secrets_for_worker(row) if with_secrets else None
    session.close()
    return result


def bind_turn_context(session, workspace, pending, event, session_id):
    if not event.turn_ref:
        return event
    with channel_scope(session, workspace):
        target = session.get(RuntimeResource, session_id, with_for_update=True)
        if (
            not target
            or target.resource_type != "session"
            or target.status != "active"
            or target.owner_user_id != workspace.user_id
            or target.config_json.get("external_channel_id") != str(pending.channel_id)
            or target.config_json.get("agent_id") != str(pending.agent_id)
        ):
            raise ChannelChanged
        target.config_json = {
            **target.config_json,
            "im_turn_ref": event.turn_ref,
            "im_channel_revision": pending.revision,
        }
        session.add(target)
        session.commit()
    if event.background and len(event.text) < 7999:
        return event.model_copy(
            update={
                "text": event.background[: 7999 - len(event.text)] + "\n" + event.text
            }
        )
    return event


async def _bot_reply(bind, workspace, pending, event, runtime, gateway, request_id):
    from app.modules.agentscope.application.bot_service import BotService

    service = BotService(runtime=runtime, gateway=gateway)
    conversation_key = pending.session_key or hashlib.sha256(
        f"{pending.channel_id}:{event.chat_id}:{event.sender_id}".encode()
    ).hexdigest()
    idempotency_key = "channel:" + hashlib.sha256(
        f"{pending.channel_id}:{event.message_id}".encode()
    ).hexdigest()
    answered_question = None
    with Session(bind) as session:
        answered_question = service.find_answered_channel_question(
            session,
            workspace=workspace,
            bot_id=pending.bot_id,
            channel_id=pending.channel_id,
            message_id=event.message_id,
        )
        if answered_question is not None:
            external = answered_question.get("external") or {}
            same_origin = (
                external.get("chat_key") == conversation_key
                and external.get("sender_id") == event.sender_id
                and (external.get("thread_id") or "")
                == (event.thread_id or "")
            )
            if not same_origin:
                return (
                    "该消息已处理，不会重复执行。",
                    pending.prior_session,
                )
        if answered_question is None:
            open_question = service.find_open_channel_question(
                session,
                workspace=workspace,
                bot_id=pending.bot_id,
                channel_id=pending.channel_id,
                chat_key=conversation_key,
                sender_id=event.sender_id,
                thread_id=event.thread_id,
            )
            if open_question is not None:
                answered_question = service.answer_channel_question(
                    session,
                    workspace=workspace,
                    bot_id=pending.bot_id,
                    channel_id=pending.channel_id,
                    chat_key=conversation_key,
                    sender_id=event.sender_id,
                    thread_id=event.thread_id,
                    answer_text=event.text,
                    answer_message_id=event.message_id,
                )
            elif service.has_open_channel_question(
                session,
                workspace=workspace,
                bot_id=pending.bot_id,
                channel_id=pending.channel_id,
                chat_key=conversation_key,
            ):
                return (
                    "当前会话有待处理的提问，请由原提问对象在原会话线程中直接答复。",
                    pending.prior_session,
                )
    if answered_question is not None and answered_question.get("resume_run_id"):
        resume_run_id = _as_uuid(answered_question["resume_run_id"])
        with Session(bind) as dispatch_session:
            result = await service.dispatch_run(
                dispatch_session,
                workspace=workspace,
                bot_id=pending.bot_id,
                run_id=resume_run_id,
                request_id=request_id,
            )
        if result is None:
            with Session(bind) as session:
                result = service.read_run(
                    session,
                    workspace=workspace,
                    bot_id=pending.bot_id,
                    run_id=resume_run_id,
                )
        with Session(bind) as session:
            conversation = service.ensure_channel_conversation(
                session,
                workspace=workspace,
                bot_id=pending.bot_id,
                channel_id=pending.channel_id,
                conversation_key=conversation_key,
                channel_name=pending.channel_name,
                external_sender_id=event.sender_id,
                external_thread_id=event.thread_id,
            )
            session_id = conversation["session_id"]
            question = next(
                (
                    item
                    for item in service.list_questions(
                        session, workspace=workspace, bot_id=pending.bot_id
                    )
                    if item.get("run_id") == result.get("id")
                    and item.get("status") == "open"
                ),
                None,
            )
        if result.get("status") == "completed":
            return str(result.get("report") or "Bot completed the task.")[:8000], session_id
        if result.get("status") == "waiting":
            return (
                f"{question['prompt']}\n请直接回复本消息继续。"
                if question
                else "Bot 正在等待你的答复，请直接回复本消息继续。"
            )[:8000], session_id
        raise RuntimeError(str(result.get("error") or "Bot resume did not complete"))
    with Session(bind) as session:
        conversation = service.ensure_channel_conversation(
            session,
            workspace=workspace,
            bot_id=pending.bot_id,
            channel_id=pending.channel_id,
            conversation_key=conversation_key,
            channel_name=pending.channel_name,
            external_sender_id=event.sender_id,
            external_thread_id=event.thread_id,
        )
        run = service.create_message_run(
            session,
            workspace=workspace,
            bot_id=pending.bot_id,
            conversation_id=_as_uuid(conversation["id"]),
            content=event.text,
            item_id=None,
            source_kind="channel",
            source_id=str(pending.channel_id),
            source_label=pending.channel_name,
            idempotency_key=idempotency_key,
        )
    result = run
    if run["status"] == "queued":
        with Session(bind) as dispatch_session:
            result = await service.dispatch_run(
                dispatch_session,
                workspace=workspace,
                bot_id=pending.bot_id,
                run_id=_as_uuid(run["id"]),
                request_id=request_id,
            )
    if result is None:
        raise RuntimeError("Bot channel run was not claimed")
    with Session(bind) as session:
        conversation = service.ensure_channel_conversation(
            session,
            workspace=workspace,
            bot_id=pending.bot_id,
            channel_id=pending.channel_id,
            conversation_key=conversation_key,
            channel_name=pending.channel_name,
            external_sender_id=event.sender_id,
            external_thread_id=event.thread_id,
        )
        session_id = conversation["session_id"]
        question = None
        if result.get("status") == "waiting":
            question = next(
                (
                    item
                    for item in service.list_questions(
                        session, workspace=workspace, bot_id=pending.bot_id
                    )
                    if item.get("run_id") == result.get("id")
                    and item.get("status") == "open"
                ),
                None,
            )
    if result.get("status") == "completed":
        reply = str(result.get("report") or "Bot completed the task.")
    elif result.get("status") == "waiting":
        reply = (
            f"{question['prompt']}\n请直接回复本消息继续。"
            if question
            else "Bot 正在等待人工答复，请直接回复本消息继续。"
        )
    else:
        raise RuntimeError(
            str(result.get("error") or "Bot execution did not complete")
        )
    return reply[:8000], session_id


async def execute_delivery(bind, workspace, pending, event, runtime, gateway, worker, request_id):
    session_id = pending.prior_session
    failure = None
    delivery_attempted = False
    started = get_datetime_utc()
    with Session(bind) as session:
        try:
            _current(session, workspace, pending)
            if pending.bot_id is not None:
                reply, session_id = await _bot_reply(
                    bind, workspace, pending, event, runtime, gateway, request_id
                )
                secrets = _current(session, workspace, pending, with_secrets=True)
                delivery_attempted = True
                await worker.deliver(
                    workspace,
                    request_id,
                    pending.channel_id,
                    pending.platform,
                    secrets,
                    event,
                    reply,
                    revision=pending.revision,
                    view=None,
                )
            else:
                sessions = SessionService(runtime=runtime, gateway=gateway)
                if session_id is None:
                    view = await sessions.create_session(
                        session, workspace=workspace, name=f"IM · {pending.channel_name}", agent_id=pending.agent_id,
                        credential_id=None, model=None, owner_display_name="", request_id=request_id,
                        channel_id=pending.channel_id,
                    )
                    session_id = view.id
                event = bind_turn_context(session, workspace, pending, event, session_id)
                reply = await _reply(sessions, session, workspace, pending, event, runtime, request_id, session_id)
                secrets = _current(session, workspace, pending, with_secrets=True)
                view=channel_cards.preview(session,workspace,pending,event,session_id,secrets)
                delivery_attempted = True
                message=await worker.deliver(workspace, request_id, pending.channel_id, pending.platform, secrets, event, reply,revision=pending.revision,view=view)
                if view and message:
                    channel_cards.bind(session,workspace,pending,event,session_id,view,message)
        except (ChannelChanged, ResourceNotFoundError):
            failure = "CHANNEL_OR_ACCESS_CHANGED"
        except WorkerUnavailable:
            failure = "PLATFORM_DELIVERY_FAILED"
        except Exception as exc:
            failure = "AGENT_TURN_FAILED"
            logger.warning("IM turn failed event=%s type=%s", pending.event_id, type(exc).__name__)
        session.rollback()
        latency = int((get_datetime_utc() - started).total_seconds() * 1000)
        with channel_scope(session, workspace):
            try:
                channel_row(session, pending.channel_id, lock=True)
            except ResourceNotFoundError:
                return
            source = session.get(RuntimeChannelEvent, pending.event_id)
            if source is None or source.status != "processing":
                return
            source.session_id = session_id
            source.status = "delivered" if delivery_attempted or failure is None else "failed"
            source.error_summary = failure if not delivery_attempted else None
            source.latency_ms = latency
            session.add(source)
            if delivery_attempted:
                session.add(RuntimeChannelEvent(
                    tenant_id=source.tenant_id, workspace_id=source.workspace_id, channel_id=source.channel_id,
                    direction="outbound", external_message_id=source.external_message_id,
                    external_chat_id=source.external_chat_id, external_sender_id=source.external_sender_id,
                    route_id=source.route_id, agent_id=source.agent_id, session_id=session_id, session_key=source.session_key,
                    status="failed" if failure else "delivered", error_summary=failure, latency_ms=latency,
                ))
            session.commit()
