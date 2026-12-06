from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache

from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import engine as shared_engine


@lru_cache(maxsize=1)
def get_gateway_engine() -> Engine:
    """Use dedicated GATEWAY_DATABASE_URL when set, otherwise share Synapse PG engine."""
    if settings.GATEWAY_DATABASE_URL:
        return create_engine(settings.GATEWAY_DATABASE_URL, pool_pre_ping=True)
    return shared_engine


def bind_tenant_rls(session: Session, tenant_id: uuid.UUID) -> None:
    """Bind PostgreSQL session-level transaction RLS variable app.tenant_id."""
    bind = session.get_bind()
    if bind.dialect.name == "postgresql":
        session.execute(
            text("SELECT set_config('app.tenant_id', :tenant_id, true)"),
            {"tenant_id": str(tenant_id)},
        )


@contextmanager
def gateway_tenant_session(
    tenant_id: uuid.UUID,
    *,
    engine_override: Engine | None = None,
) -> Iterator[Session]:
    """Open a tenant-scoped SQLAlchemy session with PG RLS bound on every transaction."""
    eng = engine_override or get_gateway_engine()
    with Session(eng, expire_on_commit=False) as session:
        bind_tenant_rls(session, tenant_id)
        try:
            yield session
        except Exception:
            session.rollback()
            raise


def commit_and_rebind(session: Session, tenant_id: uuid.UUID) -> None:
    """Commit current transaction and immediately re-bind SET LOCAL app.tenant_id for subsequent queries."""
    session.commit()
    bind_tenant_rls(session, tenant_id)


def resolve_api_key_tenant_id(
    key_hash: str,
    *,
    engine_override: Engine | None = None,
) -> uuid.UUID | None:
    """Resolve tenant_id from a SHA-256 hashed API key under FORCE RLS via SECURITY DEFINER function."""
    eng = engine_override or get_gateway_engine()
    with Session(eng) as session:
        if eng.dialect.name == "postgresql":
            row = session.execute(
                text("SELECT gateway.resolve_api_key_tenant(:key_hash)"),
                {"key_hash": key_hash},
            ).first()
            if row is None or row[0] is None:
                return None
            return row[0] if isinstance(row[0], uuid.UUID) else uuid.UUID(str(row[0]))

        # Non-PG fallback (e.g. unit test SQLite)
        from app.modules.gateway.infrastructure.models import ApiKey

        found = (
            session.query(ApiKey.tenant_id)
            .filter(ApiKey.key_hash == key_hash, ApiKey.enabled.is_(True))
            .first()
        )
        return found[0] if found else None
