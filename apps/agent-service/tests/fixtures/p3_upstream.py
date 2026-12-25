"""Deterministic OpenAI-compatible model fixture for the live P3 browser test."""

import json
import re
from collections import Counter
from itertools import count

from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse

app = FastAPI()
requests = count(1)
evidence = Counter()
MEMBER = "spectrograph"
REPORT = "P3 worker report: 17 usable spectra."


@app.get("/evidence")
async def get_evidence():
    return dict(evidence)


@app.get("/v1/models")
async def models():
    return {
        "object": "list",
        "data": [{"id": name, "object": "model"} for name in ("p3-chat", "p3-embed")],
    }


@app.post("/v1/embeddings")
async def embeddings(request: Request):
    body = await request.json()
    inputs = body["input"]
    items = (
        [inputs]
        if isinstance(inputs, str) or (inputs and isinstance(inputs[0], int))
        else inputs
    )
    vector = [1.0] + [0.0] * (body.get("dimensions", 8) - 1)
    return {
        "object": "list",
        "model": body["model"],
        "usage": {"prompt_tokens": len(items), "total_tokens": len(items)},
        "data": [
            {"object": "embedding", "index": i, "embedding": vector}
            for i, _ in enumerate(items)
        ],
    }


def display(content):
    return (
        content
        if isinstance(content, str)
        else " ".join(
            item.get("text", "") for item in content or [] if isinstance(item, dict)
        )
    )


def choose(body):
    messages = body["messages"]
    tools = {tool["function"]["name"] for tool in body.get("tools", [])}
    contents = [display(msg.get("content")) for msg in messages]
    context = "\n".join(contents)
    latest_user = max(
        (
            i
            for i, msg in enumerate(messages)
            if msg["role"] == "user" and "P3 " in contents[i]
        ),
        default=-1,
    )
    prompt = contents[latest_user] if latest_user >= 0 else ""
    results = "\n".join(
        contents[i]
        for i, msg in enumerate(messages)
        if i > latest_user and msg["role"] == "tool"
    )
    fact = re.search(r"cobalt telescope ([a-z0-9]+)", context)

    if "daily_write" in tools or "automatic memory system" in context:
        sid = re.search(r"Session ID\s*[:：]\s*([\w-]+)", context)
        if (
            "daily_write" in tools
            and "P3 remember" in context
            and fact
            and sid
            and not results
        ):
            evidence["daily_write"] += 1
            return (
                None,
                (
                    "daily_write",
                    {
                        "name": "cobalt-telescope-" + fact[1],
                        "description": "Cobalt telescope observatory preference",
                        "session_id": sid[1],
                        "content": fact[0],
                    },
                ),
                False,
            )
        return "Memory extraction complete.", None, False

    if "P3 budget" in prompt:
        if "reached the maximum token budget" in context and (
            body.get("tool_choice") == "none" or not tools
        ):
            evidence["budget_wrap"] += 1
            return "P3 budget complete: concise final answer.", None, False
        if "TeamCreate" in tools and not results:
            evidence["budget_high_usage"] += 1
            return (
                None,
                (
                    "TeamCreate",
                    {
                        "name": "Budget experiment",
                        "description": "Measure graceful wrap-up",
                    },
                ),
                True,
            )
        return "P3 fixture did not receive a forced wrap-up.", None, False

    if "P3 worker" in context and "TeamCreate" not in tools:
        if "TeamSay" in tools and "Delivered to" not in results:
            evidence["worker_say"] += 1
            return None, ("TeamSay", {"content": REPORT}), False
        return "P3 transcript: reduced 17 usable spectra.", None, False

    if "P3 team" in prompt:
        if not results and "TeamCreate" in tools:
            evidence["team_create"] += 1
            return (
                None,
                (
                    "TeamCreate",
                    {
                        "name": "P3 Observatory Team",
                        "description": "Count usable spectra",
                    },
                ),
                False,
            )
        if (
            "created." in results
            and "added to team" not in results
            and "AgentCreate" in tools
        ):
            evidence["agent_create"] += 1
            return (
                None,
                (
                    "AgentCreate",
                    {
                        "name": MEMBER,
                        "description": "Spectra analyst",
                        "prompt": "P3 worker: count usable spectra.",
                    },
                ),
                False,
            )
        if (
            "added to team" in results
            and "Delivered to" not in results
            and "TeamSay" in tools
        ):
            evidence["leader_say"] += 1
            return (
                None,
                (
                    "TeamSay",
                    {
                        "to": MEMBER,
                        "content": "P3 worker: confirm the usable spectra count.",
                    },
                ),
                False,
            )
        if "Delivered to 1 recipient" in results:
            return "P3 team complete: task delivered to spectrograph.", None, False

    if "P3 remember" in prompt:
        return "P3 memory input recorded.", None, False
    if "P3 recall" in prompt:
        if not results and "memory_search" in tools:
            evidence["memory_search"] += 1
            return None, ("memory_search", {"query": "cobalt telescope"}), False
        recalled = re.search(r"cobalt telescope ([a-z0-9]+)", results)
        evidence["recall_hit" if recalled else "recall_miss"] += 1
        return (
            "P3 recall: " + (recalled[0] if recalled else "no saved observatory fact"),
            None,
            False,
        )
    return "P3 fixture response.", None, False


@app.post("/v1/chat/completions")
async def completions(request: Request):
    body = await request.json()
    reply, call, high = choose(body)
    key = str(next(requests))
    base = {"id": "chatcmpl-p3-" + key, "created": 1700000000, "model": body["model"]}
    usage = {
        "prompt_tokens": 701 if high else 10,
        "completion_tokens": 19 if high else 5,
        "total_tokens": 720 if high else 15,
    }
    reason = "tool_calls" if call else "stop"
    if call:
        name, args = call
        message = {
            "tool_calls": [
                {
                    "id": "call_p3_" + key,
                    "type": "function",
                    "function": {"name": name, "arguments": json.dumps(args)},
                }
            ]
        }
    else:
        message = {"content": reply}
    if not body.get("stream"):
        return {
            **base,
            "object": "chat.completion",
            "usage": usage,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": None, **message},
                    "finish_reason": reason,
                }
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
        if call:
            message["tool_calls"][0]["index"] = 0
        yield frame(
            [{"index": 0, "delta": {"role": "assistant"}, "finish_reason": None}]
        )
        yield frame([{"index": 0, "delta": message, "finish_reason": None}])
        yield frame([{"index": 0, "delta": {}, "finish_reason": reason}])
        yield frame([], usage=usage)
        yield "data: [DONE]\n\n"

    return StreamingResponse(stream(), media_type="text/event-stream")
