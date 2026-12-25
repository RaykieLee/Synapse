"""Bounded OpenAI-compatible audio egress using normal Gateway route resolution."""

import json
from dataclasses import dataclass
from typing import Any

import httpx

from app.core.media_validation import AUDIO_OUTPUT_BYTES, matches_magic
from app.modules.gateway.application.routing_service import RouteCandidate
from app.modules.gateway.domain.crypto import decrypt_secret
from app.modules.gateway.domain.errors import GatewayHttpError


@dataclass(frozen=True)
class AudioUpload:
    name: str
    mime: str
    data: bytes


async def forward_audio(
    candidates: list[RouteCandidate],
    *,
    payload: dict[str, str],
    upload: AudioUpload | None = None,
) -> dict[str, Any] | bytes:
    endpoint = "transcriptions" if upload else "speech"
    limit = 1024 * 1024 if upload else AUDIO_OUTPUT_BYTES
    for entry in candidates:
        if entry.protocol not in {"openai", "openai_compatible"}:
            continue
        base = entry.base_url.rstrip("/")
        if entry.protocol == "openai" and not base:
            base = "https://api.openai.com/v1"
        if not base.startswith(("http://", "https://")):
            continue
        provider_key = decrypt_secret(entry.api_key_encrypted)
        headers = httpx.Headers(entry.request_headers)
        if provider_key:
            headers["Authorization"] = f"Bearer {provider_key}"
        fields = {**payload, "model": entry.model_id}
        try:
            async with httpx.AsyncClient(
                timeout=min(max(entry.timeout_seconds, 1.0), 60.0),
                follow_redirects=False,
                trust_env=False,
            ) as client:
                async with client.stream(
                    "POST",
                    f"{base}/audio/{endpoint}",
                    headers=headers,
                    **(
                        {
                            "data": fields,
                            "files": {"file": (upload.name, upload.data, upload.mime)},
                        }
                        if upload
                        else {"json": fields}
                    ),
                ) as response:
                    if not response.is_success:
                        continue
                    media = (
                        response.headers.get("content-type", "")
                        .split(";", 1)[0]
                        .lower()
                    )
                    content = bytearray()
                    async for piece in response.aiter_bytes():
                        if len(content) + len(piece) > limit:
                            raise ValueError("Gateway audio response exceeded limit")
                        content.extend(piece)
            if upload:
                parsed = json.loads(content)
                if isinstance(parsed, dict) and isinstance(parsed.get("text"), str):
                    return parsed
            else:
                mime = (
                    "audio/wav" if payload["response_format"] == "wav" else "audio/mpeg"
                )
                if (
                    media in {mime, "application/octet-stream"}
                    or mime == "audio/wav"
                    and media == "audio/x-wav"
                ) and matches_magic(mime, content):
                    return bytes(content)
        except httpx.HTTPError, ValueError, UnicodeError:
            continue
    raise GatewayHttpError(
        502,
        "No compatible audio provider returned a valid response",
        "audio_upstream_error",
    )
