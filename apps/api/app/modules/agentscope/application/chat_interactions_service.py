"""Native AgentScope 2.0.13 chat interactions: AskUser, queue, background tasks."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from typing import Any

from sqlmodel import Session, select

from app.modules.agentscope.application.credential_service import (
    decode_bound_gateway_key,
    get_actor_runtime_owner,
    push_short_lived_execution_token,
    resolve_visible_credential_in_uow,
)
from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    GatewayModelClient,
    RuntimeRequestContext,
    RuntimeToolExecutionResult,
)
from app.modules.agentscope.application.tool_policy_service import (
    build_tool_policy_header_in_uow,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeValidationError,
    ResourceNotFoundError,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.platform.web_api import (
    WorkspaceContext,
    WorkspaceUnitOfWork,
)

ASK_USER_TOOL_NAME = "AskUser"


def _queue_item_id(item_id: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", item_id):
        raise AgentScopeValidationError(
            "Invalid queued message identifier", code="INVALID_QUEUE_ITEM_ID"
        )
    return item_id


@dataclass(frozen=True, slots=True)
class AskUserSubmissionResult:
    session_id: uuid.UUID
    reply_id: str
    status: str
    request_id: str


class ChatInteractionsService:
    """Session-scoped interactions bridging Synapse to native 2.0.13 routes."""

    def __init__(
        self,
        *,
        runtime: AgentRuntimePort,
        gateway: GatewayModelClient | None = None,
    ) -> None:
        self._runtime = runtime
        self._gateway = gateway

    def _ctx(
        self,
        *,
        workspace: WorkspaceContext,
        request_id: str,
        tool_policy_json: str = "",
        bot_id: uuid.UUID | None = None,
        bot_memory_enabled: bool = True,
    ) -> RuntimeRequestContext:
        return RuntimeRequestContext(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            actor_user_id=workspace.user_id,
            runtime_owner_id=get_actor_runtime_owner(workspace),
            workspace_owner_id=workspace_owner_id(
                workspace.tenant_id, workspace.workspace_id
            ),
            request_id=request_id,
            tool_policy_json=tool_policy_json,
            bot_id=bot_id,
            bot_memory_enabled=bot_memory_enabled,
        )

    def _resolve_session(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        for_resume: bool = False,
    ) -> tuple[
        str,
        str,
        str,
        tuple[str, str, str, str] | None,
        uuid.UUID | None,
        bool,
    ]:
        """Return (runtime_session_id, runtime_agent_id, tool_policy_json, cred)."""
        cred_binding: tuple[str, str, str, str] | None = None
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = db_session.exec(
                select(RuntimeResource).where(
                    RuntimeResource.id == session_id,
                    RuntimeResource.resource_type == "session",
                )
            ).first()
            if (
                record is None
                or record.resource_scope != "personal"
                or record.owner_user_id != workspace.user_id
            ):
                raise ResourceNotFoundError(
                    "该会话不存在、已被删除，或不属于当前账号与工作空间",
                    code="SESSION_NOT_FOUND",
                )
            cfg = record.config_json if isinstance(record.config_json, dict) else {}
            runtime_agent_id = str(cfg.get("runtime_agent_id") or "").strip()
            raw_bot_id = cfg.get("bot_id")
            try:
                bot_id = uuid.UUID(str(raw_bot_id)) if raw_bot_id else None
            except ValueError:
                bot_id = None
            bot_memory_enabled = cfg.get("bot_memory_enabled") is not False
            if not runtime_agent_id:
                raise ResourceNotFoundError(
                    "该会话未绑定可用智能体", code="AGENT_NOT_FOUND"
                )
            if not for_resume:
                return (
                    record.runtime_resource_id,
                    runtime_agent_id,
                    "",
                    None,
                    bot_id,
                    bot_memory_enabled,
                )
            policy_header = build_tool_policy_header_in_uow(db_session)
            raw_cred_id = cfg.get("credential_id") or cfg.get("managed_credential_id")
            parsed_cred_id: uuid.UUID | None = None
            if raw_cred_id:
                try:
                    parsed_cred_id = uuid.UUID(str(raw_cred_id))
                except ValueError:
                    parsed_cred_id = None
            if parsed_cred_id is not None:
                try:
                    cred = resolve_visible_credential_in_uow(
                        db_session, workspace=workspace, credential_id=parsed_cred_id
                    )
                    cred_binding = (
                        decode_bound_gateway_key(cred),
                        cred.runtime_owner_id,
                        cred.runtime_credential_id,
                        cred.name,
                    )
                except ResourceNotFoundError:
                    cred_binding = None
            return (
                record.runtime_resource_id,
                runtime_agent_id,
                policy_header,
                cred_binding,
                bot_id,
                bot_memory_enabled,
            )

    async def _refresh_credential(
        self,
        *,
        workspace: WorkspaceContext,
        cred_binding: tuple[str, str, str, str] | None,
        request_id: str,
    ) -> None:
        if cred_binding is None or self._gateway is None:
            return
        raw_api_key, runtime_owner_id, runtime_cred_id, cred_name = cred_binding
        await push_short_lived_execution_token(
            runtime=self._runtime,
            gateway=self._gateway,
            workspace=workspace,
            runtime_owner_id=runtime_owner_id,
            runtime_credential_id=runtime_cred_id,
            credential_name=cred_name,
            raw_api_key=raw_api_key,
            request_id=request_id,
        )

    async def submit_external_result(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        reply_id: str,
        tool_call_id: str,
        tool_name: str,
        answers: list[dict[str, Any]],
        output: str,
        request_id: str,
    ) -> AskUserSubmissionResult:
        cleaned_reply = (reply_id or "").strip()
        if not cleaned_reply or len(cleaned_reply) > 128:
            raise AgentScopeValidationError(
                "外部工具结果缺少 reply_id", code="INVALID_REPLY_ID"
            )
        cleaned_call_id = (tool_call_id or "").strip()
        if not cleaned_call_id or len(cleaned_call_id) > 128:
            raise AgentScopeValidationError(
                "外部工具结果缺少 tool_call_id", code="INVALID_TOOL_CALL_ID"
            )
        if not answers:
            raise AgentScopeValidationError(
                "AskUser 回答不能为空", code="EMPTY_ASK_USER_ANSWERS"
            )
        metadata = {"answers": self._normalize_answers(answers)}
        resolved_tool_name = (tool_name or ASK_USER_TOOL_NAME).strip()[:160]
        output_text = output.strip() or self._render_answer_text(metadata["answers"])

        (
            runtime_session_id,
            runtime_agent_id,
            tool_policy_json,
            cred_binding,
            bot_id,
            bot_memory_enabled,
        ) = self._resolve_session(
            db_session,
            workspace=workspace,
            session_id=session_id,
            for_resume=True,
        )
        db_session.close()
        await self._refresh_credential(
            workspace=workspace, cred_binding=cred_binding, request_id=request_id
        )
        ctx = self._ctx(
            workspace=workspace,
            request_id=request_id,
            tool_policy_json=tool_policy_json,
            bot_id=bot_id,
            bot_memory_enabled=bot_memory_enabled,
        )
        await self._runtime.submit_external_execution_result(
            ctx,
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            reply_id=cleaned_reply,
            execution_results=[
                RuntimeToolExecutionResult(
                    id=cleaned_call_id,
                    name=resolved_tool_name,
                    output=output_text,
                    state="success",
                    metadata=metadata,
                )
            ],
        )
        return AskUserSubmissionResult(
            session_id=session_id,
            reply_id=cleaned_reply,
            status="accepted",
            request_id=request_id,
        )

    @staticmethod
    def _normalize_answers(answers: list[dict[str, Any]]) -> list[dict[str, Any]]:
        normalized: list[dict[str, Any]] = []
        for raw in answers:
            if not isinstance(raw, dict):
                continue
            question = str(raw.get("question") or "")
            selected = [str(item) for item in (raw.get("selected") or [])]
            other_raw = raw.get("other")
            other = other_raw.strip() or None if isinstance(other_raw, str) else None
            if (
                not question.strip()
                or not (selected or other)
                or any(not label.strip() for label in selected)
            ):
                raise AgentScopeValidationError(
                    "请回答所有问题。", code="EMPTY_ASK_USER_ANSWER"
                )
            normalized.append(
                {"question": question, "selected": selected, "other": other}
            )
        return normalized

    @staticmethod
    def _render_answer_text(answers: list[dict[str, Any]]) -> str:
        lines: list[str] = []
        for answer in answers:
            chosen = answer.get("selected") or []
            other = answer.get("other")
            value = ", ".join(chosen) if chosen else (other or "(no answer)")
            if other and chosen:
                value = f"{value}; other: {other}"
            lines.append(f"{answer['question']} -> {value}")
        return "\n".join(lines)[:16000]

    async def get_queue(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        request_id: str,
    ) -> list[dict[str, Any]]:
        (
            runtime_session_id,
            runtime_agent_id,
            _,
            _,
            bot_id,
            bot_memory_enabled,
        ) = self._resolve_session(db_session, workspace=workspace, session_id=session_id)
        db_session.close()
        return await self._runtime.get_chat_queue(
            self._ctx(
                workspace=workspace,
                request_id=request_id,
                bot_id=bot_id,
                bot_memory_enabled=bot_memory_enabled,
            ),
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
        )

    async def reorder_queue(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        item_ids: list[str],
        request_id: str,
    ) -> list[dict[str, Any]]:
        (
            runtime_session_id,
            runtime_agent_id,
            _,
            _,
            bot_id,
            bot_memory_enabled,
        ) = self._resolve_session(db_session, workspace=workspace, session_id=session_id)
        db_session.close()
        return await self._runtime.reorder_chat_queue(
            self._ctx(
                workspace=workspace,
                request_id=request_id,
                bot_id=bot_id,
                bot_memory_enabled=bot_memory_enabled,
            ),
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            item_ids=item_ids,
        )

    async def steer_queue_item(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        item_id: str,
        reply_id: str,
        request_id: str,
    ) -> list[dict[str, Any]]:
        (
            runtime_session_id,
            runtime_agent_id,
            _,
            _,
            bot_id,
            bot_memory_enabled,
        ) = self._resolve_session(db_session, workspace=workspace, session_id=session_id)
        db_session.close()
        return await self._runtime.steer_chat_queue_item(
            self._ctx(
                workspace=workspace,
                request_id=request_id,
                bot_id=bot_id,
                bot_memory_enabled=bot_memory_enabled,
            ),
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            item_id=_queue_item_id(item_id),
            reply_id=reply_id,
        )

    async def update_queue_item(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        item_id: str,
        content: str,
        sender_name: str | None,
        request_id: str,
    ) -> list[dict[str, Any]]:
        cleaned = content.strip()
        if not cleaned:
            raise AgentScopeValidationError(
                "排队消息内容不能为空", code="EMPTY_QUEUE_MESSAGE"
            )
        (
            runtime_session_id,
            runtime_agent_id,
            _,
            _,
            bot_id,
            bot_memory_enabled,
        ) = self._resolve_session(db_session, workspace=workspace, session_id=session_id)
        db_session.close()
        return await self._runtime.update_chat_queue_item(
            self._ctx(
                workspace=workspace,
                request_id=request_id,
                bot_id=bot_id,
                bot_memory_enabled=bot_memory_enabled,
            ),
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            item_id=_queue_item_id(item_id),
            input_payload={
                "role": "user",
                "name": sender_name or "User",
                "content": [{"type": "text", "text": cleaned}],
            },
        )

    async def delete_queue_item(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        item_id: str,
        request_id: str,
    ) -> list[dict[str, Any]]:
        (
            runtime_session_id,
            runtime_agent_id,
            _,
            _,
            bot_id,
            bot_memory_enabled,
        ) = self._resolve_session(db_session, workspace=workspace, session_id=session_id)
        db_session.close()
        return await self._runtime.delete_chat_queue_item(
            self._ctx(
                workspace=workspace,
                request_id=request_id,
                bot_id=bot_id,
                bot_memory_enabled=bot_memory_enabled,
            ),
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            item_id=_queue_item_id(item_id),
        )

    async def list_background_tasks(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID | None,
        request_id: str,
    ) -> list[dict[str, Any]]:
        runtime_session_id: str | None = None
        if session_id is not None:
            runtime_session_id, _, _, _, _, _ = self._resolve_session(
                db_session, workspace=workspace, session_id=session_id
            )
            db_session.close()
        return await self._runtime.list_background_tasks(
            self._ctx(workspace=workspace, request_id=request_id),
            session_id=runtime_session_id,
        )

    async def get_background_task(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        task_id: str,
        request_id: str,
        cancel: bool = False,
    ) -> dict[str, Any]:
        cleaned = (task_id or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", cleaned):
            raise AgentScopeValidationError(
                "后台任务标识无效", code="INVALID_BACKGROUND_TASK_ID"
            )
        db_session.close()
        return await self._runtime.get_background_task(
            self._ctx(workspace=workspace, request_id=request_id),
            task_id=cleaned,
            cancel=cancel,
        )
