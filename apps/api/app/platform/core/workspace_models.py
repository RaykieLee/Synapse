import re
import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy import (
    JSON,
    Column,
    DateTime,
    ForeignKeyConstraint,
    String,
    UniqueConstraint,
    text,
)
from sqlmodel import Field, SQLModel

from app.core.clock import get_datetime_utc
from app.core.tenancy_constants import DEFAULT_TENANT_ID

WORKSPACE_SLUG_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$")


class WorkspaceStatus(StrEnum):
    ACTIVE = "active"
    ARCHIVED = "archived"


class WorkspaceRole(StrEnum):
    OWNER = "owner"
    ADMIN = "admin"
    MEMBER = "member"
    VIEWER = "viewer"


class WorkspaceMembershipStatus(StrEnum):
    ACTIVE = "active"
    SUSPENDED = "suspended"
    REMOVED = "removed"


class WorkspaceBase(SQLModel):
    slug: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=100)
    icon: str | None = Field(default=None, max_length=100)
    description: str | None = Field(default=None, max_length=500)


class Workspace(WorkspaceBase, table=True):
    __table_args__ = (
        UniqueConstraint("tenant_id", "slug", name="uq_workspace_tenant_slug"),
        UniqueConstraint("id", "tenant_id", name="uq_workspace_id_tenant_id"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(
        default=DEFAULT_TENANT_ID,
        foreign_key="tenant.id",
        index=True,
        ondelete="CASCADE",
    )
    status: WorkspaceStatus = Field(
        default=WorkspaceStatus.ACTIVE,
        sa_type=String(32),
        index=True,
    )
    is_default: bool = Field(default=False)
    settings_json: dict[str, Any] = Field(
        default_factory=dict,
        sa_column=Column(JSON, nullable=False, server_default=text("'{}'::json")),
    )
    created_by: uuid.UUID | None = Field(
        default=None,
        foreign_key="user.id",
        ondelete="SET NULL",
    )
    created_at: datetime | None = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore
    )
    updated_at: datetime | None = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore
    )


class WorkspaceMembership(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint(
            "workspace_id",
            "user_id",
            name="uq_workspacemembership_workspace_user",
        ),
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_workspacemembership_workspace_tenant",
            ondelete="CASCADE",
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(default=DEFAULT_TENANT_ID, index=True)
    workspace_id: uuid.UUID = Field(index=True)
    user_id: uuid.UUID = Field(
        foreign_key="user.id",
        index=True,
        ondelete="CASCADE",
    )
    role: WorkspaceRole = Field(
        default=WorkspaceRole.MEMBER,
        sa_type=String(32),
    )
    status: WorkspaceMembershipStatus = Field(
        default=WorkspaceMembershipStatus.ACTIVE,
        sa_type=String(32),
        index=True,
    )
    joined_at: datetime | None = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore
    )
    created_at: datetime | None = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore
    )
    updated_at: datetime | None = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore
    )


class WorkspaceCreate(WorkspaceBase):
    settings_json: dict[str, Any] = Field(default_factory=dict)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Workspace name cannot be empty")
        return normalized

    @field_validator("slug")
    @classmethod
    def validate_slug(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not WORKSPACE_SLUG_PATTERN.fullmatch(normalized):
            raise ValueError(
                "Slug must contain only lowercase letters, numbers, and hyphens"
            )
        return normalized


class WorkspaceUpdate(SQLModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    icon: str | None = Field(default=None, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    status: WorkspaceStatus | None = None
    settings_json: dict[str, Any] | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        if not normalized:
            raise ValueError("Workspace name cannot be empty")
        return normalized


class WorkspacePublic(WorkspaceBase):
    id: uuid.UUID
    tenant_id: uuid.UUID
    status: WorkspaceStatus
    is_default: bool
    settings_json: dict[str, Any] = Field(default_factory=dict)
    my_role: WorkspaceRole
    member_count: int = 0
    active_owner_count: int = 0
    item_count: int | None = None
    created_by: uuid.UUID | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


class WorkspacesPublic(SQLModel):
    items: list[WorkspacePublic]
    total: int
    page: int
    page_size: int


class WorkspaceMemberUpsert(SQLModel):
    role: WorkspaceRole
    status: WorkspaceMembershipStatus | None = None


class WorkspaceMemberPublic(SQLModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    tenant_id: uuid.UUID
    user_id: uuid.UUID
    email: str
    full_name: str | None = None
    role: WorkspaceRole
    status: WorkspaceMembershipStatus
    joined_at: datetime | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


class WorkspaceMembersPublic(SQLModel):
    items: list[WorkspaceMemberPublic]
    total: int
    page: int
    page_size: int


class WorkspaceMemberCandidatePublic(SQLModel):
    user_id: uuid.UUID
    email: str
    full_name: str | None = None
    avatar_url: str | None = None
    existing_role: WorkspaceRole | None = None
    existing_status: WorkspaceMembershipStatus | None = None


class WorkspaceMemberCandidatesPublic(SQLModel):
    items: list[WorkspaceMemberCandidatePublic]
    total: int
    page: int
    page_size: int


class WorkspaceOrganizationDepartment(BaseModel):
    id: uuid.UUID
    parent_id: uuid.UUID | None
    name: str


class WorkspaceOrganizationMember(BaseModel):
    user_id: uuid.UUID
    email: str
    full_name: str | None
    department_ids: list[uuid.UUID]


class WorkspaceMemberOrganization(BaseModel):
    name: str
    departments: list[WorkspaceOrganizationDepartment]
    members: list[WorkspaceOrganizationMember]


class WorkspaceMemberBatchAdd(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_ids: set[uuid.UUID] = Field(min_length=1)
    role: Literal["admin", "member", "viewer"]


class WorkspaceMemberBatchResult(BaseModel):
    added: int
    skipped: int


class WorkspaceTransferOwnershipRequest(SQLModel):
    new_owner_user_id: uuid.UUID
