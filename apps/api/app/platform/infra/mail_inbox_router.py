"""Tenant inbox queries, flag changes and safe attachment download."""

import uuid
from datetime import datetime
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlmodel import col, func, select

from app.api.deps import (
    CurrentTenant,
    SessionDep,
    normalize_pagination,
    require_permission,
)
from app.platform.infra.mail_models import (
    MailAccount,
    MailSyncRecord,
    ReceivedMail,
    ReceivedMailAttachment,
)

router = APIRouter(
    prefix="/inbox",
    dependencies=[Depends(require_permission("system:mail-inbox:list"))],
)


class InboxItem(BaseModel, from_attributes=True):
    id: uuid.UUID
    account_id: uuid.UUID
    sender: str
    recipients: str
    subject: str
    received_at: datetime
    historical: bool
    read: bool
    starred: bool
    archived: bool
    deleted: bool


class InboxPage(BaseModel):
    items: list[InboxItem]
    total: int
    page: int
    page_size: int


class AttachmentItem(BaseModel, from_attributes=True):
    id: uuid.UUID
    filename: str
    content_type: str


class InboxDetail(InboxItem):
    body: str
    attachments: list[AttachmentItem]


class InboxBatchUpdate(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=100)
    action: Literal[
        "read", "unread", "star", "unstar", "archive", "unarchive", "delete", "restore"
    ]


class InboxBatchResult(BaseModel):
    updated: list[uuid.UUID]
    unavailable: list[uuid.UUID]


class InboxSyncItem(BaseModel, from_attributes=True):
    id: uuid.UUID
    account_id: uuid.UUID
    recorded_at: datetime
    status: str
    imported: int
    skipped: int


class InboxSyncPage(BaseModel):
    items: list[InboxSyncItem]
    total: int
    page: int
    page_size: int


class InboxMailbox(BaseModel):
    id: uuid.UUID
    name: str


@router.get("/mailboxes", response_model=list[InboxMailbox])
def list_inbox_mailboxes(
    session: SessionDep, context: CurrentTenant
) -> list[InboxMailbox]:
    rows = session.exec(
        select(MailAccount.id, MailAccount.name)
        .where(MailAccount.tenant_id == context.tenant_id)
        .order_by(col(MailAccount.name), col(MailAccount.id))
    ).all()
    return [InboxMailbox(id=account_id, name=name) for account_id, name in rows]


@router.get("", response_model=InboxPage)
def list_inbox(
    session: SessionDep,
    context: CurrentTenant,
    page: int = 1,
    page_size: int = 20,
    keyword: str = "",
    folder: Literal["inbox", "archive", "trash"] = "inbox",
    account_id: uuid.UUID | None = None,
    unread: bool = False,
    starred: bool = False,
    received_from: datetime | None = None,
    received_before: datetime | None = None,
) -> InboxPage:
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    if any(
        value and value.utcoffset() is None
        for value in (received_from, received_before)
    ):
        raise HTTPException(status_code=422, detail="Date filters require a time zone")
    conditions = [
        ReceivedMail.tenant_id == context.tenant_id,
        col(ReceivedMail.deleted).is_(folder == "trash"),
    ]
    if folder != "trash":
        conditions.append(col(ReceivedMail.archived).is_(folder == "archive"))
    if account_id:
        conditions.append(ReceivedMail.account_id == account_id)
    if unread:
        conditions.append(col(ReceivedMail.read).is_(False))
    if starred:
        conditions.append(col(ReceivedMail.starred).is_(True))
    if received_from:
        conditions.append(ReceivedMail.received_at >= received_from)
    if received_before:
        conditions.append(ReceivedMail.received_at < received_before)
    keyword = keyword.strip()[:200]
    if keyword:
        conditions.append(
            or_(
                *(
                    col(field).icontains(keyword, autoescape=True)
                    for field in (
                        ReceivedMail.subject,
                        ReceivedMail.sender,
                        ReceivedMail.recipients,
                        ReceivedMail.body,
                    )
                )
            )
        )
    total = session.exec(
        select(func.count()).select_from(ReceivedMail).where(*conditions)
    ).one()
    rows = session.exec(
        select(ReceivedMail)
        .where(*conditions)
        .order_by(col(ReceivedMail.received_at).desc(), col(ReceivedMail.id).desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return InboxPage(
        items=[InboxItem.model_validate(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/synchronization", response_model=InboxSyncPage)
def list_synchronization(
    session: SessionDep,
    context: CurrentTenant,
    page: int = 1,
    page_size: int = 20,
    account_id: uuid.UUID | None = None,
) -> InboxSyncPage:
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    scope = [MailSyncRecord.tenant_id == context.tenant_id]
    if account_id:
        scope.append(MailSyncRecord.account_id == account_id)
    total = session.exec(
        select(func.count()).select_from(MailSyncRecord).where(*scope)
    ).one()
    rows = session.exec(
        select(MailSyncRecord)
        .where(*scope)
        .order_by(col(MailSyncRecord.recorded_at).desc(), col(MailSyncRecord.id).desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return InboxSyncPage(
        items=[InboxSyncItem.model_validate(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.patch(
    "/flags",
    response_model=InboxBatchResult,
    dependencies=[Depends(require_permission("system:mail-inbox:update"))],
)
def update_mail_flags(
    session: SessionDep,
    context: CurrentTenant,
    data: InboxBatchUpdate,
) -> InboxBatchResult:
    ids = list(dict.fromkeys(data.ids))
    changes = {
        "read": ("read", True),
        "unread": ("read", False),
        "star": ("starred", True),
        "unstar": ("starred", False),
        "archive": ("archived", True),
        "unarchive": ("archived", False),
        "delete": ("deleted", True),
        "restore": ("deleted", False),
    }
    rows = session.exec(
        select(ReceivedMail)
        .where(
            ReceivedMail.tenant_id == context.tenant_id, col(ReceivedMail.id).in_(ids)
        )
        .order_by(col(ReceivedMail.id))
        .with_for_update()
    ).all()
    field, value = changes[data.action]
    updated = set()
    for row in rows:
        if row.deleted and data.action not in {"restore", "delete"}:
            continue
        setattr(row, field, value)
        session.add(row)
        updated.add(row.id)
    session.commit()
    return InboxBatchResult(
        updated=[row_id for row_id in ids if row_id in updated],
        unavailable=[row_id for row_id in ids if row_id not in updated],
    )


@router.get("/{mail_id}", response_model=InboxDetail)
def read_inbox_message(
    session: SessionDep, context: CurrentTenant, mail_id: uuid.UUID
) -> InboxDetail:
    row = session.exec(
        select(ReceivedMail).where(
            ReceivedMail.id == mail_id,
            ReceivedMail.tenant_id == context.tenant_id,
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Mail message not found")
    attachments = session.exec(
        select(
            ReceivedMailAttachment.id,
            ReceivedMailAttachment.filename,
            ReceivedMailAttachment.content_type,
        )
        .where(
            ReceivedMailAttachment.mail_id == mail_id,
            ReceivedMailAttachment.tenant_id == context.tenant_id,
        )
        .order_by(col(ReceivedMailAttachment.filename), col(ReceivedMailAttachment.id))
    ).all()
    return InboxDetail(
        **InboxItem.model_validate(row).model_dump(),
        body=row.body,
        attachments=[
            AttachmentItem(id=id_, filename=filename, content_type=kind)
            for id_, filename, kind in attachments
        ],
    )


@router.get("/{mail_id}/attachments/{attachment_id}")
def download_attachment(
    session: SessionDep,
    context: CurrentTenant,
    mail_id: uuid.UUID,
    attachment_id: uuid.UUID,
) -> Response:
    attachment = session.exec(
        select(ReceivedMailAttachment).where(
            ReceivedMailAttachment.id == attachment_id,
            ReceivedMailAttachment.mail_id == mail_id,
            ReceivedMailAttachment.tenant_id == context.tenant_id,
        )
    ).first()
    if attachment is None:
        raise HTTPException(status_code=404, detail="Attachment not found")
    return Response(
        attachment.content,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": "attachment; filename*=UTF-8''"
            + quote(attachment.filename, safe=""),
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
        },
    )
