"""Shared upload format and size policy for API and Model Gateway."""

from pathlib import PurePath

IMAGE_BYTES = 2 * 1024 * 1024
IMAGE_COUNT = 4
AUDIO_BYTES = 10 * 1024 * 1024
AUDIO_OUTPUT_BYTES = 16 * 1024 * 1024

IMAGE_TYPES = {
    "image/png": {".png"},
    "image/jpeg": {".jpg", ".jpeg"},
    "image/webp": {".webp"},
    "image/gif": {".gif"},
}
AUDIO_TYPES = {
    "audio/wav": {".wav"},
    "audio/x-wav": {".wav"},
    "audio/wave": {".wav"},
    "audio/mpeg": {".mp3"},
    "audio/mp4": {".m4a"},
    "audio/x-m4a": {".m4a"},
    "audio/webm": {".webm"},
    "audio/ogg": {".ogg"},
}


def matches_magic(mime: str, data: bytes) -> bool:
    match mime:
        case "image/png":
            return data.startswith(b"\x89PNG\r\n\x1a\n")
        case "image/jpeg":
            return data.startswith(b"\xff\xd8\xff")
        case "image/webp":
            return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
        case "image/gif":
            return data.startswith((b"GIF87a", b"GIF89a"))
        case "audio/wav" | "audio/x-wav" | "audio/wave":
            return data[:4] == b"RIFF" and data[8:12] == b"WAVE"
        case "audio/mpeg":
            return data.startswith(b"ID3") or (
                len(data) >= 4
                and data[0] == 255
                and data[1] & 0xE0 == 0xE0
                and data[1] & 0x06 != 0
                and data[2] & 0xF0 not in {0, 0xF0}
            )
        case "audio/mp4" | "audio/x-m4a":
            return (
                len(data) >= 16
                and data[4:8] == b"ftyp"
                and data[8:12]
                in {
                    b"M4A ",
                    b"isom",
                    b"mp42",
                    b"mp41",
                    b"iso2",
                }
            )
        case "audio/webm":
            return data.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in data[:64]
        case "audio/ogg":
            return data.startswith(b"OggS\x00")
    return False


def validate_media(name: str, mime: str, data: bytes, *, audio: bool = False) -> None:
    allowed = AUDIO_TYPES if audio else IMAGE_TYPES
    if (
        not name
        or len(name) > 200
        or any(ord(char) < 32 for char in name)
        or "/" in name
        or "\\" in name
        or PurePath(name).suffix.lower() not in allowed.get(mime, ())
        or not 0 < len(data) <= (AUDIO_BYTES if audio else IMAGE_BYTES)
        or not matches_magic(mime, data)
    ):
        raise ValueError("文件类型、扩展名、内容或大小不符合要求")
