"""Signed, root-confined access to the same files used by the native agent."""

import asyncio
import json
import re
from pathlib import Path

from agentscope.app.deps import get_current_user_id, get_workspace_service
from agentscope.tool._builtin._backend import LocalBackend
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from extensions.workspace_file_io import FileFault, operate, parts_for

router = APIRouter(prefix="/synapse/workspace/files", include_in_schema=False)
_ERRORS = {
    "invalid_path": (422, "Invalid or inaccessible workspace path"),
    "oversize": (413, "File exceeds the workspace size limit"),
    "binary": (415, "This file is not editable UTF-8 text"),
    "not_found": (404, "Workspace file not found"),
    "conflict": (409, "File changed or already exists"),
    "directory_limit": (413, "Directory contains too many entries"),
}
_HELPER = Path(__file__).with_name("workspace_file_io.py").read_text(encoding="utf-8")


class FileWrite(BaseModel):
    text: str = Field(max_length=1024 * 1024)
    revision: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


async def _run(workspace, operation, path, limit, revision=None, content=b""):
    try:
        parts_for(path)
        backend = workspace.get_backend()
        if isinstance(backend, LocalBackend):
            return await asyncio.to_thread(
                operate, workspace.workdir, operation, path, limit, revision, content
            )
        command = [
            "python3",
            "-I",
            "-c",
            _HELPER,
            operation,
            workspace.workdir,
            path,
            str(limit),
            revision or "",
            str(len(content)),
        ]
        if operation in {"write", "create"}:
            await asyncio.wait_for(
                backend._exec_ws_stdin(command, [content], path), timeout=25
            )
            return None
        result = await backend.exec_shell(command, cwd="/", timeout=25)
        if not result.ok():
            raise RuntimeError(result.stderr.decode(errors="replace"))
        return result.stdout if operation == "download" else json.loads(result.stdout)
    except FileFault as error:
        code = error.code
    except (ValueError, RuntimeError, OSError) as error:
        found = re.search(r"SYNAPSE_FILE_ERROR=([a-z_]+)", str(error))
        code = found[1] if found else "unavailable"
    status, message = _ERRORS.get(
        code, (503, "Workspace files are temporarily unavailable")
    )
    raise HTTPException(status, {"code": code, "message": message})


class FileScope:
    def __init__(
        self,
        request: Request,
        agent_id: str = Query(max_length=128),
        session_id: str = Query(max_length=128),
        user_id: str = Depends(get_current_user_id),
        service=Depends(get_workspace_service),
    ):
        self.ids = user_id, agent_id, session_id
        self.service = service
        self.cfg = request.app.state.synapse_file_limits

    async def run(self, operation, path, *, revision=None, content=b""):
        workspace = await self.service.resolve(*self.ids)
        limit = self.cfg[1] if operation in {"metadata", "download"} else self.cfg[0]
        return await _run(workspace, operation, path, limit, revision, content)


@router.get("")
async def list_files(
    scope: FileScope = Depends(), path: str = Query(default="", max_length=512)
):
    return {"entries": await scope.run("list", path)}


@router.get("/text")
async def read_text(path: str = Query(max_length=512), scope: FileScope = Depends()):
    return await scope.run("text", path)


@router.put("/text", status_code=204)
async def write_text(
    body: FileWrite, path: str = Query(max_length=512), scope: FileScope = Depends()
):
    operation = "write" if body.revision is not None else "create"
    await scope.run(operation, path, revision=body.revision, content=body.text.encode())


@router.delete("", status_code=204)
async def delete_file(path: str = Query(max_length=512), scope: FileScope = Depends()):
    await scope.run("delete", path)


@router.get("/metadata", status_code=204)
async def check_download(
    path: str = Query(max_length=512), scope: FileScope = Depends()
):
    await scope.run("metadata", path)


@router.get("/download")
async def file_download(
    path: str = Query(max_length=512), scope: FileScope = Depends()
):
    data = await scope.run("download", path)

    async def chunks():
        for start in range(0, len(data), 65536):
            yield data[start : start + 65536]

    return StreamingResponse(
        chunks(),
        media_type="application/octet-stream",
        headers={"Content-Length": str(len(data))},
    )
