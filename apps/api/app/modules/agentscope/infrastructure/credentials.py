from uuid import UUID

from sqlmodel import Session, col, select

from app.modules.agentscope.application.schemas import GatewayAuthorization
from app.modules.agentscope.infrastructure.models import AgentCredential
from app.modules.agentscope.infrastructure.secrets import encrypt_run_key

MAX_SAVED_CREDENTIALS = 50


def list_credentials(session: Session, owner_id: UUID) -> list[AgentCredential]:
    return list(
        session.exec(
            select(AgentCredential)
            .where(AgentCredential.owner_id == owner_id)
            .order_by(col(AgentCredential.title), col(AgentCredential.id))
            .limit(MAX_SAVED_CREDENTIALS)
        ).all()
    )


def get_credential(
    session: Session, credential_id: UUID, owner_id: UUID
) -> AgentCredential | None:
    return session.exec(
        select(AgentCredential).where(
            AgentCredential.id == credential_id,
            AgentCredential.owner_id == owner_id,
        )
    ).first()


def encrypted_key(
    session: Session, owner_id: UUID, source: GatewayAuthorization
) -> str | None:
    if source.gateway_key is not None:
        return encrypt_run_key(source.gateway_key.get_secret_value().strip())
    if source.credential_id is None:
        return None
    credential = get_credential(session, source.credential_id, owner_id)
    return credential.gateway_key_encrypted if credential else None
