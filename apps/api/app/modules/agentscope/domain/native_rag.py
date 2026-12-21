"""Synapse's public contracts for distributed knowledge bases."""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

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
    rerank_credential_id: UUID | None = None
    rerank_model: str | None = Field(default=None, max_length=160)
    chunk_size: int = Field(default=512, ge=32, le=2048)
    chunk_overlap: int = Field(default=50, ge=0, le=1024)

    @field_validator("rerank_model", mode="before")
    @classmethod
    def normalize_rerank_model(cls, value: Any) -> Any:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @model_validator(mode="after")
    def validate_config(self):
        if self.chunk_overlap >= self.chunk_size:
            raise ValueError("Chunk overlap must be smaller than the chunk size")
        if (self.rerank_credential_id is None) != (self.rerank_model is None):
            raise ValueError(
                "Rerank credential and model must both be set or both be omitted"
            )
        return self


class NativeBaseUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    scope: ResourceScope | None = None
    rerank_credential_id: UUID | None = None
    rerank_model: str | None = Field(default=None, max_length=160)

    @field_validator("rerank_model", mode="before")
    @classmethod
    def normalize_rerank_model(cls, value: Any) -> Any:
        if isinstance(value, str) and not value.strip():
            return None
        return value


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
    rerank_credential_id: UUID | None = None
    rerank_model: str | None = None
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
    use_rerank: bool | None = None


class NativeSearchHit(NativeChunkPublic):
    document_id: UUID
    score: float
    vector_score: float | None = None
    rerank_score: float | None = None


class NativeSearchResult(BaseModel):
    items: list[NativeSearchHit]
    elapsed_ms: int
    reranked: bool = False
    rerank_model: str | None = None
    rerank_error: str | None = None
