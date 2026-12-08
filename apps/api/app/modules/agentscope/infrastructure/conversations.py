from uuid import UUID

from sqlmodel import Session, col, func, select

from app.modules.agentscope.domain.workflows import FINAL_STATUSES
from app.modules.agentscope.infrastructure.models import AgentConversation, AgentRun

HISTORY_TURNS = 12
HISTORY_CHARACTERS = 24_000


def list_for_owner(
    session: Session,
    user_id: UUID,
    page: int,
    page_size: int,
) -> tuple[list[AgentConversation], int]:
    condition = AgentConversation.owner_id == user_id
    statement = (
        select(AgentConversation)
        .where(condition)
        .order_by(
            col(AgentConversation.updated_at).desc(), col(AgentConversation.id).desc()
        )
    )
    rows = session.exec(statement.offset((page - 1) * page_size).limit(page_size)).all()
    total = session.exec(
        select(func.count()).select_from(AgentConversation).where(condition)
    ).one()
    return list(rows), total


def get_for_owner(
    session: Session,
    conversation_id: UUID,
    user_id: UUID,
    *,
    lock: bool = False,
) -> AgentConversation | None:
    statement = select(AgentConversation).where(
        AgentConversation.id == conversation_id,
        AgentConversation.owner_id == user_id,
    )
    return session.exec(statement.with_for_update() if lock else statement).first()


def has_active_turn(session: Session, conversation: AgentConversation) -> bool:
    statement = (
        select(AgentRun.id)
        .where(
            AgentRun.conversation_id == conversation.id,
            AgentRun.owner_id == conversation.owner_id,
            col(AgentRun.status).not_in(FINAL_STATUSES),
        )
        .limit(1)
    )
    return session.exec(statement).first() is not None


def previous_messages(
    session: Session, conversation: AgentConversation
) -> list[dict[str, str]]:
    rows = session.exec(
        select(AgentRun.message, AgentRun.result)
        .where(
            AgentRun.conversation_id == conversation.id,
            AgentRun.owner_id == conversation.owner_id,
            AgentRun.status == "completed",
        )
        .order_by(col(AgentRun.created_at).desc(), col(AgentRun.id).desc())
        .limit(HISTORY_TURNS)
    ).all()
    pairs = []
    budget = HISTORY_CHARACTERS
    for message, result in rows:
        answer = (result or {}).get("text")
        if not isinstance(answer, str) or not answer:
            continue
        if len(message) + len(answer) > budget:
            if not pairs:
                pairs.append((message[: budget // 2], answer[: budget // 2]))
            break
        pairs.append((message, answer))
        budget -= len(message) + len(answer)
    return [
        {"role": role, "text": text}
        for message, answer in reversed(pairs)
        for role, text in (("user", message), ("assistant", answer))
    ]
