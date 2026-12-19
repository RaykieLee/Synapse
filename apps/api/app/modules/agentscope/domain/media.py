"""Bounded inline media. Public inputs never accept remote URLs."""

import base64
import binascii
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.media_validation import IMAGE_BYTES, validate_media
from app.core.media_validation import IMAGE_COUNT as IMAGE_COUNT


class ImageAttachment(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    media_type: Literal["image/png", "image/jpeg", "image/webp", "image/gif"]
    data: str = Field(min_length=1, max_length=4 * ((IMAGE_BYTES + 2) // 3), repr=False)

    def decoded(self) -> bytes:
        try:
            data = base64.b64decode(self.data, validate=True)
        except (ValueError, binascii.Error) as exc:
            raise ValueError("图片数据不是有效的 Base64") from exc
        validate_media(self.name, self.media_type, data)
        return data

    @model_validator(mode="after")
    def validate_file(self) -> ImageAttachment:
        self.decoded()
        return self

    def runtime_block(self) -> dict:
        return {
            "type": "data",
            "name": self.name,
            "source": {
                "type": "base64",
                "media_type": self.media_type,
                "data": self.data,
            },
        }


def image_from_block(block: dict) -> ImageAttachment | None:
    source = block.get("source")
    if (
        block.get("type") != "data"
        or not isinstance(source, dict)
        or source.get("type") != "base64"
    ):
        return None
    try:
        return ImageAttachment(
            name=block.get("name"),
            media_type=source.get("media_type"),
            data=source.get("data"),
        )
    except ValueError:
        return None


def scrub_native_media(value):
    """Strip private binary sources from nested native events and tool results."""
    if isinstance(value, list):
        return [scrub_native_media(item) for item in value]
    if isinstance(value, dict):
        kind = value.get("type")
        if kind in ("base64", "url") and "media_type" in value:
            return {"media_type": value["media_type"]}
        if kind in ("DATA_BLOCK_DELTA", "TOOL_RESULT_DATA_DELTA"):
            return {
                key: scrub_native_media(item)
                for key, item in value.items()
                if key not in {"url", "data"}
            }
        return {key: scrub_native_media(item) for key, item in value.items()}
    return value
