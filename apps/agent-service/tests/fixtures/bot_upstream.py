"""Deterministic OpenAI-compatible model fixture for the live Bot browser test.

Only the model upstream is simulated. The Synapse API, model gateway,
AgentScope 2 service, PostgreSQL, Redis and browser run as real processes.
"""

import json
import re
import uuid

from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse

app = FastAPI()
events = []


@app.get("/evidence")
async def get_evidence():
    return events


@app.get("/v1/models")
async def models():
    return {
        "object": "list",
        "data": [{"id": "bot-chat", "object": "model"}],
    }


def display(content) -> str:
    if isinstance(content, str):
        return content
    return " ".join(
        str(part.get("text", ""))
        for part in content or []
        if isinstance(part, dict)
    )


def choose(payload):
    messages = payload.get("messages") or []
    tools = {
        tool["function"]["name"]
        for tool in payload.get("tools") or []
        if isinstance(tool, dict) and tool.get("function")
    }
    matching_users = [
        index
        for index, message in enumerate(messages)
        if message.get("role") == "user"
        and (
            "BOT_" in display(message.get("content"))
            or "当前用户消息" in display(message.get("content"))
        )
    ]
    if matching_users:
        user_index = matching_users[-1]
    else:
        user_index = max(
            (
                index
                for index, message in enumerate(messages)
                if message.get("role") == "user"
            ),
            default=-1,
        )
    latest = (
        display(messages[user_index].get("content")) if user_index >= 0 else ""
    )
    tool_outputs = [
        display(message.get("content"))
        for message in messages[user_index + 1 :]
        if message.get("role") == "tool"
    ]
    tool_output = "\n".join(tool_outputs)

    if tool_output and "Which environment?" in tool_output:
        match = re.search(
            r"Which environment\?\s*->\s*([A-Za-z0-9_-]+)", tool_output
        )
        selected = match.group(1) if match else "unknown"
        return {
            "kind": "resume",
            "text": f"Bot resumed after answer: {selected}",
            "tool": None,
            "arguments": None,
        }

    marker = "## 当前用户消息"
    user_text = latest.split(marker)[-1].strip() if marker in latest else latest
    asks_for_confirmation = (
        any(phrase in user_text for phrase in ("请帮我确认", "确认一下", "帮我确认"))
        and any(topic in user_text for topic in ("部署环境", "哪个环境", "选择哪个"))
    )
    if asks_for_confirmation and "AskUser" in tools:
        return {
            "kind": "ask",
            "text": "需要确认部署环境后才能继续。",
            "tool": "AskUser",
            "arguments": {
                "questions": [
                    {
                        "question": "Which environment?",
                        "header": "Environment",
                        "options": [
                            {
                                "label": "staging",
                                "description": "预发布环境",
                            },
                            {
                                "label": "prod",
                                "description": "生产环境",
                            },
                        ],
                    }
                ]
            },
        }

    summary = user_text.replace("\n", " ")[:120]
    return {
        "kind": "reply",
        "text": f"Bot completed: {summary}" if summary else "Bot completed.",
        "tool": None,
        "arguments": None,
    }


@app.post("/v1/chat/completions")
async def completions(request: Request):
    payload = await request.json()
    decision = choose(payload)
    key = "chatcmpl-bot-" + uuid.uuid4().hex
    model = payload.get("model", "bot-chat")
    events.append(
        {
            "kind": decision["kind"],
            "model": model,
            "tool": decision["tool"],
            "text": decision["text"],
        }
    )
    tool = decision["tool"]
    arguments = decision["arguments"]
    reason = "tool_calls" if tool else "stop"
    usage = {"prompt_tokens": 12, "completion_tokens": 8, "total_tokens": 20}

    if not payload.get("stream"):
        message = {"role": "assistant", "content": decision["text"]}
        if tool:
            message = {
                "role": "assistant",
                "content": decision["text"],
                "tool_calls": [
                    {
                        "id": "call_bot_" + uuid.uuid4().hex,
                        "type": "function",
                        "function": {
                            "name": tool,
                            "arguments": json.dumps(arguments),
                        },
                    }
                ],
            }
        return {
            "id": key,
            "object": "chat.completion",
            "created": 1700000000,
            "model": model,
            "usage": usage,
            "choices": [
                {
                    "index": 0,
                    "message": message,
                    "finish_reason": reason,
                }
            ],
        }

    def frame(choices, **extra):
        return (
            "data: "
            + json.dumps(
                {
                    "id": key,
                    "object": "chat.completion.chunk",
                    "created": 1700000000,
                    "model": model,
                    "choices": choices,
                    **extra,
                }
            )
            + "\n\n"
        )

    async def stream():
        yield frame(
            [{"index": 0, "delta": {"role": "assistant"}, "finish_reason": None}]
        )
        if tool:
            yield frame(
                [
                    {
                        "index": 0,
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": "call_bot_" + uuid.uuid4().hex,
                                    "type": "function",
                                    "function": {
                                        "name": tool,
                                        "arguments": json.dumps(arguments),
                                    },
                                }
                            ]
                        },
                        "finish_reason": None,
                    }
                ]
            )
        else:
            yield frame(
                [
                    {
                        "index": 0,
                        "delta": {"content": decision["text"]},
                        "finish_reason": None,
                    }
                ]
            )
        yield frame(
            [{"index": 0, "delta": {}, "finish_reason": reason}]
        )
        yield frame([], usage=usage)
        yield "data: [DONE]\n\n"

    return StreamingResponse(stream(), media_type="text/event-stream")
