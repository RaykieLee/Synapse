"""Connect to an explicitly authorized IMAP endpoint using verified TLS."""

import imaplib
import ipaddress
import socket
import ssl
from collections.abc import Iterator
from contextlib import contextmanager, suppress

from app.core.config import settings
from app.platform.infra.inbound_mime import MAX_MESSAGE_BYTES
from app.platform.infra.mail_models import MailAccount
from app.platform.sensitive_values import get_sensitive_value_protector


class ImapConnectionError(RuntimeError):
    """Safe to expose without leaking server replies or credentials."""


class _PinnedImap(imaplib.IMAP4):
    def __init__(
        self,
        host: str,
        port: int,
        address: str,
        implicit_tls: ssl.SSLContext | None,
    ) -> None:
        self._address = address
        self._implicit_tls = implicit_tls
        super().__init__(host=host, port=port, timeout=10)

    def _create_socket(self, timeout: float | None) -> socket.socket:
        connection = socket.create_connection((self._address, self.port), timeout)
        if self._implicit_tls is None:
            return connection
        try:
            return self._implicit_tls.wrap_socket(connection, server_hostname=self.host)
        except BaseException:
            connection.close()
            raise

    def read(self, size: int) -> bytes:
        if size > MAX_MESSAGE_BYTES:
            raise self.abort("IMAP literal exceeds the configured byte limit")
        return super().read(size)


def authorized_mail_address(
    host: str,
    port: int,
    networks_by_port: dict[int, list[str]],
) -> str:
    networks = [ipaddress.ip_network(value) for value in networks_by_port.get(port, ())]
    if not networks:
        raise ImapConnectionError(
            "IMAP destination is outside the configured mail networks"
        )
    for family, _, _, _, sockaddr in socket.getaddrinfo(
        host, port, type=socket.SOCK_STREAM
    ):
        if family not in {socket.AF_INET, socket.AF_INET6}:
            continue
        address = ipaddress.ip_address(sockaddr[0])
        if isinstance(address, ipaddress.IPv6Address):
            address = address.ipv4_mapped or address
        if address.is_unspecified or address.is_multicast or address.is_link_local:
            continue
        if any(address in network for network in networks):
            return str(address)
    raise ImapConnectionError(
        "IMAP destination is outside the configured mail networks"
    )


@contextmanager
def open_mail_inbox(account: MailAccount) -> Iterator[imaplib.IMAP4]:
    host = account.imap_host
    username = account.imap_username
    encrypted = account.imap_password_encrypted
    if not (host and username and encrypted):
        raise ImapConnectionError("IMAP credentials are incomplete")
    connection = None
    try:
        address = authorized_mail_address(
            host,
            account.imap_port,
            settings.MAIL_IMAP_ALLOWED_NETWORKS_BY_PORT,
        )
        tls = ssl.create_default_context(cafile=settings.MAIL_IMAP_CA_FILE)
        tls.minimum_version = ssl.TLSVersion.TLSv1_2
        if account.imap_tls_mode not in {"implicit", "starttls"}:
            raise ImapConnectionError("IMAP requires TLS")
        connection = _PinnedImap(
            host,
            account.imap_port,
            address,
            tls if account.imap_tls_mode == "implicit" else None,
        )
        if account.imap_tls_mode == "starttls":
            connection.starttls(ssl_context=tls)
        password = get_sensitive_value_protector().decrypt(encrypted)
        if any(char in username + password for char in "\r\n\x00"):
            raise ImapConnectionError("IMAP credentials contain unsupported characters")
        quoted_username = '"' + username.replace("\\", "\\\\").replace('"', '\\"') + '"'
        connection.login(quoted_username, password)
    except OSError, imaplib.IMAP4.error, ValueError:
        if connection is not None:
            with suppress(OSError):
                connection.shutdown()
        raise ImapConnectionError("IMAP connection or authentication failed") from None
    except ImapConnectionError:
        if connection is not None:
            with suppress(OSError):
                connection.shutdown()
        raise

    try:
        yield connection
    finally:
        with suppress(OSError):
            connection.shutdown()
