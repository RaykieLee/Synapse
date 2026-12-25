"""Stable file-asset lookup contracts for business modules."""

import uuid
from typing import Protocol

from pydantic import BaseModel, ConfigDict


class FileAssetSummary(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: uuid.UUID
    original_name: str
    content_type: str | None = None
    size: int


class SignedFileDownload(BaseModel):
    model_config = ConfigDict(frozen=True)

    file_id: uuid.UUID
    original_name: str
    content_type: str | None = None
    size: int
    download_url: str
    expires_in_seconds: int


class FileAssetDirectory(Protocol):
    def get_accessible_file(
        self, *, tenant_id: uuid.UUID, file_id: uuid.UUID
    ) -> FileAssetSummary | None: ...

    def list_accessible_files(
        self, *, tenant_id: uuid.UUID, q: str | None = None, limit: int = 50
    ) -> list[FileAssetSummary]: ...

    def issue_signed_download(
        self,
        *,
        tenant_id: uuid.UUID,
        file_id: uuid.UUID,
        expires_in_seconds: int = 300,
    ) -> SignedFileDownload | None: ...
