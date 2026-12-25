import uuid
from datetime import datetime
from typing import Any, Literal

from sqlmodel import SQLModel


class DirectorySyncRequest(SQLModel):
    mode: Literal["preview", "apply"] = "preview"
    preview_id: uuid.UUID | None = None
    idempotency_key: str | None = None


class DirectorySyncAccepted(SQLModel):
    id: uuid.UUID
    connection_id: uuid.UUID
    mode: str
    status: str
    stage: str
    preview_id: uuid.UUID | None = None
    created_at: datetime


class DirectorySyncRunPublic(DirectorySyncAccepted):
    stats_json: dict[str, Any]
    error_code: str | None = None
    error_message: str | None = None
    attempts: int
    started_at: datetime | None = None
    completed_at: datetime | None = None


class DirectorySyncRunsPublic(SQLModel):
    items: list[DirectorySyncRunPublic]
    total: int
    page: int
    page_size: int


class DirectorySyncItemPublic(SQLModel):
    object_type: str
    external_id: str
    display_name: str | None = None
    internal_id: uuid.UUID | None = None
    action: str
    status: str
    reason_code: str | None = None
    message: str | None = None
    before_json: dict[str, Any]
    after_json: dict[str, Any]


class DirectorySyncItemsPublic(SQLModel):
    items: list[DirectorySyncItemPublic]
    total: int
    page: int
    page_size: int


class DirectorySourcePublic(SQLModel):
    id: uuid.UUID
    connection_id: uuid.UUID
    connection_name: str
    object_type: str
    external_id: str
    internal_id: uuid.UUID | None = None
    identity_id: uuid.UUID | None = None
    user_no: str | None = None
    external_username: str | None = None
    email: str | None = None
    display_name: str | None = None
    external_enabled: bool
    source_managed: bool = True
    status: str
    reason_code: str | None = None
    last_seen_at: datetime | None = None


class DirectoryMetadataPublic(SQLModel):
    items: list[DirectorySourcePublic]


class DirectoryUserDetailPublic(SQLModel):
    user_id: uuid.UUID
    departments: list[DirectorySourcePublic]
    posts: list[DirectorySourcePublic]
