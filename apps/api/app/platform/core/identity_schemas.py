import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class OIDCConnectionDiscovery(BaseModel):
    id: uuid.UUID
    code: str
    name: str
    tenant_name: str
    login_url: str


class OIDCExchangeRequest(BaseModel):
    ticket: str = Field(min_length=32, max_length=500)


class ExternalAccountBindRequest(BaseModel):
    user_id: uuid.UUID
    current_password: str | None = Field(default=None, min_length=8, max_length=128)


class ExternalAccountProjection(BaseModel):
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
    status: str
    reason_code: str | None = None
    last_seen_at: datetime | None = None
    last_login_at: datetime | None = None
    local_user_name: str | None = None
    local_user_email: str | None = None


class ExternalAccountsPage(BaseModel):
    items: list[ExternalAccountProjection]
    total: int
    page: int
    page_size: int
