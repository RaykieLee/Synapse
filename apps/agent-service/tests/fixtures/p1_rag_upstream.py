"""Deterministic upstream for real-service P1 E2E. Retrieval runs in Qdrant."""

import json
import uuid

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse

app = FastAPI()
failed_once: set[str] = set()
facts = {
    "aurora": "42 violet lanterns",
    "granite": "seven copper gates",
    "retry": "three silver seals",
}
observations = {
    "embeddings": 0,
    "injected": 0,
    "tool_result": 0,
    "intentional_failures": 0,
}


@app.get("/evidence")
async def evidence():
    return observations


@app.get("/v1/models")
async def models():
    return {
        "object": "list",
        "data": [
            {"id": "p1-embedding", "object": "model"},
            {"id": "p1-chat", "object": "model"},
        ],
    }


@app.post("/v1/embeddings")
async def embeddings(request: Request):
    body = await request.json()
    entries = body["input"] if isinstance(body["input"], list) else [body["input"]]
    observations["embeddings"] += 1
    for item in entries:
        if "RETRY-ONCE-" in item and item not in failed_once:
            failed_once.add(item)
            observations["intentional_failures"] += 1
            return JSONResponse(
                {
                    "error": {
                        "type": "invalid_request_error",
                        "message": "Intentional first attempt failure",
                    }
                },
                status_code=400,
            )
    vectors = [[float(word in item.lower()) for word in facts] for item in entries]
    return {
        "object": "list",
        "model": body["model"],
        "data": [
            {"object": "embedding", "index": i, "embedding": vector + [0.01]}
            for i, vector in enumerate(vectors)
        ],
        "usage": {"prompt_tokens": len(entries), "total_tokens": len(entries)},
    }


def display(content):
    return (
        content
        if isinstance(content, str)
        else " ".join(x.get("text", "") for x in content or [] if isinstance(x, dict))
    )


@app.post("/v1/chat/completions")
async def completions(request: Request):
    body = await request.json()
    messages = body["messages"]
    index = max(
        (
            i
            for i, item in enumerate(messages)
            if item.get("role") == "user"
            and any(
                marker in display(item.get("content"))
                for marker in ("p1-automatic ", "p1-active ")
            )
        ),
        default=-1,
    )
    latest = display(messages[index].get("content")) if index >= 0 else ""
    tool_text = " ".join(
        display(item.get("content"))
        for item in messages[index + 1 :]
        if item.get("role") == "tool"
    )
    context = " ".join(
        display(item.get("content")) for item in messages if item.get("role") != "tool"
    )
    tools = {item["function"]["name"] for item in body.get("tools") or []}
    tool = None
    content = "No grounded answer was available."
    if "p1-active" in latest:
        if facts["granite"] in tool_text:
            observations["tool_result"] += 1
            content = "Active retrieval answer: " + facts["granite"]
        elif "search_knowledge" in tools and not tool_text:
            tool = "search_knowledge"
    elif "p1-automatic" in latest and facts["aurora"] in context:
        observations["injected"] += 1
        content = "Automatic retrieval answer: " + facts["aurora"]
    print(
        "P1 chat evidence",
        [(item.get("role"), len(display(item.get("content")))) for item in messages],
        {
            "automatic": "p1-automatic" in latest,
            "active": "p1-active" in latest,
            "aurora_found": facts["aurora"] in context,
            "granite_tool_found": facts["granite"] in tool_text,
        },
        flush=True,
    )
    ident, model = "chatcmpl-" + uuid.uuid4().hex, body["model"]

    async def stream():
        def frame(delta, finish=None):
            data = {
                "id": ident,
                "object": "chat.completion.chunk",
                "created": 1700000000,
                "model": model,
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
            }
            return "data: " + json.dumps(data) + "\n\n"

        yield frame({"role": "assistant"})
        if tool:
            yield frame(
                {
                    "tool_calls": [
                        {
                            "index": 0,
                            "id": "call_" + uuid.uuid4().hex,
                            "type": "function",
                            "function": {
                                "name": tool,
                                "arguments": json.dumps({"query": "granite gates"}),
                            },
                        }
                    ]
                }
            )
        else:
            yield frame({"content": content})
        yield frame({}, "tool_calls" if tool else "stop")
        yield "data: [DONE]\n\n"

    return StreamingResponse(stream(), media_type="text/event-stream")
