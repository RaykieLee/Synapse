"""Send an approved threaded reply to the original mailbox sender."""

import re
import smtplib
import socket
import ssl
from contextlib import suppress
from email.message import EmailMessage
from email.utils import formatdate, parseaddr

from sqlmodel import Session, select

from app.core.config import settings
from app.platform.infra.imap_connection import (
    ImapConnectionError,
    authorized_mail_address,
)
from app.platform.infra.mail_models import MailAccount
from app.platform.infra.workspace_mail_directory import SqlWorkspaceMailDirectory
from app.platform.public_api.mail_reply import (
    ApprovedMailReply,
    MailReplyResult,
    approved_mail_reply_message_id,
)

_MESSAGE_ID = re.compile(r"<[\x21-\x3b\x3d\x3f-\x7e]+@[\x21-\x3b\x3d\x3f-\x7e]+>")


class _PinnedSMTP(smtplib.SMTP):
    def __init__(
        self, host: str, port: int, address: str, context: ssl.SSLContext | None
    ) -> None:
        self.address = address
        self.implicit_context = context
        super().__init__(host=host, port=port, timeout=10)

    def _get_socket(self, host: str, port: int, timeout: float) -> socket.socket:
        connection = socket.create_connection((self.address, port), timeout)
        if self.implicit_context is None:
            return connection
        try:
            return self.implicit_context.wrap_socket(connection, server_hostname=host)
        except BaseException:
            connection.close()
            raise


class SqlWorkspaceMailReplyService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def send_approved_reply(self, command: ApprovedMailReply) -> MailReplyResult:
        account = self.session.exec(
            select(MailAccount)
            .where(
                MailAccount.id == command.account_id,
                MailAccount.tenant_id == command.tenant_id,
            )
            .with_for_update()
        ).first()
        original = SqlWorkspaceMailDirectory(self.session).get_eligible_message(
            tenant_id=command.tenant_id,
            workspace_id=command.workspace_id,
            account_id=command.account_id,
            mail_id=command.mail_id,
        )
        if (
            original is None
            or account is None
            or not (account.ssl_enable or account.starttls_enable)
        ):
            return MailReplyResult(status="blocked")
        reference = (original.message_id or "").strip()
        sender = parseaddr(original.sender)[1]
        if (
            not _MESSAGE_ID.fullmatch(reference)
            or not sender
            or sender != original.sender
        ):
            return MailReplyResult(status="blocked")
        address = str(account.email)
        if sender.casefold() == address.casefold():
            return MailReplyResult(status="blocked")
        try:
            destination = authorized_mail_address(
                account.host,
                account.port,
                settings.MAIL_REPLY_ALLOWED_NETWORKS_BY_PORT,
            )
            tls = ssl.create_default_context(cafile=settings.MAIL_REPLY_CA_FILE)
            tls.minimum_version = ssl.TLSVersion.TLSv1_2
        except ImapConnectionError, OSError, ValueError:
            return MailReplyResult(status="blocked")
        message_id = approved_mail_reply_message_id(command.command_id)
        thread = _MESSAGE_ID.findall(original.references or "")[-15:]
        message = EmailMessage()
        message["From"] = address
        message["To"] = sender
        subject = " ".join(original.subject.splitlines()).strip()
        message["Subject"] = (
            subject if subject.lower().startswith("re:") else f"Re: {subject}"
        )
        message["Date"] = formatdate(usegmt=True)
        message["Message-ID"] = message_id
        message["In-Reply-To"] = reference
        message["References"] = " ".join(dict.fromkeys([*thread, reference]))
        message["Auto-Submitted"] = "auto-replied"
        message["X-Synapse-Mail-Reply"] = command.command_id.hex
        message.set_content(command.body)
        client = None
        try:
            client = _PinnedSMTP(
                account.host,
                account.port,
                destination,
                tls if account.ssl_enable else None,
            )
            if not account.ssl_enable:
                client.starttls(context=tls)
            if account.username and account.password:
                client.login(account.username, account.password)
            refused = client.send_message(message, from_addr=address, to_addrs=[sender])
            if refused:
                return MailReplyResult(status="blocked", message_id=message_id)
        except OSError, smtplib.SMTPException, ValueError:
            return MailReplyResult(status="send_unknown", message_id=message_id)
        finally:
            if client is not None:
                with suppress(OSError):
                    client.close()
        return MailReplyResult(status="smtp_accepted", message_id=message_id)
