"""Local P0 fixtures. The UI, signed API, Gateway and AgentScope run unchanged."""

import asyncio
import json
import uuid

import main
from agentscope.tool import FunctionTool
from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse


def create_runtime():
    """Register deterministic, side-effect-free tools for real native tool execution."""
    app = main.create()
    original = app.state.extra_agent_tools

    async def echo(text: str) -> str:
        """Return the supplied text."""
        return "tool executed: " + text

    async def wait(fail: bool = False) -> str:
        """Wait for the test to inspect or cancel a background task."""
        await asyncio.sleep(18)
        if fail:
            raise ValueError("P0 fixture task failed")
        return "P0 background result"

    async def tools(user_id: str, agent_id: str, session_id: str):
        registered = await original(user_id, agent_id, session_id)
        registered.extend(
            [
                FunctionTool(echo, name="P0Echo", is_read_only=True),
                FunctionTool(echo, name="P0Remember", is_read_only=False),
                FunctionTool(wait, name="P0Wait", is_read_only=True),
            ]
        )
        return registered

    app.state.extra_agent_tools = tools
    app.state.tool_offload_timeout_secs = 1.5
    return app


upstream = FastAPI()


@upstream.get("/v1/models")
async def list_models():
    return {
        "object": "list",
        "data": [{"id": "e2e", "object": "model", "owned_by": "p0-stub"}],
    }


def display(content) -> str:
    if isinstance(content, str):
        return content
    return " ".join(
        str(c.get("text", "")) for c in content or [] if isinstance(c, dict)
    )


@upstream.post("/v1/chat/completions")
async def completions(request: Request):
    payload = await request.json()
    messages = payload["messages"]
    user_index = max(
        (
            i
            for i, m in enumerate(messages)
            if m.get("role") == "user" and "p0-" in display(m.get("content"))
        ),
        default=-1,
    )
    latest = display(messages[user_index].get("content")) if user_index >= 0 else ""
    tool_messages = [m for m in messages[user_index + 1 :] if m.get("role") == "tool"]
    available = {tool["function"]["name"] for tool in payload.get("tools") or []}
    result = "P0 basic response"
    tool_name = None
    arguments = {}
    delay = 0
    if tool_messages:
        output = display(tool_messages[-1].get("content"))
        if "Which region?" in output:
            result = "P0 AskUser resumed " + output
        elif "denied by user" in output:
            result = "P0 reject resumed"
        elif "tool executed" in output:
            result = "P0 approve resumed"
        elif "running in background" in output:
            result = "P0 background task offloaded"
        else:
            result = "P0 tool result " + output
    elif "p0-ask" in latest:
        tool_name = "AskUser"
        arguments = {
            "questions": [
                {
                    "question": "Which region?",
                    "header": "Region",
                    "options": [
                        {"label": "North", "description": "Northern area"},
                        {"label": "South", "description": "Southern area"},
                    ],
                },
                {
                    "question": "What project name?",
                    "header": "Project",
                    "options": [
                        {"label": "Maple", "description": "Example A"},
                        {"label": "Cedar", "description": "Example B"},
                    ],
                },
            ]
        }
    elif "p0-approve" in latest or "p0-reject" in latest:
        tool_name, arguments = "P0Echo", {"text": latest}
    elif "p0-remember" in latest:
        tool_name, arguments = "P0Remember", {"text": latest}
    elif "p0-background" in latest and not any(
        "P0 background result" in display(m.get("content")) for m in messages
    ):
        tool_name, arguments = "P0Wait", {"fail": "p0-background-fail" in latest}
    elif "p0-steer" in latest:
        result = "P0 steering received"
    elif "p0-slow" in latest:
        result, delay = "P0 slow response", 18
    elif "p0-queued" in latest:
        result = "P0 queued message consumed"
    if tool_name and tool_name not in available:
        result, tool_name = "P0 requested tool unavailable: " + tool_name, None
    key = "chatcmpl-" + uuid.uuid4().hex
    name = payload["model"]
    print(
        f"P0 stub chat model={name} fixture_tool={tool_name} prior_tool={bool(tool_messages)}",
        flush=True,
    )

    async def stream():
        def frame(delta, finish=None):
            data = {
                "id": key,
                "object": "chat.completion.chunk",
                "created": 1700000000,
                "model": name,
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
            }
            return "data: " + json.dumps(data) + "\n\n"

        yield frame({"role": "assistant"})
        if tool_name:
            yield frame(
                {
                    "tool_calls": [
                        {
                            "index": 0,
                            "id": "call_" + uuid.uuid4().hex,
                            "type": "function",
                            "function": {
                                "name": tool_name,
                                "arguments": json.dumps(arguments),
                            },
                        }
                    ]
                }
            )
        else:
            if delay:
                yield frame({"content": "P0 slow generation started. "})
                await asyncio.sleep(delay)
            yield frame({"content": result})
        yield frame({}, "tool_calls" if tool_name else "stop")
        yield "data: [DONE]\n\n"

    if payload.get("stream"):
        return StreamingResponse(stream(), media_type="text/event-stream")
    return {
        "id": key,
        "object": "chat.completion",
        "created": 1700000000,
        "model": name,
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": "P0 E2E chat"},
                "finish_reason": "stop",
            }
        ],
        "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
    }
