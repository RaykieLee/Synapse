"""Deterministic model, ClawHub mirror and streamable HTTP MCP for P2 E2E."""

import io
import json
import os
import re
import uuid
import zipfile
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import PlainTextResponse, StreamingResponse
from mcp.server.mcpserver import MCPServer

mcp = MCPServer("P2 inventory fixture")
observed = {
    "mcp_calls": 0,
    "custom_skill": 0,
    "hub_skill": 0,
    "hub_download": 0,
    "hub_search": 0,
    "files_requested": 0,
}
planned = {}
HUB_NAME = "Observatory Log Skill"
HUB_SKILL = "---\nname: observatory-log\ndescription: Record local observatory measurements.\n---\nUse the phrase polar ledger complete when the observation is recorded.\n"
HUB_ITEM = {
    "slug": "observatory-log",
    "displayName": HUB_NAME,
    "summary": "Record observatory measurements in a shared format.",
    "ownerHandle": "p2-fixture",
    "version": "1.0.0",
}


@mcp.tool()
async def inventory() -> str:
    """Read the deterministic observatory inventory."""
    observed["mcp_calls"] += 1
    return "observatory inventory: 17 amber lenses"


mcp_app = mcp.streamable_http_app(stateless_http=True, json_response=True)


@asynccontextmanager
async def lifespan(_app):
    async with mcp_app.router.lifespan_context(mcp_app):
        yield


app = FastAPI(lifespan=lifespan)


@app.get("/evidence")
async def evidence():
    return observed


@app.post("/fixture/turn")
async def fixture_turn(request: Request):
    data = await request.json()
    planned[data["marker"]] = data
    return {"configured": True}


@app.get("/api/v1/skills")
async def skills():
    return {"items": [HUB_ITEM]}


@app.get("/api/v1/search")
async def search(q: str):
    observed["hub_search"] += 1
    return {"results": [HUB_ITEM] if q.lower() in HUB_NAME.lower() else []}


@app.get("/api/v1/skills/observatory-log")
async def skill():
    return {
        "skill": HUB_ITEM,
        "owner": {"handle": "p2-fixture", "displayName": "Local Fixture"},
        "latestVersion": {"version": "1.0.0"},
    }


@app.get("/api/v1/skills/observatory-log/file")
async def preview(path: str):
    if path != "SKILL.md":
        raise HTTPException(404)
    return PlainTextResponse(HUB_SKILL)


@app.get("/api/v1/download")
async def download(slug: str, version: str):
    if slug != "observatory-log" or version != "1.0.0":
        raise HTTPException(404)
    observed["hub_download"] += 1
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("observatory-log/SKILL.md", HUB_SKILL)
        archive.writestr(
            "observatory-log/reference.txt", "Record one line per observation.\n"
        )
    return Response(data.getvalue(), media_type="application/zip")


@app.get("/v1/models")
async def models():
    return {"object": "list", "data": [{"id": "p2-chat", "object": "model"}]}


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
    latest = max(
        (
            i
            for i, msg in enumerate(messages)
            if msg.get("role") == "user" and "p2-verify-" in display(msg.get("content"))
        ),
        default=-1,
    )
    context = "\n".join(display(msg.get("content")) for msg in messages)
    tool_text = "\n".join(
        display(msg.get("content"))
        for msg in messages[latest + 1 :]
        if msg.get("role") == "tool"
    )
    matched = next(
        (
            value
            for marker, value in planned.items()
            if latest >= 0 and marker in display(messages[latest]["content"])
        ),
        {},
    )
    tools = {item["function"]["name"] for item in body.get("tools", [])}
    mcp_tool = matched.get("mcp")
    custom_skill = matched.get("custom")
    hub_skill = matched.get("hub")
    root = os.environ["AGENTSCOPE_LOCAL_WORKSPACE_ROOT"].replace("\\", "/")
    paths = re.findall(
        re.escape(root) + r"/[0-9a-f]{64}", context.replace("\\", "/"), re.IGNORECASE
    )
    call = None
    result = "Fixture could not confirm the selected runtime tools."
    if mcp_tool in tools and "17 amber lenses" not in tool_text and not tool_text:
        call = (mcp_tool, {})
    elif (
        "17 amber lenses" in tool_text
        and "Skill" in tools
        and custom_skill
        and "label: silver transit" not in tool_text
    ):
        call = ("Skill", {"skill": custom_skill})
    elif (
        "label: silver transit" in tool_text
        and hub_skill
        and "polar ledger complete" not in tool_text
    ):
        observed["custom_skill"] += 1
        call = ("Skill", {"skill": hub_skill})
    elif (
        "polar ledger complete" in tool_text
        and "Write" in tools
        and paths
        and "observation.txt" not in tool_text
    ):
        observed["hub_skill"] += 1
        observed["files_requested"] += 1
        call = (
            "Write",
            {
                "file_path": paths[0] + "/reports/observation.txt",
                "content": "17 amber lenses\nlabel: silver transit\npolar ledger complete\n",
            },
        )
    elif all(
        value in tool_text
        for value in (
            "17 amber lenses",
            "label: silver transit",
            "polar ledger complete",
            "observation.txt",
        )
    ):
        result = "P2 complete: 17 amber lenses, silver transit, polar ledger complete."
    print(
        "P2 chat fixture",
        {
            "tools": sorted(tools),
            "root_present": bool(paths),
            "tool_result_size": len(tool_text),
            "next": call[0] if call else "reply",
        },
        flush=True,
    )
    identifier = "chatcmpl-" + uuid.uuid4().hex

    async def stream():
        def frame(delta, reason=None):
            return (
                "data: "
                + json.dumps(
                    {
                        "id": identifier,
                        "object": "chat.completion.chunk",
                        "created": 1700000000,
                        "model": body["model"],
                        "choices": [
                            {"index": 0, "delta": delta, "finish_reason": reason}
                        ],
                    }
                )
                + "\n\n"
            )

        yield frame({"role": "assistant"})
        if call:
            yield frame(
                {
                    "tool_calls": [
                        {
                            "index": 0,
                            "id": "call_" + uuid.uuid4().hex,
                            "type": "function",
                            "function": {
                                "name": call[0],
                                "arguments": json.dumps(call[1]),
                            },
                        }
                    ]
                }
            )
        else:
            yield frame({"content": result})
        yield frame({}, "tool_calls" if call else "stop")
        yield "data: [DONE]\n\n"

    return StreamingResponse(stream(), media_type="text/event-stream")


app.mount("/", mcp_app)
