"""Bounded inline media. Public inputs never accept remote URLs."""

import base64
import binascii
from pathlib import PurePath

IMAGE_BYTES = 2 * 1024 * 1024
IMAGE_COUNT = 4

IMAGE_TYPES = {
    "image/png": {".png"},
    "image/jpeg": {".jpg", ".jpeg"},
    "image/webp": {".webp"},
    "image/gif": {".gif"},
}
MAX_CHAT_BODY = IMAGE_COUNT * (4 * ((IMAGE_BYTES + 2) // 3)) + 256 * 1024


def validate_chat_media(payload: dict) -> None:
    messages = payload.get("input")
    if not isinstance(messages, list):
        messages = [messages]
    count = 0
    for message in messages:
        if not isinstance(message, dict) or not isinstance(
            message.get("content"), list
        ):
            continue
        for block in message["content"]:
            if not isinstance(block, dict) or block.get("type") != "data":
                continue
            count += 1
            source = block.get("source")
            name = block.get("name")
            if (
                count > IMAGE_COUNT
                or message.get("role") != "user"
                or not isinstance(source, dict)
                or source.get("type") != "base64"
                or set(source) != {"type", "media_type", "data"}
                or set(block) != {"type", "name", "source"}
                or not isinstance(name, str)
                or not name
                or len(name) > 200
                or "/" in name
                or "\\" in name
                or any(ord(char) < 32 for char in name)
            ):
                raise ValueError("Invalid chat image attachment")
            mime = source.get("media_type")
            encoded = source.get("data")
            if (
                not isinstance(mime, str)
                or PurePath(name).suffix.lower() not in IMAGE_TYPES.get(mime, ())
                or not isinstance(encoded, str)
                or len(encoded) > 4 * ((IMAGE_BYTES + 2) // 3)
            ):
                raise ValueError("Invalid chat image format or size")
            try:
                data = base64.b64decode(encoded, validate=True)
            except (ValueError, binascii.Error) as exc:
                raise ValueError("Invalid chat image encoding") from exc
            if not 0 < len(data) <= IMAGE_BYTES or not _matches_magic(mime, data):
                raise ValueError("Invalid chat image signature or size")


def _matches_magic(mime: str, data: bytes) -> bool:
    match mime:
        case "image/png":
            return data.startswith(b"\x89PNG\r\n\x1a\n")
        case "image/jpeg":
            return data.startswith(b"\xff\xd8\xff")
        case "image/webp":
            return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
        case "image/gif":
            return data.startswith((b"GIF87a", b"GIF89a"))
    return False
