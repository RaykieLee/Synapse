"""Simulated OpenAI-compatible upstream with deterministic text and routing evidence."""

import json
from itertools import count

from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse

app = FastAPI()
serial = count(1)
seen = []


@app.get("/evidence")
async def evidence():
    return seen


@app.get("/v1/models")
async def models():
    return {"object": "list", "data": [{"id": "p5-chat", "object": "model"}]}


@app.post("/v1/chat/completions")
async def chat(request: Request):
    body = await request.json()
    messages = body["messages"]
    def plain(content):
        return content if isinstance(content, str) else " ".join(part.get("text", "") for part in content)

    user = [plain(item["content"]) for item in messages if item["role"] == "user"]
    user = [text for text in user if "P5 " in text and not text.startswith("<system-reminder>")]
    prompt = [item["content"] for item in messages if item["role"] in {"system", "developer"}]
    text = user[-1] if user else ""
    agent = "secondary" if "P5 secondary instructions" in str(prompt) else "default"
    answer = f"P5 {agent} reply ({len(user)} turns): {text}"
    seen.append({"agent": agent, "text": text, "turns": len(user), "model": body["model"]})
    base = {"id": f"chatcmpl-p5-{next(serial)}", "created": 1700000000, "model": body["model"]}
    usage = {"prompt_tokens": 10, "completion_tokens": 8, "total_tokens": 18}
    if not body.get("stream"):
        return {**base, "object": "chat.completion", "usage": usage, "choices": [{
            "index": 0, "message": {"role": "assistant", "content": answer}, "finish_reason": "stop",
        }]}

    async def frames():
        for delta, done in [({"role": "assistant"}, None), ({"content": answer}, None), ({}, "stop")]:
            yield "data: " + json.dumps({**base, "object": "chat.completion.chunk", "choices": [
                {"index": 0, "delta": delta, "finish_reason": done},
            ]}) + "\n\n"
        yield "data: " + json.dumps({**base, "object": "chat.completion.chunk", "choices": [], "usage": usage}) + "\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(frames(), media_type="text/event-stream")
