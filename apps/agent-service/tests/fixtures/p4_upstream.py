"""Deterministic OpenAI-compatible audio and image server for browser tests."""

import base64
import hashlib
import io
import json
import math
import struct
import wave
from itertools import count

from fastapi import FastAPI, Form, Request, UploadFile
from fastapi.responses import Response, StreamingResponse

app = FastAPI()
serial = count(1)
seen = []


@app.get("/evidence")
async def evidence():
    return seen


@app.get("/v1/models")
async def models():
    return {
        "object": "list",
        "data": [{"id": m, "object": "model"} for m in ("p4-chat", "p4-asr", "p4-tts")],
    }


@app.post("/v1/chat/completions")
async def chat(request: Request):
    body = await request.json()
    users = [
        msg["content"]
        for msg in body["messages"]
        if msg["role"] == "user"
        and any(
            part.get("text", "").startswith("P4 ")
            for part in (
                msg["content"]
                if isinstance(msg["content"], list)
                else [{"text": msg["content"]}]
            )
        )
    ]
    latest = users[-1] if users else ""
    parts = latest if isinstance(latest, list) else [{"type": "text", "text": latest}]
    text = " ".join(part.get("text", "") for part in parts)
    images = []
    for part in parts:
        if part.get("type") == "image_url":
            url = part["image_url"]["url"]
            if url.startswith("data:image/png;base64,"):
                binary = base64.b64decode(url.split(",", 1)[1], validate=True)
                if binary.startswith(b"\x89PNG\r\n\x1a\n"):
                    dimensions = struct.unpack(">II", binary[16:24])
                    images.append(
                        {
                            "sha256": hashlib.sha256(binary).hexdigest(),
                            "dimensions": dimensions,
                        }
                    )
    if images:
        width, height = images[0]["dimensions"]
        answer = f"P4 fixture received a {width} × {height} PNG."
    elif "P4 transcription" in text:
        answer = "P4 fixture confirmed the edited transcript."
    elif "P4 scheduled" in text:
        answer = f"P4 cron session contains {len(users)} user turn(s)."
    else:
        answer = "P4 fixture chat received."
    seen.append(
        {
            "kind": "chat",
            "model": body["model"],
            "images": images,
            "text": text,
            "user_turns": len(users),
        }
    )
    base = {
        "id": "chatcmpl-p4-" + str(next(serial)),
        "created": 1700000000,
        "model": body["model"],
    }
    usage = {"prompt_tokens": 10, "completion_tokens": 8, "total_tokens": 18}
    if not body.get("stream"):
        return {
            **base,
            "object": "chat.completion",
            "usage": usage,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": answer},
                    "finish_reason": "stop",
                },
            ],
        }

    def frame(choices, **extra):
        return (
            "data: "
            + json.dumps(
                {**base, "object": "chat.completion.chunk", "choices": choices, **extra}
            )
            + "\n\n"
        )

    async def stream():
        yield frame(
            [{"index": 0, "delta": {"role": "assistant"}, "finish_reason": None}]
        )
        yield frame([{"index": 0, "delta": {"content": answer}, "finish_reason": None}])
        yield frame([{"index": 0, "delta": {}, "finish_reason": "stop"}])
        yield frame([], usage=usage)
        yield "data: [DONE]\n\n"

    return StreamingResponse(stream(), media_type="text/event-stream")


@app.post("/v1/audio/transcriptions")
async def transcribe(
    file: UploadFile, model: str = Form(), response_format: str = Form()
):
    raw = await file.read()
    with wave.open(io.BytesIO(raw)) as source:
        duration = source.getnframes() / source.getframerate()
    seen.append(
        {
            "kind": "asr",
            "model": model,
            "format": response_format,
            "mime": file.content_type,
            "sha256": hashlib.sha256(raw).hexdigest(),
        }
    )
    return {
        "text": "P4 transcription from the WAV fixture.",
        "language": "en",
        "duration": duration,
    }


@app.post("/v1/audio/speech")
async def speech(request: Request):
    body = await request.json()
    seen.append(
        {
            "kind": "tts",
            "model": body["model"],
            "format": body["response_format"],
            "voice": body["voice"],
            "text": body["input"],
        }
    )
    output = io.BytesIO()
    with wave.open(output, "wb") as audio:
        audio.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        audio.writeframes(
            b"".join(
                struct.pack("<h", round(3500 * math.sin(i * 0.22)))
                for i in range(24000)
            )
        )
    return Response(output.getvalue(), media_type="audio/wav")
