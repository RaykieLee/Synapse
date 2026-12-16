"""Platform implementation of the public file-asset directory."""

import hashlib
import hmac
import time
import uuid

from sqlmodel import Session, col, select

from app.core.config import settings
from app.platform.infra.file_models import FileAsset
from app.platform.infra.storage_impl import (
    get_presigned_download_url,
    get_presigned_url_expire_seconds,
)
from app.platform.public_api.files import FileAssetSummary, SignedFileDownload


def compute_file_download_signature(
    *, tenant_id: uuid.UUID, file_id: uuid.UUID, exp: int
) -> str:
    msg = f"{tenant_id}:{file_id}:{exp}".encode()
    return hmac.new(
        settings.SECRET_KEY.encode("utf-8"),
        msg,
        hashlib.sha256,
    ).hexdigest()


def verify_file_download_signature(
    *,
    tenant_id: uuid.UUID,
    file_id: uuid.UUID,
    exp: int | None,
    sig: str | None,
    now: int | None = None,
) -> bool:
    if exp is None or not sig:
        return False
    current_ts = int(time.time()) if now is None else now
    if exp < current_ts:
        return False
    expected = compute_file_download_signature(
        tenant_id=tenant_id, file_id=file_id, exp=exp
    )
    return hmac.compare_digest(expected.lower(), sig.strip().lower())


class SqlFileAssetDirectory:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get_accessible_file(
        self, *, tenant_id: uuid.UUID, file_id: uuid.UUID
    ) -> FileAssetSummary | None:
        asset = self._session.exec(
            select(FileAsset).where(
                FileAsset.id == file_id,
                FileAsset.tenant_id == tenant_id,
            )
        ).first()
        if asset is None:
            return None
        return FileAssetSummary(
            id=asset.id,
            original_name=asset.original_name,
            content_type=asset.content_type,
            size=asset.size,
        )

    def list_accessible_files(
        self, *, tenant_id: uuid.UUID, q: str | None = None, limit: int = 50
    ) -> list[FileAssetSummary]:
        bounded_limit = max(1, min(limit, 100))
        stmt = select(FileAsset).where(FileAsset.tenant_id == tenant_id)
        if q and q.strip():
            stmt = stmt.where(col(FileAsset.original_name).ilike(f"%{q.strip()}%"))
        rows = self._session.exec(
            stmt.order_by(col(FileAsset.created_at).desc()).limit(bounded_limit)
        ).all()
        return [
            FileAssetSummary(
                id=row.id,
                original_name=row.original_name,
                content_type=row.content_type,
                size=row.size,
            )
            for row in rows
        ]

    def issue_signed_download(
        self,
        *,
        tenant_id: uuid.UUID,
        file_id: uuid.UUID,
        expires_in_seconds: int = 300,
    ) -> SignedFileDownload | None:
        asset = self._session.exec(
            select(FileAsset).where(
                FileAsset.id == file_id,
                FileAsset.tenant_id == tenant_id,
            )
        ).first()
        if asset is None:
            return None

        ttl = max(30, min(expires_in_seconds, 3600))
        exp_ts = int(time.time()) + ttl
        sig = compute_file_download_signature(
            tenant_id=tenant_id, file_id=file_id, exp=exp_ts
        )
        local_signed_url = f"/api/v1/files/{asset.id}/download?exp={exp_ts}&sig={sig}"
        if asset.storage_provider == "s3":
            download_url = get_presigned_download_url(
                storage_provider=asset.storage_provider,
                storage_path=asset.storage_path,
                fallback_url=local_signed_url,
                session=self._session,
                tenant_id=tenant_id,
            )
            resolved_ttl = get_presigned_url_expire_seconds(self._session, tenant_id)
        else:
            download_url = local_signed_url
            resolved_ttl = ttl

        return SignedFileDownload(
            file_id=asset.id,
            original_name=asset.original_name,
            content_type=asset.content_type,
            size=asset.size,
            download_url=download_url,
            expires_in_seconds=resolved_ttl,
        )
