"""Synapse's public contracts for distributed knowledge bases."""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.modules.agentscope.public_api.contracts import ResourceScope

MAX_DOCUMENT_BYTES = 20 * 1024 * 1024
MEDIA_TYPES = {
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".csv": "text/csv",
    ".json": "application/json",
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


class RagBinding(BaseModel):
    model_config = ConfigDict(extra="forbid")
    knowledge_base_ids: list[UUID] = Field(default_factory=list, max_length=10)
    automatic: bool = True
    active: bool = True


class NativeBaseCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    scope: ResourceScope = "personal"
    embedding_credential_id: UUID
    embedding_model: str = Field(min_length=1, max_length=160)
    chunk_size: int = Field(default=512, ge=32, le=2048)
    chunk_overlap: int = Field(default=50, ge=0, le=1024)

    @model_validator(mode="after")
    def validate_overlap(self):
        if self.chunk_overlap >= self.chunk_size:
            raise ValueError("Chunk overlap must be smaller than the chunk size")
        return self


class NativeBaseUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    scope: ResourceScope | None = None


class NativeBaseStats(BaseModel):
    document_count: int = 0
    chunk_count: int = 0
    pending: int = 0
    indexing: int = 0
    ready: int = 0
    failed: int = 0


class NativeBasePublic(BaseModel):
    id: UUID
    name: str
    description: str
    resource_type: Literal["KNOWLEDGE_BASE"] = "KNOWLEDGE_BASE"
    scope: ResourceScope
    owner_display_name: str
    embedding_credential_id: UUID
    embedding_model: str
    embedding_dimensions: int
    chunk_size: int
    chunk_overlap: int
    can_edit: bool
    stats: NativeBaseStats | None = None
    updated_at: datetime


class Page(BaseModel):
    total: int
    page: int
    page_size: int


class NativeBasePage(Page):
    items: list[NativeBasePublic]


class NativeDocumentPublic(BaseModel):
    id: UUID
    filename: str
    size: int = 0
    content_type: str | None = None
    status: Literal["pending", "indexing", "ready", "failed"]
    error: str | None = None
    chunk_count: int = 0
    updated_at: datetime | None = None


class NativeDocumentPage(Page):
    items: list[NativeDocumentPublic]


class NativeChunkPublic(BaseModel):
    chunk_index: int
    source: str
    text: str
    metadata: dict[str, Any]


class NativeChunkPage(Page):
    items: list[NativeChunkPublic]


class NativeSearchRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    query: str = Field(min_length=1, max_length=4000)
    top_k: int = Field(default=5, ge=1, le=50)
    score_threshold: float | None = Field(default=None, ge=-1, le=1)


class NativeSearchHit(NativeChunkPublic):
    document_id: UUID
    score: float


class NativeSearchResult(BaseModel):
    items: list[NativeSearchHit]
    elapsed_ms: int
