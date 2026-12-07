import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    DateTime,
    ForeignKeyConstraint,
    Index,
    UniqueConstraint,
    text,
)
from sqlmodel import Field, SQLModel

from app.core.clock import get_datetime_utc


class ExternalObjectBinding(SQLModel, table=True):
    __table_args__ = (
        ForeignKeyConstraint(
            ["connection_id", "tenant_id"],
            ["socialclient.id", "socialclient.tenant_id"],
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "connection_id",
            "object_type",
            "external_id",
            name="uq_external_binding_source_object",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_external_binding_id_tenant"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(foreign_key="tenant.id", index=True)
    connection_id: uuid.UUID = Field(index=True)
    object_type: str = Field(max_length=32, index=True)
    external_id: str = Field(max_length=255)
    internal_id: uuid.UUID | None = Field(default=None, index=True)
    identity_id: uuid.UUID | None = Field(
        default=None,
        foreign_key="enterpriseoidcidentity.id",
        ondelete="SET NULL",
    )
    user_no: str | None = Field(default=None, max_length=128, index=True)
    external_username: str | None = Field(default=None, max_length=255)
    email: str | None = Field(default=None, max_length=255)
    display_name: str | None = Field(default=None, max_length=255)
    external_enabled: bool = True
    source_managed: bool = True
    status: str = Field(default="linked", max_length=32)
    reason_code: str | None = Field(default=None, max_length=100)
    metadata_json: dict[str, Any] = Field(default_factory=dict, sa_type=JSON)
    last_seen_at: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))
    created_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),
    )
    updated_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),
    )


class ExternalDepartmentMembership(SQLModel, table=True):
    __table_args__ = (
        ForeignKeyConstraint(
            ["user_id", "tenant_id"],
            ["tenantmembership.user_id", "tenantmembership.tenant_id"],
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["department_id", "tenant_id"],
            ["department.id", "department.tenant_id"],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["connection_id", "tenant_id"],
            ["socialclient.id", "socialclient.tenant_id"],
            ondelete="RESTRICT",
        ),
    )

    connection_id: uuid.UUID = Field(primary_key=True)
    user_id: uuid.UUID = Field(primary_key=True)
    department_id: uuid.UUID = Field(primary_key=True)
    tenant_id: uuid.UUID = Field(index=True)
    is_primary: bool = False
    created_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),
    )


class ExternalPostMembership(SQLModel, table=True):
    __table_args__ = (
        ForeignKeyConstraint(
            ["user_id", "post_id", "tenant_id"],
            ["userpost.user_id", "userpost.post_id", "userpost.tenant_id"],
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["connection_id", "tenant_id"],
            ["socialclient.id", "socialclient.tenant_id"],
            ondelete="RESTRICT",
        ),
    )

    connection_id: uuid.UUID = Field(primary_key=True)
    user_id: uuid.UUID = Field(primary_key=True)
    post_id: uuid.UUID = Field(primary_key=True)
    tenant_id: uuid.UUID = Field(index=True)
    owns_link: bool = False
    created_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),
    )


class DirectorySyncRun(SQLModel, table=True):
    __table_args__ = (
        ForeignKeyConstraint(
            ["connection_id", "tenant_id"],
            ["socialclient.id", "socialclient.tenant_id"],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["preview_id", "tenant_id"],
            ["directorysyncrun.id", "directorysyncrun.tenant_id"],
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_directory_run_id_tenant"),
        UniqueConstraint(
            "connection_id",
            "idempotency_key",
            name="uq_directory_run_idempotency",
        ),
        Index(
            "uq_directory_run_active_connection",
            "connection_id",
            unique=True,
            postgresql_where=text("status IN ('pending', 'collecting', 'applying')"),
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(foreign_key="tenant.id", index=True)
    connection_id: uuid.UUID = Field(index=True)
    mode: str = Field(default="preview", max_length=20)
    status: str = Field(default="pending", max_length=32, index=True)
    stage: str = Field(default="queued", max_length=32)
    preview_id: uuid.UUID | None = Field(default=None)
    initiated_by: uuid.UUID | None = Field(
        default=None,
        foreign_key="user.id",
        ondelete="SET NULL",
    )
    idempotency_key: str | None = Field(default=None, max_length=128)
    stats_json: dict[str, Any] = Field(default_factory=dict, sa_type=JSON)
    snapshot_json: dict[str, Any] = Field(default_factory=dict, sa_type=JSON)
    lease_owner: str | None = Field(default=None, max_length=64)
    locked_until: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))
    heartbeat_at: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))
    attempts: int = 0
    error_code: str | None = Field(default=None, max_length=100)
    error_message: str | None = Field(default=None, max_length=500)
    created_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),
    )
    started_at: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))
    completed_at: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))


class DirectorySyncItem(SQLModel, table=True):
    __table_args__ = (
        ForeignKeyConstraint(
            ["run_id", "tenant_id"],
            ["directorysyncrun.id", "directorysyncrun.tenant_id"],
            ondelete="CASCADE",
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(foreign_key="tenant.id", index=True)
    run_id: uuid.UUID = Field(index=True)
    object_type: str = Field(max_length=32)
    external_id: str = Field(max_length=255)
    display_name: str | None = Field(default=None, max_length=255)
    internal_id: uuid.UUID | None = None
    action: str = Field(max_length=32)
    status: str = Field(default="pending", max_length=32)
    reason_code: str | None = Field(default=None, max_length=100)
    message: str | None = Field(default=None, max_length=500)
    before_json: dict[str, Any] = Field(default_factory=dict, sa_type=JSON)
    after_json: dict[str, Any] = Field(default_factory=dict, sa_type=JSON)
    created_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),
    )
