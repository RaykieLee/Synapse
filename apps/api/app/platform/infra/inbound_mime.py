"""Bounded conversion of untrusted MIME data into displayable mail fields."""

import re
from dataclasses import dataclass
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import getaddresses
from html.parser import HTMLParser

MAX_MESSAGE_BYTES = 8 * 1024 * 1024
MAX_TEXT_CHARS = 100_000
MAX_PARTS = 64
MAX_DEPTH = 8


class _VisibleHtmlText(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.hidden = 0
        self.parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style", "head", "template"}:
            self.hidden += 1
        elif not self.hidden and tag in {"br", "div", "p", "li", "tr"}:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style", "head", "template"}:
            self.hidden = max(0, self.hidden - 1)

    def handle_data(self, data: str) -> None:
        if not self.hidden:
            self.parts.append(data)


class UnsupportedMail(ValueError):
    pass


@dataclass(frozen=True)
class ParsedAttachment:
    filename: str
    content_type: str
    content: bytes


@dataclass(frozen=True)
class ParsedMail:
    message_id: str | None
    in_reply_to: str | None
    references: str | None
    sender: str
    recipients: str
    subject: str
    body: str
    automatic: bool
    attachments: tuple[ParsedAttachment, ...]


def _clean(value: str, limit: int) -> str:
    return value.replace("\x00", "")[:limit]


def _filename(part: EmailMessage) -> str:
    name = (
        str(part.get_filename() or "attachment").replace("\\", "/").rsplit("/", 1)[-1]
    )
    return re.sub(r"[\x00-\x1f\x7f]", "_", name)[:255].strip() or "attachment"


def parse_inbound_mail(raw: bytes) -> ParsedMail:
    if len(raw) > MAX_MESSAGE_BYTES:
        raise UnsupportedMail("Message exceeds the MIME size limit")
    try:
        message = BytesParser(policy=policy.default).parsebytes(raw)
        queue = [(message, 0)]
        attachments = []
        bodies = []
        html_bodies = []
        part_count = 0
        while queue:
            part, depth = queue.pop()
            part_count += 1
            if depth > MAX_DEPTH or part_count > MAX_PARTS:
                raise UnsupportedMail("Message exceeds the MIME structure limit")
            content_type = part.get_content_type()
            is_attachment = bool(
                part.get_filename() or part.get_content_disposition() == "attachment"
            )
            if part.is_multipart():
                if is_attachment or not content_type.startswith("multipart/"):
                    raise UnsupportedMail("Attached multipart messages are unsupported")
                queue.extend(
                    (child, depth + 1) for child in reversed(list(part.iter_parts()))
                )
                continue
            if is_attachment:
                payload = part.get_payload(decode=True)
                if isinstance(payload, bytes):
                    attachments.append(
                        ParsedAttachment(_filename(part), content_type[:127], payload)
                    )
            elif content_type in {"text/plain", "text/html"}:
                payload = part.get_payload(decode=True)
                if isinstance(payload, bytes):
                    charset = part.get_content_charset() or "utf-8"
                    try:
                        text = payload.decode(charset, errors="replace")
                    except LookupError:
                        text = payload.decode("utf-8", errors="replace")
                    if content_type == "text/plain":
                        bodies.append(_clean(text, MAX_TEXT_CHARS))
                    else:
                        parser = _VisibleHtmlText()
                        parser.feed(text[:MAX_TEXT_CHARS])
                        parser.close()
                        html_bodies.append("".join(parser.parts))
        headers = [
            str(value)
            for key in ("To", "Cc", "Delivered-To")
            for value in message.get_all(key, [])
        ]
        recipients = ", ".join(
            address for _, address in getaddresses(headers) if address
        )
        from_addresses = [
            address
            for _, address in getaddresses(message.get_all("From", []))
            if address
        ]
        sender = from_addresses[0] if len(from_addresses) == 1 else ""
        return ParsedMail(
            message_id=_clean(str(message.get("Message-ID", "")), 998) or None,
            in_reply_to=_clean(str(message.get("In-Reply-To", "")), 998) or None,
            references=_clean(str(message.get("References", "")), 4096) or None,
            sender=_clean(sender, 320),
            recipients=_clean(recipients, 4096),
            subject=_clean(str(message.get("Subject", "")), 998),
            body=_clean("\n\n".join(bodies or html_bodies), MAX_TEXT_CHARS),
            automatic=(
                str(message.get("Auto-Submitted", "no")).lower().strip() != "no"
                or str(message.get("Precedence", "")).lower().strip()
                in {"bulk", "junk", "list"}
                or bool(message.get("X-Synapse-Mail-Reply"))
                or message.get_content_type() == "multipart/report"
            ),
            attachments=tuple(attachments),
        )
    except (RecursionError, UnicodeError, TypeError, IndexError) as exc:
        raise UnsupportedMail("Message could not be parsed safely") from exc
