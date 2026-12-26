"""Run the tenant-scoped IMAP synchronization worker in a separate process."""

import hashlib
import imaplib
import logging
import re
import time
import uuid
from collections.abc import Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from datetime import timedelta

from sqlalchemy import or_
from sqlmodel import Session, col, select

from app.core.clock import get_datetime_utc
from app.core.database import engine
from app.modules.outbox import enqueue_event
from app.platform.core.tenancy_models import Tenant
from app.platform.infra.imap_connection import ImapConnectionError, open_mail_inbox
from app.platform.infra.inbound_mime import (
    MAX_MESSAGE_BYTES,
    UnsupportedMail,
    parse_inbound_mail,
)
from app.platform.infra.mail_models import (
    MailAccount,
    MailReceiveState,
    MailSyncRecord,
    ReceivedMail,
    ReceivedMailAttachment,
)
from app.platform.public_api.mail_events import (
    MAIL_RECEIVED,
    MAIL_RECEIVED_VERSION,
    MailReceivedV1,
)
from app.platform.tenant_uow import PlatformTenantUnitOfWork

logger = logging.getLogger(__name__)
IDLE_SECONDS = 20
LEASE_SECONDS = 90
MAX_WORKERS = 8
UID_WINDOW = 500


class LeaseLost(RuntimeError):
    pass


@dataclass(frozen=True)
class Claim:
    tenant_id: uuid.UUID
    account: MailAccount
    lease_id: uuid.UUID
    mailbox_key: str


def _mailbox_key(account: MailAccount) -> str:
    return hashlib.sha256(
        repr((account.imap_host, account.imap_port, account.imap_username)).encode()
    ).hexdigest()


def _claim() -> Claim | None:
    now = get_datetime_utc()
    with Session(engine) as session:
        tenant_ids = session.exec(
            select(Tenant.id).where(col(Tenant.is_active).is_(True))
        ).all()
    for tenant_id in tenant_ids:
        with (
            Session(engine, expire_on_commit=False) as session,
            PlatformTenantUnitOfWork(session, tenant_id),
        ):
            account = session.exec(
                select(MailAccount)
                .outerjoin(
                    MailReceiveState, MailReceiveState.account_id == MailAccount.id
                )
                .where(
                    col(MailAccount.is_active).is_(True),
                    col(MailAccount.imap_enabled).is_(True),
                    or_(
                        col(MailReceiveState.lease_until).is_(None),
                        col(MailReceiveState.lease_until) <= now,
                    ),
                    or_(
                        col(MailReceiveState.next_attempt_at).is_(None),
                        col(MailReceiveState.next_attempt_at) <= now,
                    ),
                )
                .order_by(
                    col(MailReceiveState.next_attempt_at).nulls_first(),
                    col(MailAccount.id),
                )
                .with_for_update(of=MailAccount, skip_locked=True)
                .limit(1)
            ).first()
            if account is None:
                continue
            state = session.get(MailReceiveState, account.id)
            if state is not None and (
                (state.lease_until is not None and state.lease_until > now)
                or state.next_attempt_at > now
            ):
                continue
            mailbox_key = _mailbox_key(account)
            if state is None:
                state = MailReceiveState(
                    account_id=account.id, tenant_id=tenant_id, mailbox_key=mailbox_key
                )
            if state.mailbox_key != mailbox_key:
                state.mailbox_key = mailbox_key
                state.uidvalidity = None
                state.last_uid = 0
                state.historical_through_uid = 0
                state.last_synced_at = None
            state.lease_id = uuid.uuid4()
            state.lease_until = now + timedelta(seconds=LEASE_SECONDS)
            state.status = "connecting"
            session.add(state)
            session.commit()
            return Claim(tenant_id, account, state.lease_id, mailbox_key)
    return None


@contextmanager
def _leased(claim: Claim) -> Iterator[tuple[Session, MailReceiveState]]:
    with Session(engine) as session, PlatformTenantUnitOfWork(session, claim.tenant_id):
        account = session.exec(
            select(MailAccount)
            .where(MailAccount.id == claim.account.id)
            .with_for_update()
        ).first()
        state = session.get(MailReceiveState, claim.account.id)
        now = get_datetime_utc()
        if (
            account is None
            or not account.is_active
            or not account.imap_enabled
            or account.updated_at != claim.account.updated_at
            or state is None
            or state.lease_id != claim.lease_id
            or state.lease_until is None
            or state.lease_until <= now
        ):
            raise LeaseLost
        state.lease_until = now + timedelta(seconds=LEASE_SECONDS)
        yield session, state
        session.commit()


def _mailbox_numbers(connection: imaplib.IMAP4) -> tuple[int, int]:
    status, _ = connection.select("INBOX", readonly=True)
    validity = connection.response("UIDVALIDITY")[1][0]
    uidnext = connection.response("UIDNEXT")[1][0]
    if status != "OK" or not validity or not uidnext:
        raise ImapConnectionError("IMAP inbox did not report UIDVALIDITY and UIDNEXT")
    return int(validity), int(uidnext)


def _fetch(connection: imaplib.IMAP4, uid: int) -> bytes | None:
    status, sizes = connection.uid("FETCH", str(uid), "(UID RFC822.SIZE)")
    if status != "OK":
        raise ImapConnectionError("Message size lookup failed")
    size = re.search(
        rb"RFC822\.SIZE (\d+)",
        b" ".join(item for item in sizes if isinstance(item, bytes)),
    )
    if not size or int(size[1]) > MAX_MESSAGE_BYTES:
        return None
    status, values = connection.uid("FETCH", str(uid), "(UID BODY.PEEK[])")
    if status != "OK":
        raise ImapConnectionError("Message fetch failed")
    for item in values:
        if isinstance(item, tuple):
            return item[1]
    return None


def _ingest(
    claim: Claim, validity: int, uid: int, raw: bytes | None
) -> tuple[int, int]:
    try:
        parsed = parse_inbound_mail(raw) if raw is not None else None
    except UnsupportedMail:
        parsed = None
    with _leased(claim) as (session, state):
        if state.uidvalidity != validity or state.last_uid >= uid:
            raise LeaseLost
        state.last_uid = uid
        if parsed is None:
            return 0, 1
        existing = session.exec(
            select(ReceivedMail.id).where(
                ReceivedMail.account_id == claim.account.id,
                ReceivedMail.mailbox_key == claim.mailbox_key,
                ReceivedMail.uidvalidity == validity,
                ReceivedMail.uid == uid,
            )
        ).first()
        if existing:
            return 0, 0
        data = asdict(parsed)
        data.pop("attachments")
        message = ReceivedMail(
            tenant_id=claim.tenant_id,
            account_id=claim.account.id,
            mailbox_key=claim.mailbox_key,
            uidvalidity=validity,
            uid=uid,
            historical=uid <= state.historical_through_uid,
            **data,
        )
        session.add(message)
        session.flush()
        for attachment in parsed.attachments:
            session.add(
                ReceivedMailAttachment(
                    tenant_id=claim.tenant_id,
                    mail_id=message.id,
                    filename=attachment.filename,
                    content_type=attachment.content_type,
                    content=attachment.content,
                )
            )
        if not message.historical and not message.automatic:
            notice = MailReceivedV1(
                tenant_id=claim.tenant_id,
                account_id=claim.account.id,
                mail_id=message.id,
            )
            enqueue_event(
                session=session,
                module_code="platform",
                event_type=MAIL_RECEIVED,
                event_version=MAIL_RECEIVED_VERSION,
                tenant_id=claim.tenant_id,
                aggregate_id=str(message.id),
                payload=notice.model_dump(mode="json"),
                allow_zero_subscribers=True,
            )
        return 1, 0


def _sync(claim: Claim, connection: imaplib.IMAP4) -> tuple[int, int, bool]:
    validity, uidnext = _mailbox_numbers(connection)
    with _leased(claim) as (_, state):
        if state.uidvalidity != validity:
            state.uidvalidity = validity
            state.last_uid = 0
            state.historical_through_uid = uidnext - 1
        first_uid = state.last_uid + 1
        state.status = "syncing"
    last_uid = min(uidnext - 1, first_uid + UID_WINDOW - 1)
    if last_uid < first_uid:
        return 0, 0, False
    status, response = connection.uid("SEARCH", None, "UID", f"{first_uid}:{last_uid}")
    if status != "OK":
        raise ImapConnectionError("IMAP UID search failed")
    uids = sorted({int(uid) for uid in (response[0] or b"").split()})
    imported = skipped = 0
    for uid in uids:
        if first_uid <= uid <= last_uid:
            stored, ignored = _ingest(claim, validity, uid, _fetch(connection, uid))
            imported += stored
            skipped += ignored
    with _leased(claim) as (_, state):
        state.last_uid = max(state.last_uid, last_uid)
    return imported, skipped, last_uid < uidnext - 1


def _finish(claim: Claim, status: str, imported: int, skipped: int) -> None:
    with _leased(claim) as (session, state):
        now = get_datetime_utc()
        state.status = status
        state.lease_id = state.lease_until = None
        state.next_attempt_at = now + timedelta(seconds=15 if status == "error" else 1)
        if status != "error":
            state.last_synced_at = now
        if imported or skipped or status == "error":
            session.add(
                MailSyncRecord(
                    tenant_id=claim.tenant_id,
                    account_id=claim.account.id,
                    status=status,
                    imported=imported,
                    skipped=skipped,
                )
            )


def _run_claim(claim: Claim) -> None:
    imported = skipped = 0
    status = "synced"
    try:
        with open_mail_inbox(claim.account) as connection:
            imported, skipped, has_more = _sync(claim, connection)
            if not has_more:
                with _leased(claim) as (_, state):
                    state.status = "idling"
                    state.last_synced_at = get_datetime_utc()
                with connection.idle(duration=IDLE_SECONDS) as idler:
                    notification = next(iter(idler), None)
                if notification is not None:
                    logger.info(
                        "IMAP IDLE notified account %s (%s)",
                        claim.account.id,
                        notification[0],
                    )
                additional, ignored, _ = _sync(claim, connection)
                imported += additional
                skipped += ignored
    except LeaseLost:
        return
    except ImapConnectionError, imaplib.IMAP4.error, OSError, ValueError:
        status = "error"
    try:
        _finish(claim, status, imported, skipped)
    except LeaseLost:
        pass


def main() -> None:
    from app.modules.access import get_runtime_manifest
    from app.modules.events import configure_event_deliveries
    from app.modules.registry import get_module_definitions

    definitions = get_module_definitions()
    configure_event_deliveries(
        definitions[module.code] for module in get_runtime_manifest().modules
    )
    logging.basicConfig(level=logging.INFO)
    active: set[Future[None]] = set()
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        while True:
            for future in tuple(active):
                if future.done():
                    active.remove(future)
                    if future.exception() is not None:
                        logger.error("IMAP synchronization failed unexpectedly")
            while len(active) < MAX_WORKERS:
                claim = _claim()
                if claim is None:
                    break
                active.add(executor.submit(_run_claim, claim))
            time.sleep(1)


if __name__ == "__main__":
    main()
